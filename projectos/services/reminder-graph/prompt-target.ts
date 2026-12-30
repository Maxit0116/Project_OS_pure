import type {
  ReminderTimelineDocument,
  ReminderTimelineItem,
  ReminderWorkSession,
} from "../../contracts/reminder-graph.js";
import {
  localDateKeyFromIso,
  sessionMatchesPeriod,
  type ReminderPeriod,
} from "./prompt-time.js";

export type TargetResolution<T> =
  | { status: "ok"; value: T }
  | { status: "missing" }
  | { status: "ambiguous"; candidates: T[] };

const PRONOUN = /这个|这条|这项|它|刚才那条|当前任务|this(?:\s+one)?|it\b/i;

export function mentionsPronoun(prompt: string): boolean {
  return PRONOUN.test(prompt);
}

function normalizeTitle(value: string): string {
  return value.trim().toLowerCase();
}

export function findItemsByTitle(
  document: ReminderTimelineDocument,
  prompt: string,
): ReminderTimelineItem[] {
  const hay = prompt.toLowerCase();
  return document.items.filter((item) => {
    const title = normalizeTitle(item.title);
    return title.length >= 2 && hay.includes(title);
  });
}

export function resolveItemTarget(args: {
  document: ReminderTimelineDocument;
  prompt: string;
  selectedItemId: string | null;
  dateKey: string;
}): TargetResolution<ReminderTimelineItem> {
  const named = findItemsByTitle(args.document, args.prompt);
  if (named.length === 1) return { status: "ok", value: named[0]! };
  if (named.length > 1) return { status: "ambiguous", candidates: named.slice(0, 3) };

  if (args.selectedItemId) {
    const selected = args.document.items.find((item) => item.id === args.selectedItemId);
    if (selected) return { status: "ok", value: selected };
  }

  if (mentionsPronoun(args.prompt) && !args.selectedItemId) {
    return { status: "missing" };
  }

  const dayItems = itemsOnDate(args.document, args.dateKey).filter(
    (item) => item.kind === "reminder" || item.kind === "milestone",
  );
  if (dayItems.length === 1) return { status: "ok", value: dayItems[0]! };
  if (dayItems.length > 1) {
    return { status: "ambiguous", candidates: dayItems.slice(0, 3) };
  }

  return { status: "missing" };
}

export function sessionsOnDate(
  document: ReminderTimelineDocument,
  dateKey: string,
): ReminderWorkSession[] {
  return (document.sessions ?? [])
    .filter((session) => session.date === dateKey)
    .slice()
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
}

export function resolveSessionTarget(args: {
  document: ReminderTimelineDocument;
  prompt: string;
  dateKey: string;
  period: ReminderPeriod | null;
}): TargetResolution<ReminderWorkSession> {
  const sessions = sessionsOnDate(args.document, args.dateKey);
  const named = sessions.filter((session) => {
    const title = session.title?.trim();
    return Boolean(title && args.prompt.includes(title));
  });
  if (named.length === 1) return { status: "ok", value: named[0]! };
  if (named.length > 1) return { status: "ambiguous", candidates: named.slice(0, 3) };

  if (args.period) {
    const matched = sessions.filter((session) =>
      sessionMatchesPeriod(session.startTime, session.endTime, session.title, args.period!),
    );
    if (matched.length === 1) return { status: "ok", value: matched[0]! };
    if (matched.length > 1) return { status: "ambiguous", candidates: matched.slice(0, 3) };
  }

  const range = /(\d{1,2}:\d{2})\s*[-–—~到]\s*(\d{1,2}:\d{2})/.exec(args.prompt);
  if (range) {
    const start = range[1]!.padStart(5, "0");
    const hit = sessions.filter((session) => session.startTime === start);
    if (hit.length === 1) return { status: "ok", value: hit[0]! };
  }

  if (sessions.length === 1) return { status: "ok", value: sessions[0]! };
  if (sessions.length === 0) return { status: "missing" };
  return { status: "ambiguous", candidates: sessions.slice(0, 3) };
}

export function itemsOnDate(
  document: ReminderTimelineDocument,
  dateKey: string,
  timeZone?: string,
): ReminderTimelineItem[] {
  const sessions = document.sessions ?? [];
  return document.items.filter((item) => {
    if (item.sessionId) {
      const session = sessions.find((entry) => entry.id === item.sessionId);
      if (session?.date === dateKey) return true;
    }
    if (item.scheduledDate === dateKey) return true;
    if (item.targetDate?.slice(0, 10) === dateKey) return true;
    if (item.dueAt) {
      const dueKey = timeZone
        ? localDateKeyFromIso(item.dueAt, timeZone)
        : item.dueAt.slice(0, 10);
      if (dueKey === dateKey) return true;
    }
    return false;
  });
}
