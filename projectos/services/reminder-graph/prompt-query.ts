import type {
  ReminderTimelineDocument,
  ReminderTimelineItem,
} from "../../contracts/reminder-graph.js";
import { itemsOnDate, resolveItemTarget, sessionsOnDate } from "./prompt-target.js";
import { parseReminderTime, sessionMatchesPeriod } from "./prompt-time.js";

function localeOf(locale?: string): "zh" | "en" {
  return locale === "en" ? "en" : "zh";
}

function statusText(item: ReminderTimelineItem, locale: "zh" | "en"): string {
  if (item.kind === "milestone") {
    const status = item.milestoneStatus ?? "upcoming";
    if (locale === "zh") {
      return (
        { upcoming: "未到", due: "到期", passed: "已完成", waived: "已豁免" }[status] ??
        status
      );
    }
    return status;
  }
  const status = item.reminderStatus ?? "parked";
  if (locale === "zh") {
    return (
      {
        parked: "延后",
        ready: "可开工",
        snoozed: "已延后提醒",
        done: "已完成",
        dropped: "已取消",
        conflict: "冲突",
      }[status] ?? status
    );
  }
  return status;
}

function itemLine(
  item: ReminderTimelineItem,
  document: ReminderTimelineDocument,
  locale: "zh" | "en",
): string {
  const session = item.sessionId
    ? (document.sessions ?? []).find((entry) => entry.id === item.sessionId)
    : null;
  const when = session
    ? `${session.title?.trim() || session.startTime} ${session.startTime}–${session.endTime}`
    : item.dueAt || item.scheduledDate || item.targetDate || (locale === "zh" ? "未排期" : "unscheduled");
  return `${item.title}（${statusText(item, locale)} · ${when}）`;
}

function parkedReason(
  item: ReminderTimelineItem,
  document: ReminderTimelineDocument,
  locale: "zh" | "en",
): string {
  const blockers = (item.dependsOn ?? [])
    .map((id) => document.items.find((entry) => entry.id === id))
    .filter((entry): entry is ReminderTimelineItem => Boolean(entry));
  const unfinished = blockers.filter((entry) =>
    entry.kind === "milestone"
      ? entry.milestoneStatus !== "passed" && entry.milestoneStatus !== "waived"
      : entry.reminderStatus !== "done" && entry.reminderStatus !== "dropped",
  );
  if (item.kind === "reminder" && item.reminderStatus === "ready") {
    return locale === "zh"
      ? `「${item.title}」现在可以开工。`
      : `“${item.title}” is ready to start.`;
  }
  if (unfinished.length > 0) {
    const names = unfinished.map((entry) => `「${entry.title}」`).join(locale === "zh" ? "、" : ", ");
    return locale === "zh"
      ? `「${item.title}」还在等 ${names} 完成，所以仍是${statusText(item, locale)}。`
      : `“${item.title}” is still waiting on ${names}.`;
  }
  if (item.reminderStatus === "parked") {
    return locale === "zh"
      ? `「${item.title}」目前是延后状态，还没有到期或依赖已满足。`
      : `“${item.title}” is parked and is not ready yet.`;
  }
  return locale === "zh"
    ? `「${item.title}」当前状态是${statusText(item, locale)}。`
    : `“${item.title}” is currently ${statusText(item, locale)}.`;
}

export function answerReminderQuery(args: {
  document: ReminderTimelineDocument;
  prompt: string;
  locale?: string;
  timeZone: string;
  nowIso: string;
  selectedDate: string;
  selectedItemId: string | null;
}): string {
  const locale = localeOf(args.locale);
  const parsed = parseReminderTime(args.prompt, {
    nowIso: args.nowIso,
    timeZone: args.timeZone,
    fallbackDate: args.selectedDate,
  });
  const dateKey = parsed.dateKey ?? args.selectedDate;
  const wantsParallel = /并行|同时|parallel|same time/i.test(args.prompt);
  const wantsWhy = /为什么|为何|why|parked|还不能|不能做/i.test(args.prompt);
  const target = resolveItemTarget({
    document: args.document,
    prompt: args.prompt,
    selectedItemId: args.selectedItemId,
    dateKey,
  });

  if (wantsWhy && target.status === "ok") {
    return parkedReason(target.value, args.document, locale);
  }
  if (wantsWhy && target.status === "ambiguous") {
    const names = target.candidates.map((item) => `「${item.title}」`).join(locale === "zh" ? "、" : ", ");
    return locale === "zh"
      ? `当天有多条任务：${names}。先选中一条，或说出标题。`
      : `Several tasks match: ${names}. Select one or name it.`;
  }
  if (wantsWhy && target.status === "missing" && args.selectedItemId == null) {
    return locale === "zh"
      ? "先选中一条任务，或说出它的标题，我才能解释为什么还不能做。"
      : "Select a task or name it, and I can explain why it is not ready.";
  }

  const sessions = sessionsOnDate(args.document, dateKey);
  const period = parsed.period ?? (/上午|morning/i.test(args.prompt) ? "morning" : null);
  const scopedSessions = period
    ? sessions.filter((session) =>
        sessionMatchesPeriod(session.startTime, session.endTime, session.title, period),
      )
    : sessions;
  const dayItems = itemsOnDate(args.document, dateKey, args.timeZone);
  const scopedItems = period
    ? dayItems.filter((item) =>
        scopedSessions.some((session) => session.id === item.sessionId),
      )
    : dayItems;

  if (wantsParallel) {
    if (scopedItems.length === 0) {
      return locale === "zh"
        ? `${dateKey} 这个时段还没有任务，谈不上并行。`
        : `There are no tasks in that window on ${dateKey}.`;
    }
    const blocked = scopedItems.filter((item) => (item.dependsOn ?? []).length > 0);
    const names = scopedItems.map((item) => `「${item.title}」`).join(locale === "zh" ? "、" : ", ");
    if (blocked.length === 0) {
      return locale === "zh"
        ? `${dateKey} 这时段里的 ${names} 处在同一工作时段，默认可并行。`
        : `${names} sit in the same work session on ${dateKey} and can run in parallel.`;
    }
    const blockedNames = blocked.map((item) => `「${item.title}」`).join(locale === "zh" ? "、" : ", ");
    return locale === "zh"
      ? `${names} 可以放在同一时段浏览，但 ${blockedNames} 仍有依赖，开工前要先完成前置项。`
      : `${names} can share the session, but ${blockedNames} still have dependencies.`;
  }

  if (target.status === "ok" && /状态|怎样|如何|status|what about/i.test(args.prompt)) {
    return itemLine(target.value, args.document, locale);
  }

  if (scopedSessions.length === 0 && scopedItems.length === 0) {
    return locale === "zh"
      ? `${dateKey} 还没有安排。可以添加工作时段，或直接说「提醒我……」。`
      : `${dateKey} has no sessions or tasks yet. Add a work session, or say “remind me…”.`;
  }

  const sessionLines = scopedSessions.map((session) => {
    const members = dayItems.filter((item) => item.sessionId === session.id);
    const titles =
      members.length > 0
        ? members.map((item) => item.title).join(locale === "zh" ? "、" : ", ")
        : locale === "zh"
          ? "暂无任务"
          : "no tasks";
    return `${session.title?.trim() || (locale === "zh" ? "未命名时段" : "Untitled session")} ${session.startTime}–${session.endTime}：${titles}`;
  });
  const loose = scopedItems.filter((item) => !item.sessionId);
  const looseLine =
    loose.length > 0
      ? locale === "zh"
        ? `未归入时段：${loose.map((item) => item.title).join("、")}`
        : `Unscheduled: ${loose.map((item) => item.title).join(", ")}`
      : null;

  return [locale === "zh" ? `${dateKey} 的安排：` : `Plan for ${dateKey}:`, ...sessionLines, looseLine]
    .filter(Boolean)
    .join("\n");
}
