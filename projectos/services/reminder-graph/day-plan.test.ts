import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyReminderTimeline } from "../../contracts/reminder-graph.js";
import {
  applyReminderDayMutation,
  itemBelongsToDate,
} from "./day-plan.js";
import { writeReminderTimeline } from "./timeline-store.js";
import { readReminderSourceExcerpt } from "./source-excerpt.js";
import { writeFileSync, mkdirSync } from "node:fs";

describe("reminder day plan", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "reminder-day-"));
    roots.push(root);
    mkdirSync(join(root, ".projectos"), { recursive: true });
    return root;
  }

  it("creates sessions, memos, and assigns items without ordering semantics", () => {
    const root = tempRoot();
    writeReminderTimeline(root, {
      ...emptyReminderTimeline(),
      items: [
        {
          id: "r1",
          kind: "reminder",
          title: "Parallel A",
          checklist: [],
          phaseIndex: 1,
          manualOrder: 0,
          reminderStatus: "ready",
          dependsOn: [],
          sourceRefs: [],
          supersededSources: [],
          userPinned: false,
          locked: false,
          featureIds: [],
          createdAt: "2026-03-01T00:00:00.000Z",
          updatedAt: "2026-03-01T00:00:00.000Z",
        },
      ],
    });

    const withSession = applyReminderDayMutation(root, {
      op: "upsert_session",
      session: {
        date: "2026-03-08",
        startTime: "09:00",
        endTime: "12:00",
        title: "Morning",
      },
    });
    expect(withSession.sessions ?? []).toHaveLength(1);
    const sessionId = withSession.sessions![0]!.id;

    const assigned = applyReminderDayMutation(root, {
      op: "assign_item",
      itemId: "r1",
      sessionId,
    });
    expect(assigned.items[0]?.sessionId).toBe(sessionId);
    expect(assigned.items[0]?.scheduledDate).toBe("2026-03-08");
    expect(
      itemBelongsToDate(assigned.items[0]!, "2026-03-08", assigned.sessions ?? []),
    ).toBe(true);

    const withMemo = applyReminderDayMutation(root, {
      op: "upsert_memo",
      memo: { text: "scratch idea" },
    });
    expect(withMemo.memos?.[0]?.text).toBe("scratch idea");

    const promoted = applyReminderDayMutation(root, {
      op: "promote_memo",
      memoId: withMemo.memos![0]!.id,
      date: "2026-03-08",
      sessionId,
    });
    expect(promoted.items.some((item) => item.title === "scratch idea")).toBe(true);
    expect(promoted.memos?.[0]?.done).toBe(true);
  });

  it("extracts a markdown section by heading", () => {
    const root = tempRoot();
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(
      join(root, "docs", "plan.md"),
      ["# Title", "", "## UI / UX", "", "Calendar sidebar", "", "## Other", "", "Nope"].join(
        "\n",
      ),
      "utf8",
    );

    const excerpt = readReminderSourceExcerpt(root, {
      path: "docs/plan.md",
      heading: "UI / UX",
      maxChars: 8000,
    });
    expect(excerpt.missing).toBe(false);
    expect(excerpt.content).toContain("Calendar sidebar");
    expect(excerpt.content).not.toContain("Nope");
  });
});
