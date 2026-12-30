import {
  createReminderItemId,
  ReminderDayMutationSchema,
  type ReminderDayMutation,
  type ReminderMemo,
  type ReminderTimelineDocument,
  type ReminderTimelineItem,
  type ReminderWorkSession,
} from "../../contracts/reminder-graph.js";
import {
  normalizeTimeline,
  readReminderTimeline,
  writeReminderTimeline,
} from "./timeline-store.js";

function now() {
  return new Date().toISOString();
}

function normalizeTimeOfDay(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = match[2]!;
  if (!Number.isFinite(hour) || hour > 23) return value;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

function sortSessions(sessions: ReminderWorkSession[]): ReminderWorkSession[] {
  return [...sessions].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    return a.id.localeCompare(b.id);
  });
}

function applyMutation(
  document: ReminderTimelineDocument,
  mutation: ReminderDayMutation,
): ReminderTimelineDocument {
  const stamp = now();
  const sessions = [...(document.sessions ?? [])];
  const memos = [...(document.memos ?? [])];
  let items = [...document.items];

  switch (mutation.op) {
    case "upsert_session": {
      const input = mutation.session;
      const startTime = normalizeTimeOfDay(input.startTime);
      const endTime = normalizeTimeOfDay(input.endTime);
      const existingIdx = input.id
        ? sessions.findIndex((entry) => entry.id === input.id)
        : -1;
      if (existingIdx >= 0) {
        const prev = sessions[existingIdx]!;
        sessions[existingIdx] = {
          ...prev,
          date: input.date,
          startTime,
          endTime,
          title: input.title,
          updatedAt: stamp,
        };
      } else {
        const session: ReminderWorkSession = {
          id: input.id ?? createReminderItemId("session"),
          date: input.date,
          startTime,
          endTime,
          title: input.title,
          createdAt: stamp,
          updatedAt: stamp,
        };
        sessions.push(session);
      }
      break;
    }
    case "delete_session": {
      const idx = sessions.findIndex((entry) => entry.id === mutation.sessionId);
      if (idx < 0) throw new Error(`Session not found: ${mutation.sessionId}`);
      const removed = sessions[idx]!;
      sessions.splice(idx, 1);
      items = items.map((item) => {
        if (item.sessionId !== mutation.sessionId) return item;
        return {
          ...item,
          sessionId: null,
          scheduledDate: item.scheduledDate ?? removed.date,
          updatedAt: stamp,
        };
      });
      break;
    }
    case "assign_item": {
      const itemIdx = items.findIndex((entry) => entry.id === mutation.itemId);
      if (itemIdx < 0) throw new Error(`Reminder item not found: ${mutation.itemId}`);
      const item = items[itemIdx]!;
      if (mutation.sessionId) {
        const session = sessions.find((entry) => entry.id === mutation.sessionId);
        if (!session) throw new Error(`Session not found: ${mutation.sessionId}`);
        items[itemIdx] = {
          ...item,
          sessionId: mutation.sessionId,
          scheduledDate: session.date,
          userPinned: true,
          updatedAt: stamp,
        };
      } else {
        items[itemIdx] = {
          ...item,
          sessionId: null,
          scheduledDate:
            mutation.scheduledDate === undefined
              ? item.scheduledDate ?? null
              : mutation.scheduledDate,
          userPinned: true,
          updatedAt: stamp,
        };
      }
      break;
    }
    case "upsert_memo": {
      const input = mutation.memo;
      const existingIdx = input.id
        ? memos.findIndex((entry) => entry.id === input.id)
        : -1;
      if (existingIdx >= 0) {
        const prev = memos[existingIdx]!;
        const done = input.done ?? prev.done;
        memos[existingIdx] = {
          ...prev,
          text: input.text,
          done,
          // Ticking off an idea that was being built closes the loop.
          ...(done && !prev.done && prev.status === "building"
            ? { status: "shipped" as const }
            : {}),
          updatedAt: stamp,
        };
      } else {
        const memo: ReminderMemo = {
          id: input.id ?? createReminderItemId("memo"),
          text: input.text,
          done: input.done ?? false,
          createdAt: stamp,
          updatedAt: stamp,
        };
        memos.unshift(memo);
      }
      break;
    }
    case "delete_memo": {
      const idx = memos.findIndex((entry) => entry.id === mutation.memoId);
      if (idx < 0) throw new Error(`Memo not found: ${mutation.memoId}`);
      memos.splice(idx, 1);
      break;
    }
    case "link_memo": {
      const idx = memos.findIndex((entry) => entry.id === mutation.memoId);
      if (idx < 0) throw new Error(`Memo not found: ${mutation.memoId}`);
      const prev = memos[idx]!;
      memos[idx] = {
        ...prev,
        ...(mutation.status ? { status: mutation.status } : {}),
        ...(mutation.linkedChatSessionId
          ? { linkedChatSessionId: mutation.linkedChatSessionId }
          : {}),
        ...(mutation.linkedThesisId
          ? { linkedThesisId: mutation.linkedThesisId }
          : {}),
        updatedAt: stamp,
      };
      break;
    }
    case "set_checklist": {
      const itemIdx = items.findIndex((entry) => entry.id === mutation.itemId);
      if (itemIdx < 0) throw new Error(`Reminder item not found: ${mutation.itemId}`);
      const item = items[itemIdx]!;
      items[itemIdx] = {
        ...item,
        checklist: mutation.checklist,
        updatedAt: stamp,
      };
      break;
    }
    case "promote_memo": {
      const idx = memos.findIndex((entry) => entry.id === mutation.memoId);
      if (idx < 0) throw new Error(`Memo not found: ${mutation.memoId}`);
      const memo = memos[idx]!;
      if (mutation.sessionId) {
        const session = sessions.find((entry) => entry.id === mutation.sessionId);
        if (!session) throw new Error(`Session not found: ${mutation.sessionId}`);
      }
      const reminder: ReminderTimelineItem = {
        id: createReminderItemId("reminder"),
        kind: "reminder",
        title: memo.text.slice(0, 120),
        summary: memo.text.slice(0, 1_000),
        checklist: [],
        phaseIndex: 50,
        manualOrder: 0,
        reminderStatus: "ready",
        dependsOn: [],
        sourceRefs: [],
        supersededSources: [],
        userPinned: true,
        locked: false,
        featureIds: [],
        sessionId: mutation.sessionId ?? null,
        scheduledDate: mutation.date,
        createdAt: stamp,
        updatedAt: stamp,
      };
      items.push(reminder);
      memos[idx] = { ...memo, done: true, updatedAt: stamp };
      break;
    }
    default: {
      const _exhaustive: never = mutation;
      throw new Error(`Unsupported mutation: ${JSON.stringify(_exhaustive)}`);
    }
  }

  return normalizeTimeline({
    ...document,
    items,
    sessions: sortSessions(sessions),
    memos,
  });
}

export function applyReminderDayMutation(
  workspaceRoot: string,
  raw: unknown,
): ReminderTimelineDocument {
  const mutation = ReminderDayMutationSchema.parse(raw);
  const before = readReminderTimeline(workspaceRoot);
  const after = applyMutation(before, mutation);
  return writeReminderTimeline(workspaceRoot, after);
}

/** Pure helper for UI / tests — calendar day membership. */
export function itemBelongsToDate(
  item: ReminderTimelineItem,
  dateKey: string,
  sessions: ReminderWorkSession[],
): boolean {
  if (item.sessionId) {
    const session = sessions.find((entry) => entry.id === item.sessionId);
    if (session?.date === dateKey) return true;
  }
  if (item.scheduledDate === dateKey) return true;
  const dueKey =
    item.targetDate?.slice(0, 10) ??
    item.dueAt?.slice(0, 10) ??
    null;
  return dueKey === dateKey;
}
