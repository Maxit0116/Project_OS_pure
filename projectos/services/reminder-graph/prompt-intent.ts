import { z } from "zod";
import {
  createReminderItemId,
  type ReminderAuthoringTurnRequest,
  type ReminderTimelineDocument,
  type ReminderTimelineItem,
} from "../../contracts/reminder-graph.js";
import {
  defaultSessionWindow,
  parseReminderTime,
  type ParsedReminderTime,
} from "./prompt-time.js";
import {
  mentionsPronoun,
  resolveItemTarget,
  resolveSessionTarget,
} from "./prompt-target.js";

export const ReminderPromptOpSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("create_reminder"),
      title: z.string().min(1).max(240),
      summary: z.string().max(1_000).optional(),
      scheduledDate: z.string().max(64).nullable().optional(),
      dueAt: z.string().max(64).nullable().optional(),
      sessionId: z.string().max(120).nullable().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("create_milestone"),
      title: z.string().min(1).max(240),
      summary: z.string().max(1_000).optional(),
      targetDate: z.string().max(64).nullable().optional(),
      dueAt: z.string().max(64).nullable().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("create_session"),
      id: z.string().min(1).max(120).optional(),
      date: z.string().min(1).max(16),
      startTime: z.string().min(1).max(8),
      endTime: z.string().min(1).max(8),
      title: z.string().max(120).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("create_memo"),
      text: z.string().min(1).max(2_000),
    })
    .strict(),
  z
    .object({
      op: z.literal("update_item"),
      itemId: z.string().min(1).max(120),
      title: z.string().min(1).max(240).optional(),
      scheduledDate: z.string().max(64).nullable().optional(),
      dueAt: z.string().max(64).nullable().optional(),
      targetDate: z.string().max(64).nullable().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("update_session"),
      sessionId: z.string().min(1).max(120),
      title: z.string().max(120).optional(),
      startTime: z.string().max(8).optional(),
      endTime: z.string().max(8).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("assign_item"),
      itemId: z.string().min(1).max(120),
      sessionId: z.string().max(120).nullable(),
      scheduledDate: z.string().max(64).nullable().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("complete_item"),
      itemId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      op: z.literal("snooze_item"),
      itemId: z.string().min(1).max(120),
      snoozeUntil: z.string().min(1).max(64),
    })
    .strict(),
  z
    .object({
      op: z.literal("drop_item"),
      itemId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      op: z.literal("delete_session"),
      sessionId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      op: z.literal("set_checklist"),
      itemId: z.string().min(1).max(120),
      checklist: z
        .array(
          z
            .object({
              id: z.string().min(1).max(120),
              text: z.string().min(1).max(400),
              done: z.boolean(),
            })
            .strict(),
        )
        .max(64),
    })
    .strict(),
]);
export type ReminderPromptOp = z.infer<typeof ReminderPromptOpSchema>;

export const ReminderIntentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("query"), question: z.string().min(1).max(8_000) }).strict(),
  z
    .object({
      type: z.literal("clarify"),
      question: z.string().min(1).max(2_000),
      missing: z.array(z.string().min(1).max(80)).max(8),
    })
    .strict(),
  z
    .object({
      type: z.literal("mutate"),
      ops: z.array(ReminderPromptOpSchema).min(1).max(4),
      reason: z.string().min(1).max(500),
    })
    .strict(),
]);
export type ReminderIntent = z.infer<typeof ReminderIntentSchema>;

export interface ReminderPromptContext {
  prompt: string;
  mode: "ask" | "edit";
  locale: "zh" | "en";
  timeZone: string;
  nowIso: string;
  selectedDate: string;
  selectedItemId: string | null;
}

function t(locale: "zh" | "en", zh: string, en: string): string {
  return locale === "zh" ? zh : en;
}

function stripConsumed(prompt: string, consumed: string[]): string {
  let next = prompt;
  for (const token of consumed) {
    next = next.replace(token, " ");
  }
  return next.replace(/\s+/g, " ").trim();
}

function extractTitle(prompt: string, parsed: ParsedReminderTime): string {
  let text = stripConsumed(prompt, parsed.consumed);
  text = text
    .replace(
      /^(请|麻烦)?(帮我)?(提醒我|叫我|记得|提醒一下|remind me to|remind me|please remind me to)\s*/i,
      "",
    )
    .replace(
      /^(添加|加一个|新建|创建|安排|add|create|schedule)\s*(一个|一条|个)?\s*/i,
      "",
    )
    .replace(/^(记一下|备忘|memo)[:：\s]*/i, "")
    .replace(/[「」""']/g, "")
    .replace(/[。.?？!！]+$/g, "")
    .trim();
  text = text.replace(/^(工作时段|时段|session)\s*/i, "").trim();
  return text.slice(0, 160);
}

function looksLikeDiagramTrap(prompt: string): boolean {
  return /提醒功能的流程图|reminder function(?:'s)? flowchart/i.test(prompt);
}

function isQuery(prompt: string, mode: "ask" | "edit"): boolean {
  if (looksLikeWrite(prompt)) return false;
  if (
    /[?？]|吗|呢|为什么|为何|怎么安排|有什么|能否|可以并行|what'?s on|why|can these|parallel/i.test(
      prompt,
    )
  ) {
    return true;
  }
  return mode === "ask";
}

function looksLikeWrite(prompt: string): boolean {
  return /提醒我|叫我|remind me|添加|加一个|新建|创建|安排|add |create |记一下|备忘|放到|移到|放进|改到|改名|做完|完成|标为完成|延后|snooze|删掉|删除|取消这个|勾选|取消勾选|drop |complete |rename |check off|uncheck /i.test(
    prompt,
  );
}

function clarifyUnresolvedTarget(
  locale: "zh" | "en",
  target: { status: string; candidates?: ReminderTimelineItem[] },
  missingZh: string,
  missingEn: string,
): ReminderIntent {
  if (target.status === "ambiguous" && target.candidates?.length) {
    const names = target.candidates
      .map((item) => `「${item.title}」`)
      .join(locale === "zh" ? "、" : ", ");
    return clarify(
      locale,
      `有多条可选：${names}。先选中一条，或说出标题。`,
      `Several items match: ${names}. Select one or name it.`,
      ["target"],
    );
  }
  return clarify(locale, missingZh, missingEn, ["target"]);
}

function clarify(
  locale: "zh" | "en",
  questionZh: string,
  questionEn: string,
  missing: string[],
): ReminderIntent {
  return {
    type: "clarify",
    question: t(locale, questionZh, questionEn),
    missing,
  };
}

function dueFromParsed(
  parsed: ParsedReminderTime,
  fallbackDate: string,
  timeZone: string,
  wallTimeToIso: (dateKey: string, time: string, timeZone: string) => string | null,
): { scheduledDate: string | null; dueAt: string | null } {
  const dateKey = parsed.dateKey ?? (parsed.time || parsed.period ? fallbackDate : null);
  if (!dateKey && !parsed.time) return { scheduledDate: null, dueAt: null };
  const scheduledDate = dateKey ?? fallbackDate;
  if (parsed.time) {
    const dueAt = wallTimeToIso(scheduledDate, parsed.time, timeZone);
    return { scheduledDate, dueAt };
  }
  return { scheduledDate: dateKey, dueAt: null };
}

export function buildPromptContext(
  request: ReminderAuthoringTurnRequest,
  fallbackDate: string,
): ReminderPromptContext {
  const locale = request.locale === "en" ? "en" : "zh";
  return {
    prompt: request.prompt.trim(),
    mode: request.mode,
    locale,
    timeZone: request.timeZone?.trim() || "UTC",
    nowIso: request.nowIso?.trim() || new Date().toISOString(),
    selectedDate: request.selectedDate ?? fallbackDate,
    selectedItemId: request.selectedItemId ?? null,
  };
}

export function interpretReminderPromptHeuristic(
  document: ReminderTimelineDocument,
  ctx: ReminderPromptContext,
  wallTimeToIso: (dateKey: string, time: string, timeZone: string) => string | null,
): { intent: ReminderIntent; confidence: "high" | "low" } {
  const prompt = ctx.prompt;
  const locale = ctx.locale;
  const parsed = parseReminderTime(prompt, {
    nowIso: ctx.nowIso,
    timeZone: ctx.timeZone,
    fallbackDate: ctx.selectedDate,
  });

  if (looksLikeDiagramTrap(prompt)) {
    return {
      confidence: "high",
      intent: {
        type: "query",
        question: prompt,
      },
    };
  }

  if (/记一下|备忘|\bmemo\b/i.test(prompt) && !/提醒我|remind me/i.test(prompt)) {
    const text = extractTitle(prompt, parsed) || prompt.replace(/^(记一下|备忘)[:：\s]*/i, "").trim();
    if (text.length < 2) {
      return {
        confidence: "high",
        intent: clarify(locale, "这条备忘要记什么？", "What should the memo say?", ["title"]),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `添加备忘「${text}」`, `Add memo “${text}”`),
        ops: [{ op: "create_memo", text: text.slice(0, 2_000) }],
      },
    };
  }

  if (
    /(工作时段|时段|\bsession\b|上午块|下午块)/i.test(prompt) &&
    /(添加|加一个|新建|创建|安排|add|create)/i.test(prompt)
  ) {
    const window =
      parsed.rangeStart && parsed.rangeEnd
        ? {
            startTime: parsed.rangeStart,
            endTime: parsed.rangeEnd,
            title:
              extractTitle(prompt, parsed).replace(/并把[\s\S]*$/, "").trim() ||
              defaultSessionWindow(parsed.period).title,
          }
        : defaultSessionWindow(parsed.period ?? "afternoon");
    if (window.startTime >= window.endTime) {
      return {
        confidence: "high",
        intent: clarify(
          locale,
          "工作时段的结束时间要晚于开始时间。",
          "The session end time must be after the start time.",
          ["time"],
        ),
      };
    }
    const date = parsed.dateKey ?? ctx.selectedDate;
    const sessionId = createReminderItemId("session");
    const wantsAssign =
      /并把|并且|然后|同时把|and (?:then )?(?:put|move|assign)|,\s*and /i.test(prompt) &&
      /放|移|assign|put|move/i.test(prompt);
    const ops: ReminderPromptOp[] = [
      {
        op: "create_session",
        id: sessionId,
        date,
        startTime: window.startTime,
        endTime: window.endTime,
        title: window.title.slice(0, 120),
      },
    ];
    if (wantsAssign) {
      const assignTarget = resolveItemTarget({
        document,
        prompt,
        selectedItemId: ctx.selectedItemId,
        dateKey: date,
      });
      if (assignTarget.status !== "ok") {
        return {
          confidence: "high",
          intent: clarifyUnresolvedTarget(
            locale,
            assignTarget,
            "时段可以建，但还不知道要把哪一条放进去。先选中任务，或说出标题。",
            "I can add the session, but not which task to place in it. Select a task or name it.",
          ),
        };
      }
      ops.push({
        op: "assign_item",
        itemId: assignTarget.value.id,
        sessionId,
        scheduledDate: date,
      });
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: wantsAssign
          ? t(
              locale,
              `添加 ${date} ${window.startTime}–${window.endTime} 工作时段，并放入任务`,
              `Add a ${window.startTime}–${window.endTime} work session on ${date} and assign a task`,
            )
          : t(
              locale,
              `添加 ${date} ${window.startTime}–${window.endTime} 工作时段`,
              `Add a ${window.startTime}–${window.endTime} work session on ${date}`,
            ),
        ops,
      },
    };
  }

  if (/提醒我|叫我|remind me|\breminder\b/i.test(prompt)) {
    const title = extractTitle(prompt, parsed);
    if (title.length < 2) {
      return {
        confidence: "high",
        intent: clarify(locale, "这条提醒叫什么？要在什么时候提醒？", "What should I remind you about, and when?", [
          "title",
        ]),
      };
    }
    const when = dueFromParsed(parsed, ctx.selectedDate, ctx.timeZone, wallTimeToIso);
    if (parsed.time && !when.dueAt) {
      return {
        confidence: "high",
        intent: clarify(
          locale,
          "这个钟点没法解析。请改成 15:00 或「下午 3 点」。",
          "I could not read that clock time. Try 15:00 or 3pm.",
          ["time"],
        ),
      };
    }
    let sessionId: string | null = null;
    if (!when.dueAt && parsed.period) {
      const session = resolveSessionTarget({
        document,
        prompt,
        dateKey: when.scheduledDate ?? ctx.selectedDate,
        period: parsed.period,
      });
      if (session.status === "ok") sessionId = session.value.id;
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `添加提醒「${title}」`, `Add reminder “${title}”`),
        ops: [
          {
            op: "create_reminder",
            title,
            summary: prompt.slice(0, 240),
            scheduledDate: when.scheduledDate,
            dueAt: when.dueAt,
            sessionId,
          },
        ],
      },
    };
  }

  if (/冻结|验收|门闩|里程碑|\bmilestone\b|\bdeadline\b/i.test(prompt)) {
    const title =
      extractTitle(prompt, parsed) ||
      parsed.dateKey ||
      t(locale, "冻结日", "Freeze");
    const dateKey = parsed.dateKey;
    const dueAt =
      dateKey && parsed.time ? wallTimeToIso(dateKey, parsed.time, ctx.timeZone) : null;
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `添加门闩「${title}」`, `Add milestone “${title}”`),
        ops: [
          {
            op: "create_milestone",
            title: title.slice(0, 160),
            summary: prompt.slice(0, 240),
            targetDate: dateKey,
            dueAt,
          },
        ],
      },
    };
  }

  if (/(添加|加一个|新建|创建|add|create).*(20\d{2}-\d{2}-\d{2})/i.test(prompt)) {
    const title = extractTitle(prompt, parsed) || `Deadline ${parsed.dateKey}`;
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `添加门闩「${title}」`, `Add milestone “${title}”`),
        ops: [
          {
            op: "create_milestone",
            title,
            summary: prompt.slice(0, 240),
            targetDate: parsed.dateKey,
            dueAt:
              parsed.dateKey && parsed.time
                ? wallTimeToIso(parsed.dateKey, parsed.time, ctx.timeZone)
                : null,
          },
        ],
      },
    };
  }

  const target = resolveItemTarget({
    document,
    prompt,
    selectedItemId: ctx.selectedItemId,
    dateKey: parsed.dateKey ?? ctx.selectedDate,
  });

  if (/做完了|标为完成|完成这个|complete(?:d)? this|mark (?:it |this )?done/i.test(prompt)) {
    if (target.status !== "ok") {
      return {
        confidence: "high",
        intent: clarifyUnresolvedTarget(
          locale,
          target,
          "要完成哪一条？先选中任务，或说出标题。",
          "Which item should I complete? Select it or name it.",
        ),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `完成「${target.value.title}」`, `Complete “${target.value.title}”`),
        ops: [{ op: "complete_item", itemId: target.value.id }],
      },
    };
  }

  if (/删掉|删除|取消这个|drop this|delete this/i.test(prompt)) {
    if (/时段|session/i.test(prompt)) {
      const session = resolveSessionTarget({
        document,
        prompt,
        dateKey: parsed.dateKey ?? ctx.selectedDate,
        period: parsed.period,
      });
      if (session.status !== "ok") {
        return {
          confidence: "high",
          intent: clarify(locale, "要删除哪个工作时段？", "Which work session should I delete?", [
            "session",
          ]),
        };
      }
      return {
        confidence: "high",
        intent: {
          type: "mutate",
          reason: t(
            locale,
            `删除工作时段「${session.value.title || session.value.startTime}」`,
            `Delete work session “${session.value.title || session.value.startTime}”`,
          ),
          ops: [{ op: "delete_session", sessionId: session.value.id }],
        },
      };
    }
    if (target.status !== "ok") {
      return {
        confidence: "high",
        intent: clarifyUnresolvedTarget(
          locale,
          target,
          "要删除哪一条？先选中任务。",
          "Which item should I delete? Select it first.",
        ),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `删除「${target.value.title}」`, `Delete “${target.value.title}”`),
        ops: [{ op: "drop_item", itemId: target.value.id }],
      },
    };
  }

  if (/延后|snooze|明天再提醒/i.test(prompt)) {
    if (target.status !== "ok") {
      return {
        confidence: "high",
        intent: clarifyUnresolvedTarget(
          locale,
          target,
          "要延后哪一条提醒？",
          "Which reminder should I snooze?",
        ),
      };
    }
    const dateKey = parsed.dateKey ?? ctx.selectedDate;
    const until =
      (parsed.time && wallTimeToIso(dateKey, parsed.time, ctx.timeZone)) ||
      wallTimeToIso(dateKey, "09:00", ctx.timeZone);
    if (!until) {
      return {
        confidence: "high",
        intent: clarify(locale, "延后到什么时候？", "When should I snooze until?", ["time"]),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `延后「${target.value.title}」`, `Snooze “${target.value.title}”`),
        ops: [{ op: "snooze_item", itemId: target.value.id, snoozeUntil: until }],
      },
    };
  }

  if (/放到|移到|放进|改到|reschedule|move (?:it |this )?to/i.test(prompt)) {
    if (target.status !== "ok") {
      return {
        confidence: "high",
        intent: clarifyUnresolvedTarget(
          locale,
          target,
          mentionsPronoun(prompt)
            ? "先选中要移动的任务。"
            : "要移动哪一条？先选中任务，或说出标题。",
          "Select the task to move, or name it.",
        ),
      };
    }
    const dateKey = parsed.dateKey ?? ctx.selectedDate;
    if (parsed.period || /时段|session/i.test(prompt)) {
      const session = resolveSessionTarget({
        document,
        prompt,
        dateKey,
        period: parsed.period,
      });
      if (session.status === "ambiguous") {
        const names = session.candidates
          .map((entry) => entry.title || `${entry.startTime}–${entry.endTime}`)
          .join(locale === "zh" ? "、" : ", ");
        return {
          confidence: "high",
          intent: clarify(
            locale,
            `有多个时段可选：${names}。要放到哪一个？`,
            `Several sessions match: ${names}. Which one?`,
            ["session"],
          ),
        };
      }
      if (session.status !== "ok") {
        return {
          confidence: "high",
          intent: clarify(
            locale,
            "当天还没有对应的工作时段。先添加时段，或说出具体时间。",
            "No matching work session on that day. Add a session or name a time.",
            ["session"],
          ),
        };
      }
      return {
        confidence: "high",
        intent: {
          type: "mutate",
          reason: t(
            locale,
            `把「${target.value.title}」放到 ${session.value.title || session.value.startTime}`,
            `Move “${target.value.title}” into ${session.value.title || session.value.startTime}`,
          ),
          ops: [
            {
              op: "assign_item",
              itemId: target.value.id,
              sessionId: session.value.id,
              scheduledDate: session.value.date,
            },
          ],
        },
      };
    }
    const when = dueFromParsed(parsed, dateKey, ctx.timeZone, wallTimeToIso);
    if (!when.scheduledDate && !when.dueAt) {
      return {
        confidence: "high",
        intent: clarify(locale, "要改到哪一天或哪个时段？", "Which day or session should I move it to?", [
          "time",
        ]),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `改期「${target.value.title}」`, `Reschedule “${target.value.title}”`),
        ops: [
          {
            op: "update_item",
            itemId: target.value.id,
            scheduledDate: when.scheduledDate,
            dueAt: when.dueAt,
            targetDate: target.value.kind === "milestone" ? when.scheduledDate : undefined,
          },
        ],
      },
    };
  }

  if (/改名为|改成标题|rename (?:it |this )?to/i.test(prompt)) {
    if (target.status !== "ok") {
      return {
        confidence: "high",
        intent: clarifyUnresolvedTarget(
          locale,
          target,
          "要改哪一条的标题？",
          "Which item should I rename?",
        ),
      };
    }
    const title = prompt.split(/改名为|改成标题|rename (?:it |this )?to/i)[1]?.trim() ?? "";
    if (title.length < 2) {
      return {
        confidence: "high",
        intent: clarify(locale, "新标题是什么？", "What is the new title?", ["title"]),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(locale, `把「${target.value.title}」改名为「${title}」`, `Rename to “${title}”`),
        ops: [{ op: "update_item", itemId: target.value.id, title: title.slice(0, 240) }],
      },
    };
  }

  if (/勾选|取消勾选|check off|uncheck /i.test(prompt)) {
    if (target.status !== "ok") {
      return {
        confidence: "high",
        intent: clarifyUnresolvedTarget(
          locale,
          target,
          "要勾选哪一条任务的清单？先选中任务。",
          "Which task checklist should I toggle? Select the task first.",
        ),
      };
    }
    const rows = target.value.checklist ?? [];
    if (rows.length === 0) {
      return {
        confidence: "high",
        intent: clarify(
          locale,
          `「${target.value.title}」还没有清单行。`,
          `“${target.value.title}” has no checklist rows.`,
          ["checklist"],
        ),
      };
    }
    const named = rows.filter((row) => prompt.includes(row.text));
    const row = named.length === 1 ? named[0]! : rows.length === 1 ? rows[0]! : null;
    if (!row) {
      const names = rows
        .slice(0, 3)
        .map((entry) => `「${entry.text}」`)
        .join(locale === "zh" ? "、" : ", ");
      return {
        confidence: "high",
        intent: clarify(
          locale,
          `要勾选哪一行？可选：${names}`,
          `Which checklist row? Options: ${names}`,
          ["checklist"],
        ),
      };
    }
    const done = !/取消勾选|uncheck /i.test(prompt);
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(
          locale,
          `${done ? "勾选" : "取消勾选"}「${row.text}」`,
          `${done ? "Check" : "Uncheck"} “${row.text}”`,
        ),
        ops: [
          {
            op: "set_checklist",
            itemId: target.value.id,
            checklist: rows.map((entry) =>
              entry.id === row.id ? { ...entry, done } : entry,
            ),
          },
        ],
      },
    };
  }

  if (
    /(时段|session)/i.test(prompt) &&
    /改到|改成|改时段|update session|change (?:the )?session/i.test(prompt)
  ) {
    const session = resolveSessionTarget({
      document,
      prompt,
      dateKey: parsed.dateKey ?? ctx.selectedDate,
      period: parsed.period,
    });
    if (session.status !== "ok") {
      return {
        confidence: "high",
        intent: clarify(locale, "要改哪个工作时段？", "Which work session should I update?", [
          "session",
        ]),
      };
    }
    if (!parsed.rangeStart || !parsed.rangeEnd) {
      return {
        confidence: "high",
        intent: clarify(
          locale,
          "要把时段改成几点到几点？",
          "What start and end time should the session use?",
          ["time"],
        ),
      };
    }
    return {
      confidence: "high",
      intent: {
        type: "mutate",
        reason: t(
          locale,
          `把工作时段改到 ${parsed.rangeStart}–${parsed.rangeEnd}`,
          `Change the work session to ${parsed.rangeStart}–${parsed.rangeEnd}`,
        ),
        ops: [
          {
            op: "update_session",
            sessionId: session.value.id,
            startTime: parsed.rangeStart,
            endTime: parsed.rangeEnd,
          },
        ],
      },
    };
  }

  if (isQuery(prompt, ctx.mode)) {
    return { confidence: "high", intent: { type: "query", question: prompt } };
  }

  return {
    confidence: "low",
    intent: clarify(
      locale,
      "我还不能确定要查询、创建还是修改。可以说「提醒我……」、「添加工作时段」，或先选中一条任务再改。",
      "I am not sure whether to query, create, or update. Try “remind me…”, “add a work session”, or select a task first.",
      ["intent"],
    ),
  };
}
