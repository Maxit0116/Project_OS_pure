import {
  createReminderItemId,
  type ReminderAuthoringTurnRequest,
  type ReminderAuthoringTurnResult,
  type ReminderEditOffer,
  type ReminderTimelineDocument,
} from "../../contracts/reminder-graph.js";
import type { ModelProfile } from "../../contracts/settings.js";
import type { ReminderRewriteGateway } from "./llm-rewrite.js";
import { currentLocalDateKey } from "./digest.js";
import {
  buildPromptContext,
  interpretReminderPromptHeuristic,
} from "./prompt-intent.js";
import { interpretReminderPromptWithLlm } from "./prompt-intent-llm.js";
import { applyReminderPromptOps } from "./prompt-mutate.js";
import { answerReminderQuery } from "./prompt-query.js";
import { wallTimeToIso } from "./prompt-time.js";

function snapshot(document: ReminderTimelineDocument) {
  return {
    version: 1 as const,
    items: document.items,
    sessions: document.sessions ?? [],
    memos: document.memos ?? [],
    lastSyncedAt: document.lastSyncedAt ?? null,
    lastSyncChangelog: document.lastSyncChangelog ?? [],
    composerMode: document.composerMode ?? ("ask" as const),
  };
}

function blockedReply(locale: "zh" | "en"): string {
  return locale === "zh"
    ? "先处理当前待确认的提案，再继续修改日程。"
    : "Accept or dismiss the pending proposal before making another change.";
}

export async function runReminderAuthoringTurn(
  document: ReminderTimelineDocument,
  request: ReminderAuthoringTurnRequest,
  deps: {
    gateway?: ReminderRewriteGateway | null;
    profile?: ModelProfile | null;
  } = {},
): Promise<ReminderAuthoringTurnResult> {
  const fallbackDate =
    request.selectedDate ?? currentLocalDateKey(Date.now(), request.timeZone);
  const ctx = buildPromptContext(request, fallbackDate);
  const heuristic = interpretReminderPromptHeuristic(
    document,
    ctx,
    wallTimeToIso,
  );
  let intent = heuristic.intent;
  if (heuristic.confidence === "low") {
    const llm = await interpretReminderPromptWithLlm({
      document,
      ctx,
      heuristic: heuristic.intent,
      gateway: deps.gateway ?? null,
      profile: deps.profile ?? null,
    });
    if (llm) intent = llm;
  }

  if (intent.type === "query") {
    return {
      document,
      disposition: "query",
      reply: answerReminderQuery({
        document,
        prompt: intent.question,
        locale: ctx.locale,
        timeZone: ctx.timeZone,
        nowIso: ctx.nowIso,
        selectedDate: ctx.selectedDate,
        selectedItemId: ctx.selectedItemId,
      }),
    };
  }

  if (intent.type === "clarify") {
    return {
      document,
      disposition: "clarify",
      reply: intent.question,
    };
  }

  if (document.pendingEditOffer) {
    return {
      document,
      disposition: "blocked",
      reply: blockedReply(ctx.locale),
    };
  }

  try {
    const mutated = applyReminderPromptOps({
      document,
      ops: intent.ops,
      nowIso: ctx.nowIso,
      timeZone: ctx.timeZone,
      ...(request.refs ? { refs: request.refs } : {}),
    });
    const offer: ReminderEditOffer = {
      id: createReminderItemId("offer"),
      reason: intent.reason,
      summary: intent.reason,
      changes: mutated.changes,
      createdAt: ctx.nowIso,
      timelineBefore: snapshot(document),
      timelineAfter: snapshot(mutated.document),
      docRewrites: [],
      featuresTouched: [],
    };
    return {
      document: {
        ...document,
        pendingEditOffer: offer,
      },
      disposition: "offer",
      reply:
        ctx.locale === "zh"
          ? `${intent.reason}。确认后才会写入日程。`
          : `${intent.reason}. Accept to apply.`,
    };
  } catch (error) {
    return {
      document,
      disposition: "clarify",
      reply:
        error instanceof Error
          ? error.message
          : ctx.locale === "zh"
            ? "这次修改没法生成提案。"
            : "Could not build a proposal for that change.",
    };
  }
}
