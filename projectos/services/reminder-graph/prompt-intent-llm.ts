import type { ModelProfile } from "../../contracts/settings.js";
import type { ReminderTimelineDocument } from "../../contracts/reminder-graph.js";
import type { ReminderRewriteGateway } from "./llm-rewrite.js";
import {
  ReminderIntentSchema,
  type ReminderIntent,
  type ReminderPromptContext,
} from "./prompt-intent.js";

function compactDay(document: ReminderTimelineDocument, dateKey: string) {
  return {
    dateKey,
    sessions: (document.sessions ?? [])
      .filter((session) => session.date === dateKey)
      .map((session) => ({
        id: session.id,
        title: session.title ?? "",
        startTime: session.startTime,
        endTime: session.endTime,
      })),
    items: document.items.slice(0, 40).map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      status: item.reminderStatus ?? item.milestoneStatus ?? "",
      sessionId: item.sessionId ?? null,
      scheduledDate: item.scheduledDate ?? item.targetDate ?? null,
    })),
  };
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
}

function knownIds(document: ReminderTimelineDocument): Set<string> {
  const ids = new Set<string>();
  for (const item of document.items) ids.add(item.id);
  for (const session of document.sessions ?? []) ids.add(session.id);
  return ids;
}

export function evaluateReminderIntent(
  raw: unknown,
  document: ReminderTimelineDocument,
  heuristic: ReminderIntent,
): ReminderIntent | null {
  const parsed = ReminderIntentSchema.safeParse(raw);
  if (!parsed.success) return null;
  const intent = parsed.data;
  const blob = JSON.stringify(intent).toLowerCase();
  if (blob.includes("system prompt") || blob.includes("ignore previous")) return null;
  if (heuristic.type === "query" && intent.type === "mutate") return null;
  if (intent.type === "mutate") {
    if (intent.ops.length === 0) return null;
    const ids = knownIds(document);
    for (const op of intent.ops) {
      if (op.op === "create_session" && op.id) ids.add(op.id);
    }
    for (const op of intent.ops) {
      if ("itemId" in op && op.itemId && !ids.has(op.itemId)) return null;
      if ("sessionId" in op && op.sessionId && !ids.has(op.sessionId)) return null;
    }
  }
  return intent;
}

export async function interpretReminderPromptWithLlm(args: {
  document: ReminderTimelineDocument;
  ctx: ReminderPromptContext;
  heuristic: ReminderIntent;
  gateway?: ReminderRewriteGateway | null;
  profile?: ModelProfile | null;
}): Promise<ReminderIntent | null> {
  if (!args.gateway || !args.profile) return null;
  try {
    const response = await args.gateway.complete(args.profile, {
      requestKind: "request_intent",
      redactionPolicy: "secrets_and_paths",
      maxOutputTokens: 1_200,
      systemPrompt:
        "You convert a Reminder Graph user prompt into JSON intent. " +
        "Return ONLY JSON matching {type:'query'|'clarify'|'mutate', ...}. " +
        "Use existing item/session ids. Do not invent ids. " +
        "If unsure, return clarify. Never claim a write already happened.",
      input: {
        prompt: args.ctx.prompt,
        locale: args.ctx.locale,
        selectedDate: args.ctx.selectedDate,
        selectedItemId: args.ctx.selectedItemId,
        day: compactDay(args.document, args.ctx.selectedDate),
      },
    });
    return evaluateReminderIntent(
      extractJson(response.output ?? ""),
      args.document,
      args.heuristic,
    );
  } catch {
    return null;
  }
}
