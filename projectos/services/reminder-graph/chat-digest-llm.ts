import { z } from "zod";
import type { ModelGatewayRequest } from "../../contracts/model-gateway.js";
import type { ModelProfile } from "../../contracts/settings.js";
import {
  BoardCardPrioritySchema,
  BoardInsightCategorySchema,
  type BoardCard,
  type BoardDigestCandidate,
  type RunChatBoardDigestRequest,
  type RunChatBoardDigestResult,
  type TeamBoardDocument,
} from "../../contracts/team-board.js";
import type { ModelGateway } from "../model-gateway/gateway.js";
import {
  collectDigestBatches,
  expireStaleProposals,
  extractRelatedRefs,
  findBestMergeTarget,
  heuristicExtractInsights,
  makeBoardId,
  runHeuristicDigestPipeline,
  type ThreadDigestBatch,
} from "./chat-digest.js";

export type ChatDigestGateway = Pick<ModelGateway, "complete">;

const LlmCandidateSchema = z.object({
  title: z.string().min(1).max(120),
  summary: z.string().min(1).max(600),
  why: z.string().max(400).optional(),
  impact: z.string().max(400).optional(),
  nextStep: z.string().max(400).optional(),
  relatedRefs: z.array(z.string().max(100)).default([]),
  category: BoardInsightCategorySchema,
  priority: BoardCardPrioritySchema.default("medium"),
  confidence: z.number().min(0).max(1).default(0.75),
  mergeTargetCardId: z.string().nullable().optional(),
  messageIds: z.array(z.string()).default([]),
  excerpt: z.string().optional(),
});

const LlmResponseSchema = z.object({
  candidates: z.array(LlmCandidateSchema).default([]),
});

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(trimmed);
  const body = fenced?.[1] ? fenced[1].trim() : trimmed;
  return JSON.parse(body);
}

async function extractBatchWithLlm(args: {
  batch: ThreadDigestBatch;
  existingCards: BoardCard[];
  gateway: ChatDigestGateway;
  profile: ModelProfile;
  nowMs: number;
}): Promise<BoardDigestCandidate[] | null> {
  const activeCards = args.existingCards
    .filter((card) => !card.archived && card.status !== "done")
    .slice(0, 30)
    .map((card) => ({
      id: card.id,
      title: card.title,
      category: card.category,
      summary: card.summary.slice(0, 160),
    }));

  const transcript = args.batch.messages.slice(-40).map((msg) => ({
    id: msg.id,
    author: msg.authorName,
    body: msg.body.slice(0, 600),
  }));

  const request: ModelGatewayRequest = {
    requestKind: "context_summary",
    redactionPolicy: "secrets_and_paths",
    maxOutputTokens: 2_000,
    systemPrompt:
      "You distill high-signal engineering discussions into candidate team board items " +
      "written clearly for teammates who were NOT in the original chat. " +
      "Resolve pronouns and ambiguous references (e.g. expand 'option B' or 'the old API'). " +
      "Return ONLY valid JSON matching: {\"candidates\":[{\"title\":string,\"summary\":string," +
      "\"why\"?:string,\"impact\"?:string,\"nextStep\"?:string,\"relatedRefs\"?:string[]," +
      "\"category\":\"direction\"|\"feature\"|\"bug\"|\"decision\"|\"blocker\"|\"risk\"|\"architecture\"|\"question\"," +
      "\"priority\":\"low\"|\"medium\"|\"high\",\"confidence\":number,\"mergeTargetCardId\":string|null," +
      "\"messageIds\":string[],\"excerpt\":string}]}. " +
      "title = crisp 1-line conclusion; summary = What; why = background/trigger; " +
      "impact = affected modules/roles; nextStep = next action or open blocker; " +
      "relatedRefs = mentioned file paths, API endpoints, or module names. " +
      "Skip greetings, small talk, already-resolved trivial chores, and personal/sensitive remarks. " +
      "If nothing is worth sharing on the team board, return {\"candidates\":[]}. " +
      "Use the same language as the chat transcript. Max 5 candidates.",
    input: {
      threadTitle: args.batch.thread.title,
      threadKind: args.batch.thread.kind,
      repoKey: args.batch.thread.repoKey ?? null,
      existingBoardCards: activeCards,
      messages: transcript,
    },
  };

  try {
    const response = await args.gateway.complete(args.profile, request);
    const parsed = LlmResponseSchema.parse(extractJsonObject(response.output ?? ""));
    const cardById = new Map(args.existingCards.map((c) => [c.id, c]));
    return parsed.candidates.slice(0, 5).map((item, idx) => {
      const explicitTarget = item.mergeTargetCardId
        ? cardById.get(item.mergeTargetCardId) ?? null
        : null;
      const fallbackTarget =
        explicitTarget ?? findBestMergeTarget(item.title, item.summary, args.existingCards);
      const combinedRefs = Array.from(
        new Set([
          ...item.relatedRefs,
          ...extractRelatedRefs(`${item.title} ${item.summary} ${item.excerpt ?? ""}`),
        ]),
      ).slice(0, 8);
      return {
        id: makeBoardId("cand", args.nowMs + idx),
        title: item.title.trim(),
        summary: item.summary.trim(),
        why: item.why?.trim() || undefined,
        impact: item.impact?.trim() || undefined,
        nextStep: item.nextStep?.trim() || undefined,
        relatedRefs: combinedRefs,
        category: item.category,
        priority: item.priority,
        confidence: Number(item.confidence.toFixed(2)),
        selected: item.confidence >= 0.65,
        mergeTargetCardId: fallbackTarget?.id ?? null,
        mergeTargetTitle: fallbackTarget?.title ?? null,
        messageIds: item.messageIds,
        excerpt: item.excerpt?.trim().slice(0, 220),
      };
    });
  } catch {
    return null;
  }
}

export async function runChatBoardDigest(args: {
  document: TeamBoardDocument;
  request: RunChatBoardDigestRequest;
  gateway?: ChatDigestGateway | null | undefined;
  profile?: ModelProfile | null | undefined;
}): Promise<RunChatBoardDigestResult> {
  const nowMs = args.request.nowMs ?? Date.now();
  const baseDoc = expireStaleProposals(args.document, nowMs).document;

  if (!args.gateway || !args.profile) {
    return runHeuristicDigestPipeline({
      document: baseDoc,
      threads: args.request.threads,
      messages: args.request.messages,
      source: args.request.source,
      nowMs,
      timeZone: args.request.timeZone,
      onlyThreadId: args.request.onlyThreadId,
      mode: "heuristic",
    });
  }

  const batches = collectDigestBatches({
    threads: args.request.threads,
    messages: args.request.messages,
    cursors: baseDoc.cursors,
    threadPolicies: baseDoc.threadPolicies,
    schedule: baseDoc.schedule,
    onlyThreadId: args.request.onlyThreadId,
    ignorePolicyForSingleThread: args.request.source === "manual",
  });

  const extractedByThreadId = new Map<string, BoardDigestCandidate[]>();
  let usedLlm = false;

  for (let i = 0; i < batches.length; i += 1) {
    const batch = batches[i];
    if (!batch) continue;
    const llmResult = await extractBatchWithLlm({
      batch,
      existingCards: baseDoc.cards,
      gateway: args.gateway,
      profile: args.profile,
      nowMs: nowMs + i * 20,
    });
    if (llmResult !== null) {
      usedLlm = true;
      extractedByThreadId.set(batch.thread.id, llmResult);
    } else {
      extractedByThreadId.set(
        batch.thread.id,
        heuristicExtractInsights(batch, baseDoc.cards, nowMs + i * 20),
      );
    }
  }

  return runHeuristicDigestPipeline({
    document: baseDoc,
    threads: args.request.threads,
    messages: args.request.messages,
    source: args.request.source,
    nowMs,
    timeZone: args.request.timeZone,
    onlyThreadId: args.request.onlyThreadId,
    extractedByThreadId,
    mode: usedLlm ? "llm" : "heuristic",
  });
}
