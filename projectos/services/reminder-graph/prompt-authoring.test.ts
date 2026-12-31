import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyReminderTimeline } from "../../contracts/reminder-graph.js";
import {
  acceptReminderEditOffer,
  dismissReminderEditOffer,
  readReminderTimeline,
  sendReminderAuthoringTurn,
  writeReminderTimeline,
} from "./index.js";
import { collectDueReminderEvents } from "./notify-diff.js";
import { evaluateReminderIntent } from "./prompt-intent-llm.js";
import { formatLocalDateTime, parseReminderTime, wallTimeToIso } from "./prompt-time.js";
import { runReminderAuthoringTurn } from "./prompt-authoring.js";

const NOW = "2026-12-29T04:00:00.000Z";
const TZ = "Asia/Shanghai";

describe("reminder prompt authoring", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "reminder-prompt-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"), { recursive: true });
    writeReminderTimeline(root, {
      ...emptyReminderTimeline(),
      lastSyncedAt: NOW,
      sessions: [
        {
          id: "session_morning",
          date: "2026-12-29",
          startTime: "09:00",
          endTime: "12:00",
          title: "上午",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "session_afternoon",
          date: "2026-12-29",
          startTime: "14:00",
          endTime: "18:00",
          title: "下午",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      items: [
        {
          id: "reminder_login",
          kind: "reminder",
          title: "登录流程",
          checklist: [],
          phaseIndex: 2,
          manualOrder: 0,
          reminderStatus: "parked",
          dependsOn: ["milestone_mvp"],
          sourceRefs: [],
          supersededSources: [],
          userPinned: false,
          locked: false,
          featureIds: [],
          sessionId: "session_morning",
          scheduledDate: "2026-12-29",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "reminder_review",
          kind: "reminder",
          title: "评审纪要",
          checklist: [],
          phaseIndex: 3,
          manualOrder: 0,
          reminderStatus: "ready",
          dependsOn: [],
          sourceRefs: [],
          supersededSources: [],
          userPinned: false,
          locked: false,
          featureIds: [],
          sessionId: "session_morning",
          scheduledDate: "2026-12-29",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "milestone_mvp",
          kind: "milestone",
          title: "MVP 验收",
          checklist: [],
          phaseIndex: 1,
          manualOrder: 0,
          milestoneStatus: "upcoming",
          dependsOn: [],
          binding: { type: "manual" },
          sourceRefs: [],
          supersededSources: [],
          userPinned: false,
          locked: false,
          featureIds: [],
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    });
    return root;
  }

  const ctx = {
    locale: "zh" as const,
    timeZone: TZ,
    nowIso: NOW,
    selectedDate: "2026-12-29",
  };

  it("parses tomorrow afternoon 3pm in Asia/Shanghai", () => {
    const parsed = parseReminderTime("明天下午 3 点", {
      nowIso: NOW,
      timeZone: TZ,
      fallbackDate: "2026-12-29",
    });
    expect(parsed.dateKey).toBe("2026-12-30");
    expect(parsed.time).toBe("15:00");
    expect(wallTimeToIso("2026-12-30", "15:00", TZ)).toBe("2026-12-30T07:00:00.000Z");
    expect(formatLocalDateTime("2026-12-30T07:00:00.000Z", TZ)).toBe("2026-12-30 15:00");
  });

  it("answers a morning parallel query from day-plan data", async () => {
    const root = tempRoot();
    const result = await sendReminderAuthoringTurn(root, {
      mode: "ask",
      prompt: "今天上午这两个任务可以并行吗？",
      ...ctx,
    });
    expect(result.disposition).toBe("query");
    expect(result.reply).toMatch(/登录流程|评审纪要/);
    expect(result.reply).not.toMatch(/Timeline has/);
    expect(result.document.pendingEditOffer).toBeFalsy();
  });

  it("explains why a selected parked task cannot start", async () => {
    const root = tempRoot();
    const result = await sendReminderAuthoringTurn(root, {
      mode: "ask",
      prompt: "这个为什么还不能做？",
      selectedItemId: "reminder_login",
      ...ctx,
    });
    expect(result.reply).toMatch(/MVP 验收/);
  });

  it("creates a reminder proposal from ask mode and applies on accept", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "ask",
      prompt: "提醒我明天下午 3 点检查登录流程图",
      ...ctx,
    });
    expect(proposed.disposition).toBe("offer");
    const offer = proposed.document.pendingEditOffer;
    const created = offer?.timelineAfter.items.find((item) =>
      item.title.includes("检查登录流程图"),
    );
    expect(created?.kind).toBe("reminder");
    expect(created?.dueAt).toBe("2026-12-30T07:00:00.000Z");
    expect(created?.scheduledDate).toBe("2026-12-30");
    expect(offer?.changes.some((change) => change.detail?.includes("15:00"))).toBe(
      true,
    );
    const accepted = acceptReminderEditOffer(root);
    expect(accepted.items.some((item) => item.id === created?.id)).toBe(true);
    expect(accepted.pendingEditOffer).toBeFalsy();
  });

  it("creates a work session instead of a milestone", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "添加 14:00–18:00 工作时段",
      selectedDate: "2026-12-31",
      locale: "zh",
      timeZone: TZ,
      nowIso: NOW,
    });
    const session = proposed.document.pendingEditOffer?.timelineAfter.sessions?.find(
      (entry) => entry.date === "2026-12-31" && entry.startTime === "14:00",
    );
    expect(session?.endTime).toBe("18:00");
    expect(
      proposed.document.pendingEditOffer?.timelineAfter.items.some((item) =>
        item.title.includes("14:00"),
      ),
    ).toBe(false);
    const accepted = acceptReminderEditOffer(root);
    expect(
      accepted.sessions?.some(
        (entry) => entry.date === "2026-12-31" && entry.startTime === "14:00",
      ),
    ).toBe(true);
  });

  it("creates a memo and keeps it after accept", async () => {
    const root = tempRoot();
    await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "记一下：以后要把 Marketplace 做成可延后开关",
      ...ctx,
    });
    const accepted = acceptReminderEditOffer(root);
    expect(accepted.memos?.some((memo) => memo.text.includes("Marketplace"))).toBe(true);
  });

  it("dismiss restores sessions from before the proposal", async () => {
    const root = tempRoot();
    await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "添加 14:00–18:00 工作时段",
      selectedDate: "2026-12-31",
      locale: "zh",
      timeZone: TZ,
      nowIso: NOW,
    });
    const dismissed = dismissReminderEditOffer(root);
    expect(dismissed.sessions?.some((entry) => entry.date === "2026-12-31")).toBe(false);
    expect(dismissed.pendingEditOffer).toBeFalsy();
  });

  it("moves the selected task into the afternoon session", async () => {
    const root = tempRoot();
    await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "把它放到下午时段",
      selectedItemId: "reminder_review",
      ...ctx,
    });
    const accepted = acceptReminderEditOffer(root);
    expect(accepted.items.find((item) => item.id === "reminder_review")?.sessionId).toBe(
      "session_afternoon",
    );
  });

  it("shows the afternoon session title in the assign offer", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "把它放到下午时段",
      selectedItemId: "reminder_review",
      ...ctx,
    });
    const detail = proposed.document.pendingEditOffer?.changes[0]?.detail ?? "";
    expect(detail).toMatch(/下午/);
    expect(detail).not.toMatch(/session_afternoon/);
  });

  it("completes the selected reminder", async () => {
    const root = tempRoot();
    await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "做完了",
      selectedItemId: "reminder_review",
      ...ctx,
    });
    const accepted = acceptReminderEditOffer(root);
    expect(accepted.items.find((item) => item.id === "reminder_review")?.reminderStatus).toBe(
      "done",
    );
  });

  it("clarifies when a reminder has no title", async () => {
    const root = tempRoot();
    const result = await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "提醒我",
      ...ctx,
    });
    expect(result.disposition).toBe("clarify");
    expect(result.document.pendingEditOffer).toBeFalsy();
    expect(result.document.items).toHaveLength(3);
  });

  it("keeps the old freeze-date milestone path", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "添加 2026-12-31 冻结日",
      ...ctx,
    });
    const created = proposed.document.pendingEditOffer?.timelineAfter.items.find(
      (item) => item.kind === "milestone" && item.targetDate === "2026-12-31",
    );
    expect(created).toBeTruthy();
  });

  it("does not create a reminder from a diagram-like sentence", async () => {
    const document = {
      ...emptyReminderTimeline(),
      lastSyncedAt: NOW,
    };
    const result = await runReminderAuthoringTurn(document, {
      mode: "ask",
      prompt: "提醒功能的流程图",
      ...ctx,
    });
    expect(result.disposition).not.toBe("offer");
    expect(result.document.items).toHaveLength(0);
  });

  it("rejects weak LLM intent that mutates a query", () => {
    const document = emptyReminderTimeline();
    expect(
      evaluateReminderIntent(
        {
          type: "mutate",
          reason: "nope",
          ops: [{ op: "create_memo", text: "x" }],
        },
        document,
        { type: "query", question: "今天有什么" },
      ),
    ).toBeNull();
  });

  it("emits reminder_due when a clock time arrives", () => {
    const before = {
      ...emptyReminderTimeline(),
      items: [
        {
          id: "r_due",
          kind: "reminder" as const,
          title: "Call back",
          checklist: [],
          phaseIndex: 1,
          manualOrder: 0,
          reminderStatus: "ready" as const,
          dependsOn: [],
          sourceRefs: [],
          supersededSources: [],
          userPinned: false,
          locked: false,
          featureIds: [],
          dueAt: "2026-12-29T04:01:00.000Z",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    };
    const early = collectDueReminderEvents(before, Date.parse("2026-12-29T04:00:00.000Z"));
    expect(early.some((event) => event.kind === "reminder_due")).toBe(false);
    const late = collectDueReminderEvents(before, Date.parse("2026-12-29T04:02:00.000Z"));
    expect(late.some((event) => event.kind === "reminder_due")).toBe(true);
    const snoozed = {
      ...before,
      items: [
        {
          ...before.items[0]!,
          reminderStatus: "snoozed" as const,
          snoozeUntil: "2026-12-30T00:00:00.000Z",
        },
      ],
    };
    expect(
      collectDueReminderEvents(snoozed, Date.parse("2026-12-29T04:02:00.000Z")).some(
        (event) => event.kind === "reminder_due",
      ),
    ).toBe(false);
  });

  it("creates an afternoon session from 添加下午时段 instead of a milestone", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "ask",
      prompt: "添加下午时段",
      selectedDate: "2026-12-31",
      locale: "zh",
      timeZone: TZ,
      nowIso: NOW,
    });
    expect(proposed.disposition).toBe("offer");
    expect(
      proposed.document.pendingEditOffer?.timelineAfter.sessions?.some(
        (entry) => entry.date === "2026-12-31" && entry.startTime === "14:00",
      ),
    ).toBe(true);
    expect(
      proposed.document.pendingEditOffer?.timelineAfter.items.some(
        (item) => item.kind === "milestone" && item.title.includes("下午"),
      ),
    ).toBe(false);
  });

  it("answers a query while an offer is pending", async () => {
    const root = tempRoot();
    await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "提醒我明天下午 3 点检查登录流程图",
      ...ctx,
    });
    const query = await sendReminderAuthoringTurn(root, {
      mode: "ask",
      prompt: "今天上午这两个任务可以并行吗？",
      ...ctx,
    });
    expect(query.disposition).toBe("query");
    expect(query.document.pendingEditOffer).toBeTruthy();
    expect(query.reply).toMatch(/登录流程|评审纪要/);
  });

  it("snoozes and drops the selected reminder after accept", async () => {
    // acceptReminderEditOffer normalizes against wall clock; freeze NOW so the
    // snoozeUntil from the frozen authoring context has not expired.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    try {
      const root = tempRoot();
      await sendReminderAuthoringTurn(root, {
        mode: "edit",
        prompt: "延后到明天",
        selectedItemId: "reminder_review",
        ...ctx,
      });
      let accepted = acceptReminderEditOffer(root);
      expect(accepted.items.find((item) => item.id === "reminder_review")?.reminderStatus).toBe(
        "snoozed",
      );

      await sendReminderAuthoringTurn(root, {
        mode: "edit",
        prompt: "删掉这个",
        selectedItemId: "reminder_login",
        ...ctx,
      });
      accepted = acceptReminderEditOffer(root);
      expect(accepted.items.some((item) => item.id === "reminder_login")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("creates a reminder from the English gold sentence", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "ask",
      prompt: "Remind me tomorrow at 3pm to check the login flowchart",
      locale: "en",
      timeZone: TZ,
      nowIso: NOW,
      selectedDate: "2026-12-29",
    });
    const created = proposed.document.pendingEditOffer?.timelineAfter.items.find((item) =>
      /login flowchart/i.test(item.title),
    );
    expect(created?.kind).toBe("reminder");
    expect(created?.dueAt).toBe("2026-12-30T07:00:00.000Z");
  });

  it("adds a session and assigns a named task in one proposal", async () => {
    const root = tempRoot();
    const proposed = await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "添加下午时段，并把登录流程放进去",
      selectedDate: "2026-12-31",
      locale: "zh",
      timeZone: TZ,
      nowIso: NOW,
    });
    expect(proposed.disposition).toBe("offer");
    const after = proposed.document.pendingEditOffer?.timelineAfter;
    const session = after?.sessions?.find(
      (entry) => entry.date === "2026-12-31" && entry.startTime === "14:00",
    );
    expect(session).toBeTruthy();
    expect(after?.items.find((item) => item.id === "reminder_login")?.sessionId).toBe(
      session?.id,
    );
  });

  it("toggles a checklist row on the selected reminder", async () => {
    const root = tempRoot();
    const current = readReminderTimeline(root);
    writeReminderTimeline(root, {
      ...current,
      items: current.items.map((item) =>
        item.id === "reminder_review"
          ? {
              ...item,
              checklist: [{ id: "chk_notes", text: "整理纪要", done: false }],
            }
          : item,
      ),
    });
    await sendReminderAuthoringTurn(root, {
      mode: "edit",
      prompt: "勾选整理纪要",
      selectedItemId: "reminder_review",
      ...ctx,
    });
    const accepted = acceptReminderEditOffer(root);
    expect(
      accepted.items.find((item) => item.id === "reminder_review")?.checklist?.[0]?.done,
    ).toBe(true);
  });
});
