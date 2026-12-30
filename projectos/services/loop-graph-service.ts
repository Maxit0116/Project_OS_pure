import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  LOOP_GRAPH_VERSION,
  LoopAuthoringTurnRequestSchema,
  LoopGraphIndexSchema,
  createEmptyLoopDocument,
  emptyAuthoringTrace,
  headFromLoopDocument,
  normalizeLoopGraphDocument,
  pushIntentGraphHistory,
  summarizeGoalContextForGraphPrompt,
  type LoopAuthoringTurnRequest,
  type LoopGoalClarificationAnswer,
  type LoopGraphDocument,
  type LoopGraphHead,
  type LoopGraphIndex,
  type LoopSpec,
} from "../contracts/loop-graph.js";
import { validateLoopSpecTopology } from "../contracts/loop-graph.js";
import {
  applyLoopGoalClarificationHeuristic,
  authorLoopGoalContextHeuristic,
  buildCompleteTrace,
  buildRunningTrace,
  makeAuthoringMessage,
} from "./loop-goal-authoring-service.js";
import {
  runLoopAuthoringProvider,
  type LoopAuthoringCompleteFn,
} from "./loop-goal-authoring-provider.js";
import { diffIntentGraphs } from "./loop-intent-graph-diff.js";
import {
  buildCoarseLoopSkeletonFromGoal,
  editLoopGraphHeuristic,
} from "./loop-graph-edit-service.js";

/** Injectable provider complete — tests/LocalApi set this; never auto-reads user keys. */
let authoringCompleteOverride: LoopAuthoringCompleteFn | null = null;

export function setLoopAuthoringCompleteOverride(
  complete: LoopAuthoringCompleteFn | null,
): void {
  authoringCompleteOverride = complete;
}

export function getLoopAuthoringCompleteOverride(): LoopAuthoringCompleteFn | null {
  return authoringCompleteOverride;
}

const LOOP_GRAPHS_DIR = join(".projectos", "loop-graphs");
const INDEX_PATH = join(LOOP_GRAPHS_DIR, "index.json");

function documentFilePath(loopId: string): string {
  return join(LOOP_GRAPHS_DIR, `${loopId}.json`);
}

function ensureDir(workspaceRoot: string): string {
  const dir = join(workspaceRoot, LOOP_GRAPHS_DIR);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function readIndex(workspaceRoot: string): LoopGraphIndex {
  const indexPath = join(workspaceRoot, INDEX_PATH);
  if (!existsSync(indexPath)) {
    return { version: LOOP_GRAPH_VERSION, heads: [] };
  }
  try {
    return LoopGraphIndexSchema.parse(JSON.parse(readFileSync(indexPath, "utf8")));
  } catch {
    return { version: LOOP_GRAPH_VERSION, heads: [] };
  }
}

function writeIndex(workspaceRoot: string, index: LoopGraphIndex): void {
  ensureDir(workspaceRoot);
  const parsed = LoopGraphIndexSchema.parse(index);
  writeFileSync(join(workspaceRoot, INDEX_PATH), `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
}

function upsertHead(index: LoopGraphIndex, head: LoopGraphHead): LoopGraphIndex {
  const heads = index.heads.filter((item) => item.id !== head.id);
  return {
    ...index,
    heads: [head, ...heads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  };
}

export function listLoopGraphHeads(workspaceRoot: string): LoopGraphHead[] {
  return [...readIndex(workspaceRoot).heads].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

export function getLoopGraphIndex(workspaceRoot: string): LoopGraphIndex {
  return readIndex(workspaceRoot);
}

export function getLoopGraph(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument | null {
  const filePath = join(workspaceRoot, documentFilePath(loopId));
  if (!existsSync(filePath)) return null;
  try {
    return normalizeLoopGraphDocument(JSON.parse(readFileSync(filePath, "utf8")));
  } catch {
    return null;
  }
}

export function upsertLoopGraph(
  workspaceRoot: string,
  document: LoopGraphDocument,
): LoopGraphDocument {
  const parsed = normalizeLoopGraphDocument({
    ...document,
    updatedAt: new Date().toISOString(),
  });
  ensureDir(workspaceRoot);
  writeFileSync(
    join(workspaceRoot, documentFilePath(parsed.id)),
    `${JSON.stringify(parsed, null, 2)}\n`,
    "utf8",
  );
  let index = readIndex(workspaceRoot);
  index = upsertHead(index, headFromLoopDocument(parsed));
  if (!index.lastActiveId) {
    index = { ...index, lastActiveId: parsed.id };
  }
  writeIndex(workspaceRoot, index);
  return parsed;
}

export function createLoopGraph(
  workspaceRoot: string,
  projectId: string,
  title?: string,
): LoopGraphDocument {
  const doc = createEmptyLoopDocument({
    id: `loop_${randomUUID()}`,
    projectId,
    ...(title ? { title } : {}),
  });
  return upsertLoopGraph(workspaceRoot, doc);
}

export function deleteLoopGraph(workspaceRoot: string, loopId: string): boolean {
  const filePath = join(workspaceRoot, documentFilePath(loopId));
  if (!existsSync(filePath)) return false;
  unlinkSync(filePath);
  const index = readIndex(workspaceRoot);
  writeIndex(workspaceRoot, {
    ...index,
    heads: index.heads.filter((head) => head.id !== loopId),
    lastActiveId: index.lastActiveId === loopId ? undefined : index.lastActiveId,
  });
  return true;
}

export function setLastActiveLoopGraph(workspaceRoot: string, loopId: string): void {
  const index = readIndex(workspaceRoot);
  if (!index.heads.some((head) => head.id === loopId)) return;
  writeIndex(workspaceRoot, { ...index, lastActiveId: loopId });
}

export function linkLoopGraphToSession(
  workspaceRoot: string,
  loopId: string,
  sessionId: string,
): LoopGraphDocument | null {
  const doc = getLoopGraph(workspaceRoot, loopId);
  if (!doc) return null;
  if (doc.linkedSessionIds.includes(sessionId)) return doc;
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    linkedSessionIds: [...doc.linkedSessionIds, sessionId].slice(0, 20),
  });
}

export function unlinkLoopGraphFromSession(
  workspaceRoot: string,
  loopId: string,
  sessionId: string,
): LoopGraphDocument | null {
  const doc = getLoopGraph(workspaceRoot, loopId);
  if (!doc) return null;
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    linkedSessionIds: doc.linkedSessionIds.filter((id) => id !== sessionId),
  });
}

export function approveLoopSpec(
  workspaceRoot: string,
  loopId: string,
  spec: LoopSpec,
): LoopGraphDocument {
  const doc = getLoopGraph(workspaceRoot, loopId);
  if (!doc) {
    throw new Error(`Loop graph not found: ${loopId}`);
  }
  const issues = validateLoopSpecTopology(spec);
  if (issues.length > 0) {
    throw new Error(issues.map((issue) => issue.message).join("; "));
  }
  const next: LoopGraphDocument = {
    ...doc,
    approvedSpecs: [...doc.approvedSpecs, spec],
    pendingCompile: undefined,
  };
  return upsertLoopGraph(workspaceRoot, next);
}

export function savePendingCompile(
  workspaceRoot: string,
  loopId: string,
  pending: NonNullable<LoopGraphDocument["pendingCompile"]>,
): LoopGraphDocument {
  const doc = getLoopGraph(workspaceRoot, loopId);
  if (!doc) {
    throw new Error(`Loop graph not found: ${loopId}`);
  }
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    pendingCompile: pending,
  });
}

function requireLoop(workspaceRoot: string, loopId: string): LoopGraphDocument {
  const doc = getLoopGraph(workspaceRoot, loopId);
  if (!doc) {
    throw new Error(`Loop graph not found: ${loopId}`);
  }
  return doc;
}

export function setLoopComposerMode(
  workspaceRoot: string,
  loopId: string,
  mode: LoopAuthoringTurnRequest["mode"],
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    composerMode: mode,
  });
}

/**
 * Sync heuristic Ask/Edit path (baseline). Prefer `sendLoopAuthoringTurnAsync`
 * when a provider override is set or `useProvider` is requested.
 */
export function sendLoopAuthoringTurn(
  workspaceRoot: string,
  loopId: string,
  request: LoopAuthoringTurnRequest,
): LoopGraphDocument {
  const parsed = LoopAuthoringTurnRequestSchema.parse(request);
  if (parsed.useProvider || authoringCompleteOverride) {
    throw new Error(
      "Provider authoring requires sendLoopAuthoringTurnAsync (heuristic path refused)",
    );
  }
  return sendLoopAuthoringTurnHeuristic(workspaceRoot, loopId, parsed);
}

function sendLoopAuthoringTurnHeuristic(
  workspaceRoot: string,
  loopId: string,
  parsed: LoopAuthoringTurnRequest,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  const userMessage = makeAuthoringMessage("user", parsed.text);

  if (parsed.mode === "ask") {
    const unanswered = doc.draftGoalContext?.openQuestions.some((q) => !q.answer?.trim());
    if (unanswered) {
      throw new Error("Answer clarifying questions before sending another Ask turn");
    }
    const result = authorLoopGoalContextHeuristic({
      userText: parsed.text,
      threadLength: doc.authoringThread.length,
      draft: doc.draft,
      ...(doc.draftGoalContext ? { prior: doc.draftGoalContext } : {}),
      ...(doc.confirmedGoalContext ? { confirmed: doc.confirmedGoalContext } : {}),
    });
    const assistant = makeAuthoringMessage("assistant", result.assistantMessage);
    return upsertLoopGraph(workspaceRoot, {
      ...doc,
      authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
      draftGoalContext: result.draftGoalContext,
      authoringTrace: buildCompleteTrace(result.steps),
      pendingGraphEditOffer: undefined,
    });
  }

  const goalContext = doc.confirmedGoalContext ?? doc.draftGoalContext;
  const edit = editLoopGraphHeuristic({
    prompt: parsed.text,
    draft: doc.draft,
    ...(goalContext ? { goalContext } : {}),
    ...(parsed.selectedNodeId ? { selectedNodeId: parsed.selectedNodeId } : {}),
    ...(parsed.selectedEdgeId ? { selectedEdgeId: parsed.selectedEdgeId } : {}),
    ...(parsed.focus ? { focus: parsed.focus } : {}),
  });
  if (edit.outcome !== "propose") {
    const assistant = makeAuthoringMessage("assistant", edit.summary);
    return upsertLoopGraph(workspaceRoot, {
      ...doc,
      authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
      authoringTrace: buildCompleteTrace(edit.steps),
      pendingGraphEditOffer: undefined,
    });
  }
  const diff = diffIntentGraphs(doc.draft, edit.draft);
  // Propose-before-apply: do not mutate the live draft until Accept.
  // Manual canvas edits remain direct; AI Edit offers a reviewable patch.
  const assistant = makeAuthoringMessage(
    "assistant",
    `${edit.summary} Review the proposed graph diff, then Accept or Dismiss.`,
  );
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
    authoringTrace: buildCompleteTrace(
      edit.steps.filter((step) => step.kind !== "applying_patch"),
    ),
    pendingGraphEditOffer: {
      reason: edit.summary.slice(0, 500) || "Proposed graph edit",
      createdAt: new Date().toISOString(),
      proposedDraft: edit.draft,
      baseRevision: doc.draft.revision,
      ...(typeof goalContext?.revision === "number"
        ? { baseGoalRevision: goalContext.revision }
        : {}),
      summary: edit.summary.slice(0, 1000),
      diff,
    },
  });
}

export type SendLoopAuthoringTurnAsyncOptions = {
  /**
   * Production complete fn (usually ModelGateway-backed).
   * When `useProvider: true`, this or the module override is required —
   * never silently fall back to heuristics.
   */
  complete?: LoopAuthoringCompleteFn;
};

/**
 * Provider-capable authoring.
 * - `useProvider: true` → must have complete (override or options); never heuristic.
 * - `useProvider` omitted/false → deterministic heuristics (honest non-AI path).
 */
export async function sendLoopAuthoringTurnAsync(
  workspaceRoot: string,
  loopId: string,
  request: LoopAuthoringTurnRequest,
  options?: SendLoopAuthoringTurnAsyncOptions,
): Promise<LoopGraphDocument> {
  const parsed = LoopAuthoringTurnRequestSchema.parse(request);
  const complete = options?.complete ?? authoringCompleteOverride;
  if (parsed.useProvider === true) {
    if (!complete) {
      throw new Error(
        "Provider authoring requested but no model complete is configured (set a model profile in Settings, or inject a loopback complete for tests). Refusing silent heuristic fallback.",
      );
    }
  } else if (!complete) {
    return sendLoopAuthoringTurnHeuristic(workspaceRoot, loopId, parsed);
  }

  const doc = requireLoop(workspaceRoot, loopId);
  const userMessage = makeAuthoringMessage("user", parsed.text);

  if (parsed.mode === "ask") {
    const unanswered = doc.draftGoalContext?.openQuestions.some((q) => !q.answer?.trim());
    if (unanswered) {
      throw new Error("Answer clarifying questions before sending another Ask turn");
    }
  }

  if (parsed.mode === "create_agent") {
    if (parsed.useProvider === true) {
      throw new Error(
        "create_agent mode is not supported on the provider authoring path; use ask/edit",
      );
    }
    return sendLoopAuthoringTurnHeuristic(workspaceRoot, loopId, {
      ...parsed,
      mode: "edit",
    });
  }

  const goalContext = doc.confirmedGoalContext ?? doc.draftGoalContext;
  const providerResult = await runLoopAuthoringProvider({
    mode: parsed.mode,
    text: parsed.text,
    draft: doc.draft,
    threadLength: doc.authoringThread.length,
    deps: { complete },
    ...(parsed.focus ? { focus: parsed.focus } : {}),
    ...(parsed.selectedNodeId ? { selectedNodeId: parsed.selectedNodeId } : {}),
    ...(parsed.selectedEdgeId ? { selectedEdgeId: parsed.selectedEdgeId } : {}),
    ...(goalContext ? { goalContext } : {}),
  });

  if (providerResult.rejected) {
    const assistant = makeAuthoringMessage(
      "assistant",
      providerResult.assistantMessage,
    );
    return upsertLoopGraph(workspaceRoot, {
      ...doc,
      authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
      authoringTrace: buildCompleteTrace(providerResult.steps),
    });
  }

  if (parsed.mode === "ask") {
    const assistant = makeAuthoringMessage(
      "assistant",
      providerResult.assistantMessage,
    );
    return upsertLoopGraph(workspaceRoot, {
      ...doc,
      authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
      ...(providerResult.draftGoalContext
        ? { draftGoalContext: providerResult.draftGoalContext }
        : {}),
      authoringTrace: buildCompleteTrace(providerResult.steps),
      pendingGraphEditOffer: undefined,
    });
  }

  if (!providerResult.proposedDraft) {
    const assistant = makeAuthoringMessage(
      "assistant",
      providerResult.assistantMessage ||
        "Provider returned no graph proposal; clarify and retry.",
    );
    return upsertLoopGraph(workspaceRoot, {
      ...doc,
      authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
      authoringTrace: buildCompleteTrace(providerResult.steps),
      ...(providerResult.draftGoalContext
        ? { draftGoalContext: providerResult.draftGoalContext }
        : {}),
    });
  }

  const diff = diffIntentGraphs(doc.draft, providerResult.proposedDraft);
  const summary =
    providerResult.summary ?? "Proposed graph edit via provider";
  const assistant = makeAuthoringMessage(
    "assistant",
    providerResult.assistantMessage ||
      `${summary} Review the proposed graph diff, then Accept or Dismiss.`,
  );
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
    authoringTrace: buildCompleteTrace(providerResult.steps),
    pendingGraphEditOffer: {
      reason: summary.slice(0, 500),
      createdAt: new Date().toISOString(),
      proposedDraft: providerResult.proposedDraft,
      baseRevision: doc.draft.revision,
      ...(typeof goalContext?.revision === "number"
        ? { baseGoalRevision: goalContext.revision }
        : {}),
      summary: summary.slice(0, 1000),
      diff,
    },
  });
}

export function answerLoopGoalClarification(
  workspaceRoot: string,
  loopId: string,
  answers: LoopGoalClarificationAnswer[],
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  if (!doc.draftGoalContext) {
    throw new Error("No draft goal context to clarify");
  }
  const result = applyLoopGoalClarificationHeuristic({
    draft: doc.draftGoalContext,
    answers,
    threadLength: doc.authoringThread.length,
  });
  const userSummary = answers.map((a) => a.answer).join("; ");
  const userMessage = makeAuthoringMessage("user", userSummary || "Clarification answers");
  const assistant = makeAuthoringMessage("assistant", result.assistantMessage);
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    draftGoalContext: result.draftGoalContext,
    authoringThread: [...doc.authoringThread, userMessage, assistant].slice(-200),
    authoringTrace: buildCompleteTrace(result.steps),
  });
}

/**
 * Fold answers, then re-run provider Ask so clarification actually updates
 * the model-authored goal context. Fail closed when complete is missing.
 */
export async function answerLoopGoalClarificationAsync(
  workspaceRoot: string,
  loopId: string,
  answers: LoopGoalClarificationAnswer[],
  options?: SendLoopAuthoringTurnAsyncOptions & { useProvider?: boolean },
): Promise<LoopGraphDocument> {
  if (options?.useProvider === true) {
    const completeReady = options?.complete ?? authoringCompleteOverride;
    if (!completeReady) {
      throw new Error(
        "Provider authoring requested but no model complete is configured (set a model profile in Settings, or inject a loopback complete for tests). Refusing silent heuristic fallback.",
      );
    }
  }

  const folded = answerLoopGoalClarification(workspaceRoot, loopId, answers);
  if (options?.useProvider !== true) return folded;

  const complete = options?.complete ?? authoringCompleteOverride;
  if (!complete) {
    throw new Error(
      "Provider authoring requested but no model complete is configured (set a model profile in Settings, or inject a loopback complete for tests). Refusing silent heuristic fallback.",
    );
  }

  const answerText = answers
    .map((item) => `${item.questionId}: ${item.answer}`)
    .join("\n");
  const providerResult = await runLoopAuthoringProvider({
    mode: "ask",
    text: `The user answered clarifying questions:\n${answerText}\nRefresh the goal context from these answers.`,
    draft: folded.draft,
    threadLength: folded.authoringThread.length,
    deps: { complete },
    ...(folded.draftGoalContext ? { goalContext: folded.draftGoalContext } : {}),
  });
  const assistant = makeAuthoringMessage(
    "assistant",
    providerResult.assistantMessage,
  );
  return upsertLoopGraph(workspaceRoot, {
    ...folded,
    authoringThread: [...folded.authoringThread, assistant].slice(-200),
    ...(providerResult.draftGoalContext
      ? { draftGoalContext: providerResult.draftGoalContext }
      : {}),
    authoringTrace: buildCompleteTrace(providerResult.steps),
  });
}

/** Abandon unanswered clarifying questions and roll back the Ask turn that produced them. */
export function cancelLoopGoalClarification(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  if (!doc.draftGoalContext) {
    throw new Error("No draft goal context to cancel");
  }
  const unanswered = doc.draftGoalContext.openQuestions.some((q) => !q.answer?.trim());
  if (!unanswered) {
    throw new Error("No pending clarifying questions to cancel");
  }

  let thread = doc.authoringThread;
  if (
    thread.length >= 2 &&
    thread[thread.length - 1]?.role === "assistant" &&
    thread[thread.length - 2]?.role === "user"
  ) {
    thread = thread.slice(0, -2);
  }

  const { draftGoalContext: _removed, ...rest } = doc;
  return upsertLoopGraph(workspaceRoot, {
    ...rest,
    authoringThread: thread,
    authoringTrace: emptyAuthoringTrace(),
  });
}

export function confirmLoopGoalContext(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  if (!doc.draftGoalContext) {
    throw new Error("No draft goal context to confirm");
  }
  const unanswered = doc.draftGoalContext.openQuestions.some((q) => !q.answer?.trim());
  if (unanswered) {
    throw new Error("Answer clarifying questions before confirming goal context");
  }
  const confirmed = {
    ...doc.draftGoalContext,
    status: "confirmed" as const,
    updatedAt: new Date().toISOString(),
  };
  const graphPrompt = summarizeGoalContextForGraphPrompt(confirmed);
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    draftGoalContext: confirmed,
    confirmedGoalContext: confirmed,
    draft: {
      ...doc.draft,
      graphPrompt,
    },
    pendingGraphEditOffer: {
      reason: "Goal context confirmed. Generate a coarse draft graph?",
      createdAt: new Date().toISOString(),
    },
    authoringTrace: buildCompleteTrace([
      {
        id: `step_${randomUUID()}`,
        kind: "writing_context",
        label: "Goal context confirmed",
        at: new Date().toISOString(),
      },
    ]),
  });
}

export function acceptLoopGraphEditOffer(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  if (!doc.pendingGraphEditOffer) {
    throw new Error("No pending graph edit offer");
  }
  const offer = doc.pendingGraphEditOffer;
  if (
    typeof offer.baseRevision === "number" &&
    offer.baseRevision !== doc.draft.revision
  ) {
    throw new Error(
      "Graph edit offer is stale relative to the current draft; dismiss and re-propose",
    );
  }
  const goalRevision =
    doc.confirmedGoalContext?.revision ?? doc.draftGoalContext?.revision;
  if (
    typeof offer.baseGoalRevision === "number" &&
    typeof goalRevision === "number" &&
    offer.baseGoalRevision !== goalRevision
  ) {
    throw new Error(
      "Graph edit offer is stale relative to the goal context; dismiss and re-propose",
    );
  }

  if (offer.proposedDraft) {
    const history = pushIntentGraphHistory(doc.draftHistory, {
      id: `hist_${randomUUID()}`,
      at: new Date().toISOString(),
      label: (offer.summary ?? offer.reason).slice(0, 120),
      draft: doc.draft,
    });
    const assistant = makeAuthoringMessage(
      "assistant",
      offer.summary ?? "Applied proposed graph edit.",
    );
    return upsertLoopGraph(workspaceRoot, {
      ...doc,
      draft: offer.proposedDraft,
      draftHistory: history,
      // New applied edit invalidates redo forward stack.
      draftRedoStack: [],
      pendingGraphEditOffer: undefined,
      authoringThread: [...doc.authoringThread, assistant].slice(-200),
      authoringTrace: buildCompleteTrace([
        {
          id: `step_${randomUUID()}`,
          kind: "applying_patch",
          label: "Applied proposed graph edit",
          at: new Date().toISOString(),
        },
      ]),
    });
  }

  if (!doc.confirmedGoalContext) {
    throw new Error("Confirm a goal context before generating a graph");
  }
  const skeleton = buildCoarseLoopSkeletonFromGoal({
    context: doc.confirmedGoalContext,
    priorDraft: doc.draft,
  });
  const history = pushIntentGraphHistory(doc.draftHistory, {
    id: `hist_${randomUUID()}`,
    at: new Date().toISOString(),
    label: "Before skeleton from goal context",
    draft: doc.draft,
  });
  const assistant = makeAuthoringMessage("assistant", skeleton.summary);
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    draft: skeleton.draft,
    draftHistory: history,
    draftRedoStack: [],
    pendingGraphEditOffer: undefined,
    authoringThread: [...doc.authoringThread, assistant].slice(-200),
    authoringTrace: buildCompleteTrace(skeleton.steps),
  });
}

export function dismissLoopGraphEditOffer(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    pendingGraphEditOffer: undefined,
  });
}

export function undoLoopDraft(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  if (doc.draftHistory.length === 0) {
    throw new Error("Nothing to undo");
  }
  const previous = doc.draftHistory[doc.draftHistory.length - 1]!;
  const remaining = doc.draftHistory.slice(0, -1);
  const redoStack = pushIntentGraphHistory(doc.draftRedoStack ?? [], {
    id: `redo_${randomUUID()}`,
    at: new Date().toISOString(),
    label: previous.label,
    draft: doc.draft,
  });
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    draft: previous.draft,
    draftHistory: remaining,
    draftRedoStack: redoStack,
    authoringTrace: buildCompleteTrace([
      {
        id: `step_${randomUUID()}`,
        kind: "applying_patch",
        label: `Undid: ${previous.label}`,
        at: new Date().toISOString(),
      },
    ]),
  });
}

export function redoLoopDraft(
  workspaceRoot: string,
  loopId: string,
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  const redoStack = doc.draftRedoStack ?? [];
  if (redoStack.length === 0) {
    throw new Error("Nothing to redo");
  }
  const next = redoStack[redoStack.length - 1]!;
  const remainingRedo = redoStack.slice(0, -1);
  const history = pushIntentGraphHistory(doc.draftHistory, {
    id: `hist_${randomUUID()}`,
    at: new Date().toISOString(),
    label: `Before redo: ${next.label}`.slice(0, 120),
    draft: doc.draft,
  });
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    draft: next.draft,
    draftHistory: history,
    draftRedoStack: remainingRedo,
    authoringTrace: buildCompleteTrace([
      {
        id: `step_${randomUUID()}`,
        kind: "applying_patch",
        label: `Redid: ${next.label}`,
        at: new Date().toISOString(),
      },
    ]),
  });
}

/** Mark authoring as running (optional UI hint before async LLM; stubs complete synchronously). */
export function markLoopAuthoringRunning(
  workspaceRoot: string,
  loopId: string,
  label = "Working…",
): LoopGraphDocument {
  const doc = requireLoop(workspaceRoot, loopId);
  return upsertLoopGraph(workspaceRoot, {
    ...doc,
    authoringTrace: buildRunningTrace([
      {
        id: `step_${randomUUID()}`,
        kind: "thinking",
        label,
        at: new Date().toISOString(),
      },
    ]),
  });
}
