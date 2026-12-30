import {
  createReminderItemId,
  type ReminderOfferChange,
  type ReminderPromptRef,
  type ReminderTimelineDocument,
  type ReminderTimelineItem,
} from "../../contracts/reminder-graph.js";
import { propagateReminderReadiness, sortReminderItems } from "./timeline-order.js";
import type { ReminderPromptOp } from "./prompt-intent.js";
import { formatLocalDateTime } from "./prompt-time.js";

function nowIso(now?: string): string {
  return now ?? new Date().toISOString();
}

function normalizeDoc(
  document: ReminderTimelineDocument,
  stamp: string,
): ReminderTimelineDocument {
  const items = sortReminderItems(propagateReminderReadiness(document.items, stamp));
  const sessionIds = new Set((document.sessions ?? []).map((session) => session.id));
  return {
    ...document,
    items: items.map((item) =>
      item.sessionId && !sessionIds.has(item.sessionId)
        ? { ...item, sessionId: null }
        : { ...item, checklist: item.checklist ?? [] },
    ),
    sessions: document.sessions ?? [],
    memos: document.memos ?? [],
  };
}

function maxPhase(document: ReminderTimelineDocument): number {
  return document.items.reduce((max, item) => Math.max(max, item.phaseIndex), 0);
}

function sourceRefsFromPrompt(
  refs: ReminderPromptRef[] | undefined,
): ReminderTimelineItem["sourceRefs"] {
  const out: ReminderTimelineItem["sourceRefs"] = [];
  for (const ref of refs ?? []) {
    if (ref.path) {
      out.push({
        path: ref.path,
        ...(ref.title ? { heading: ref.title } : {}),
      });
    }
  }
  return out.slice(0, 8);
}

function dueDetail(
  date: string | null | undefined,
  dueAt: string | null | undefined,
  timeZone?: string,
): string {
  const localDue =
    dueAt && timeZone ? formatLocalDateTime(dueAt, timeZone) ?? dueAt : dueAt;
  return [date, localDue].filter(Boolean).join(" · ");
}

export function applyReminderPromptOps(args: {
  document: ReminderTimelineDocument;
  ops: ReminderPromptOp[];
  nowIso?: string;
  timeZone?: string;
  refs?: ReminderPromptRef[];
}): { document: ReminderTimelineDocument; changes: ReminderOfferChange[] } {
  const stamp = nowIso(args.nowIso);
  let items = [...args.document.items];
  let sessions = [...(args.document.sessions ?? [])];
  let memos = [...(args.document.memos ?? [])];
  const changes: ReminderOfferChange[] = [];

  for (const op of args.ops) {
    switch (op.op) {
      case "create_reminder": {
        const item: ReminderTimelineItem = {
          id: createReminderItemId("reminder"),
          kind: "reminder",
          title: op.title.slice(0, 240),
          ...(op.summary ? { summary: op.summary } : {}),
          checklist: [],
          phaseIndex: 50,
          manualOrder: 0,
          reminderStatus: "ready",
          dependsOn: [],
          sourceRefs: sourceRefsFromPrompt(args.refs),
          supersededSources: [],
          userPinned: true,
          locked: false,
          featureIds: (args.refs ?? [])
            .filter((ref) => ref.kind === "feature" && ref.id)
            .map((ref) => ref.id!)
            .slice(0, 8),
          sessionId: op.sessionId ?? null,
          scheduledDate: op.scheduledDate ?? null,
          dueAt: op.dueAt ?? null,
          targetDate: op.scheduledDate ?? null,
          createdAt: stamp,
          updatedAt: stamp,
        };
        items.push(item);
        const reminderDetail = dueDetail(item.scheduledDate, item.dueAt, args.timeZone);
        changes.push({
          action: "create_reminder",
          title: item.title,
          ...(reminderDetail ? { detail: reminderDetail } : {}),
        });
        break;
      }
      case "create_milestone": {
        const item: ReminderTimelineItem = {
          id: createReminderItemId("milestone"),
          kind: "milestone",
          title: op.title.slice(0, 240),
          ...(op.summary ? { summary: op.summary } : {}),
          checklist: [],
          phaseIndex: maxPhase({ ...args.document, items }) + 1,
          manualOrder: 0,
          targetDate: op.targetDate ?? null,
          dueAt: op.dueAt ?? null,
          scheduledDate: op.targetDate ?? null,
          milestoneStatus: "upcoming",
          dependsOn: [],
          binding: { type: "manual" },
          sourceRefs: sourceRefsFromPrompt(args.refs),
          supersededSources: [],
          userPinned: true,
          locked: false,
          featureIds: [],
          createdAt: stamp,
          updatedAt: stamp,
        };
        items.push(item);
        const milestoneDetail =
          dueDetail(item.targetDate, item.dueAt, args.timeZone) || undefined;
        changes.push({
          action: "create_milestone",
          title: item.title,
          ...(milestoneDetail ? { detail: milestoneDetail } : {}),
        });
        break;
      }
      case "create_session": {
        if (op.startTime >= op.endTime) {
          throw new Error("startTime must be before endTime");
        }
        const session = {
          id: op.id ?? createReminderItemId("session"),
          date: op.date,
          startTime: op.startTime,
          endTime: op.endTime,
          ...(op.title ? { title: op.title } : {}),
          createdAt: stamp,
          updatedAt: stamp,
        };
        sessions.push(session);
        changes.push({
          action: "create_session",
          title: session.title || `${session.startTime}–${session.endTime}`,
          detail: `${session.date} ${session.startTime}–${session.endTime}`,
        });
        break;
      }
      case "create_memo": {
        const memo = {
          id: createReminderItemId("memo"),
          text: op.text,
          done: false,
          createdAt: stamp,
          updatedAt: stamp,
        };
        memos.unshift(memo);
        changes.push({ action: "create_memo", title: memo.text.slice(0, 80) });
        break;
      }
      case "update_item": {
        const idx = items.findIndex((item) => item.id === op.itemId);
        if (idx < 0) throw new Error(`Reminder item not found: ${op.itemId}`);
        const prev = items[idx]!;
        const next: ReminderTimelineItem = {
          ...prev,
          title: op.title ?? prev.title,
          scheduledDate:
            op.scheduledDate === undefined ? prev.scheduledDate : op.scheduledDate,
          dueAt: op.dueAt === undefined ? prev.dueAt : op.dueAt,
          targetDate: op.targetDate === undefined ? prev.targetDate : op.targetDate,
          userPinned: true,
          updatedAt: stamp,
        };
        items[idx] = next;
        const updateDetail = [next.scheduledDate, next.dueAt].filter(Boolean).join(" · ");
        changes.push({
          action: "update_item",
          title: next.title,
          ...(updateDetail ? { detail: updateDetail } : {}),
        });
        break;
      }
      case "update_session": {
        const idx = sessions.findIndex((session) => session.id === op.sessionId);
        if (idx < 0) throw new Error(`Session not found: ${op.sessionId}`);
        const prev = sessions[idx]!;
        const next = {
          ...prev,
          title: op.title ?? prev.title,
          startTime: op.startTime ?? prev.startTime,
          endTime: op.endTime ?? prev.endTime,
          updatedAt: stamp,
        };
        if (next.startTime >= next.endTime) {
          throw new Error("startTime must be before endTime");
        }
        sessions[idx] = next;
        changes.push({
          action: "update_session",
          title: next.title || `${next.startTime}–${next.endTime}`,
        });
        break;
      }
      case "assign_item": {
        const idx = items.findIndex((item) => item.id === op.itemId);
        if (idx < 0) throw new Error(`Reminder item not found: ${op.itemId}`);
        if (op.sessionId) {
          const session = sessions.find((entry) => entry.id === op.sessionId);
          if (!session) throw new Error(`Session not found: ${op.sessionId}`);
          items[idx] = {
            ...items[idx]!,
            sessionId: session.id,
            scheduledDate: session.date,
            userPinned: true,
            updatedAt: stamp,
          };
        } else {
          items[idx] = {
            ...items[idx]!,
            sessionId: null,
            scheduledDate:
              op.scheduledDate === undefined
                ? items[idx]!.scheduledDate ?? null
                : op.scheduledDate,
            userPinned: true,
            updatedAt: stamp,
          };
        }
        const assignedSession = op.sessionId
          ? sessions.find((entry) => entry.id === op.sessionId)
          : null;
        const assignDetail = assignedSession
          ? `${assignedSession.title?.trim() || assignedSession.startTime} ${assignedSession.startTime}–${assignedSession.endTime}`
          : op.scheduledDate ?? undefined;
        changes.push({
          action: "assign_item",
          title: items[idx]!.title,
          ...(assignDetail ? { detail: assignDetail } : {}),
        });
        break;
      }
      case "complete_item": {
        const idx = items.findIndex((item) => item.id === op.itemId);
        if (idx < 0) throw new Error(`Reminder item not found: ${op.itemId}`);
        const prev = items[idx]!;
        items[idx] =
          prev.kind === "milestone"
            ? {
                ...prev,
                milestoneStatus: "passed",
                manualCompleteAt: stamp,
                updatedAt: stamp,
              }
            : {
                ...prev,
                reminderStatus: "done",
                updatedAt: stamp,
              };
        changes.push({ action: "complete_item", title: prev.title });
        break;
      }
      case "snooze_item": {
        const idx = items.findIndex((item) => item.id === op.itemId);
        if (idx < 0) throw new Error(`Reminder item not found: ${op.itemId}`);
        const prev = items[idx]!;
        if (prev.kind !== "reminder") throw new Error("Only reminders can be snoozed");
        items[idx] = {
          ...prev,
          reminderStatus: "snoozed",
          snoozeUntil: op.snoozeUntil,
          updatedAt: stamp,
        };
        changes.push({
          action: "snooze_item",
          title: prev.title,
          detail:
            (args.timeZone
              ? formatLocalDateTime(op.snoozeUntil, args.timeZone)
              : null) ?? op.snoozeUntil,
        });
        break;
      }
      case "drop_item": {
        const idx = items.findIndex((item) => item.id === op.itemId);
        if (idx < 0) throw new Error(`Reminder item not found: ${op.itemId}`);
        const prev = items[idx]!;
        if ((prev.sourceRefs ?? []).length === 0 && prev.kind !== "milestone") {
          items.splice(idx, 1);
        } else if (prev.kind === "reminder") {
          items[idx] = { ...prev, reminderStatus: "dropped", updatedAt: stamp };
        } else {
          items[idx] = { ...prev, milestoneStatus: "waived", updatedAt: stamp };
        }
        changes.push({ action: "drop_item", title: prev.title });
        break;
      }
      case "set_checklist": {
        const idx = items.findIndex((item) => item.id === op.itemId);
        if (idx < 0) throw new Error(`Reminder item not found: ${op.itemId}`);
        const prev = items[idx]!;
        items[idx] = {
          ...prev,
          checklist: op.checklist,
          userPinned: true,
          updatedAt: stamp,
        };
        const checklistDetail = op.checklist
          .filter((row) => row.done)
          .map((row) => row.text)
          .slice(0, 4)
          .join(" · ");
        changes.push({
          action: "set_checklist",
          title: prev.title,
          ...(checklistDetail ? { detail: checklistDetail } : {}),
        });
        break;
      }
      case "delete_session": {
        const idx = sessions.findIndex((session) => session.id === op.sessionId);
        if (idx < 0) throw new Error(`Session not found: ${op.sessionId}`);
        const removed = sessions[idx]!;
        sessions.splice(idx, 1);
        items = items.map((item) =>
          item.sessionId === removed.id
            ? {
                ...item,
                sessionId: null,
                scheduledDate: item.scheduledDate ?? removed.date,
                updatedAt: stamp,
              }
            : item,
        );
        changes.push({
          action: "delete_session",
          title: removed.title || `${removed.startTime}–${removed.endTime}`,
        });
        break;
      }
      default: {
        const _exhaustive: never = op;
        throw new Error(`Unsupported op: ${JSON.stringify(_exhaustive)}`);
      }
    }
  }

  return {
    document: normalizeDoc(
      {
        ...args.document,
        items,
        sessions,
        memos,
        pendingEditOffer: null,
      },
      stamp,
    ),
    changes,
  };
}
