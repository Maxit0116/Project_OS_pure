import { z } from "zod";

import { ContextAssemblySchema } from "./context-assembly.js";

import {
  AgentAnswerResultSchema,
  AgentConversationScopeSchema,
  AskExplorationTraceSchema,
} from "./agent-conversation.js";
import { RetrievalSummarySchema } from "./retrieval.js";
import { DiagramRefSchema } from "./diagram-graph.js";
import { DebugSessionSnapshotSchema } from "./debug-session.js";
import { ImplementationPlanSchema, LatestPlanTraceSchema } from "./implementation-plan.js";
import { PromptRefinementSchema } from "./prompt-refinement.js";
import { RequestIntentSchema } from "./request-intent.js";
import {
  ComposerDraftSchema,
  PromptAttachmentSchema,
} from "./prompt-composer.js";

export const ConversationCheckpointSchema = z
  .object({
    id: z.string().min(1),
    messageId: z.string().min(1),
    backupId: z.string().min(1),
    runId: z.string().min(1),
    createdAt: z.string().min(1),
    filesChanged: z.array(z.string()),
  })
  .strict();

export const CHAT_SESSION_MAX_COUNT = 100;
export const CHAT_SESSION_MAX_PINNED = 50;

export const ChatSessionVersionSchema = z.union([
  z.literal("0.1.0"),
  z.literal("0.2.0"),
]);

export const ChatSessionStatusSchema = z.enum([
  "idle",
  "running",
  "awaiting_review",
  "error",
]);

/**
 * Persisted chat modes. Canonical UI stances are `change` | `deeptalk` | `debug`.
 * Legacy ask/plan/anchored/team_memory remain parseable for hydrate; normalize via
 * `normalizeChatSessionMode` (see chat-mode-normalize.ts / Consolidation Dev Plan).
 */
export const ChatSessionModeSchema = z.enum([
  "ask",
  "change",
  "plan",
  "debug",
  "team_memory",
  "anchored",
  "deeptalk",
]);

export const ChatSessionTitleSourceSchema = z.enum(["auto", "manual"]);

export const ChatSessionClassificationSchema = z.enum(["topic", "misc"]);

export const ChatSessionClassificationSourceSchema = z.enum(["auto", "manual"]);

/** Curated Session Graph card strip kinds (not full chat history). */
export const SessionGraphStripKindSchema = z.enum([
  "intent",
  "decision",
  "question",
  "outcome",
  "note",
]);

export const SESSION_GRAPH_STRIP_TITLE_MAX = 80;
/** Visible rows before the node-card strip scrolls; also caps persisted previewStrip. */
export const SESSION_GRAPH_STRIP_MAX_ITEMS = 10;

export const SessionGraphStripItemSchema = z
  .object({
    id: z.string().min(1),
    kind: SessionGraphStripKindSchema,
    title: z.string().trim().min(1).max(SESSION_GRAPH_STRIP_TITLE_MAX),
    ts: z.string().min(1),
    /** Prefer the user prompt id so ChatPanel / conversation nav can reveal the same turn. */
    messageId: z.string().min(1).optional(),
    /** Chat mode of the linked user turn — matches Conversation Nav stack-bar color. */
    chatMode: ChatSessionModeSchema.optional(),
  })
  .strict();

export const SessionContextDigestSchema = z
  .object({
    responsibility: z.string().trim().min(1).max(240),
    decisions: z.array(z.string().trim().min(1).max(240)).max(3),
    openQuestions: z.array(z.string().trim().min(1).max(240)).max(3),
    refs: z.array(z.string().trim().min(1).max(240)).max(5),
    updatedAt: z.string().min(1),
    throughMessageId: z.string().min(1),
  })
  .strict();

/** Where a user turn originated outside the composer (e.g. a Reminder Graph memo). */
export const ChatMessageSourceSchema = z
  .object({
    kind: z.literal("reminder_memo"),
    memoId: z.string().min(1).max(120),
  })
  .strict();
export type ChatMessageSource = z.infer<typeof ChatMessageSourceSchema>;

export const ChatMessageSchema = z
  .object({
    id: z.string().min(1),
    role: z.enum(["user", "assistant", "system"]),
    content: z.string(),
    format: z.enum(["plain", "markdown"]).optional(),
    notice: z.string().optional(),
    timestamp: z.string().min(1),
    attachments: z.array(PromptAttachmentSchema).optional(),
    invokedSkillId: z.string().min(1).optional(),
    source: ChatMessageSourceSchema.optional(),
    explorationTrace: AskExplorationTraceSchema.optional(),
    retrievalSummary: RetrievalSummarySchema.optional(),
    /** Diagrams the agent chose to draw for this turn (jump targets in chat + Agent Flow). */
    diagramRefs: z.array(DiagramRefSchema).max(8).optional(),
    checkpointId: z.string().min(1).optional(),
    /** Mode active when this user turn was sent (nav rail color / history). */
    chatMode: ChatSessionModeSchema.optional(),
  })
  .strict();

export const ChatSessionHeadSchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    createdAt: z.string().min(1),
    lastUpdatedAt: z.string().min(1),
    chatMode: ChatSessionModeSchema,
    isArchived: z.boolean(),
    status: ChatSessionStatusSchema,
    subtitle: z.string().optional(),
    titleSource: ChatSessionTitleSourceSchema.optional(),
    titleGeneratedAt: z.string().min(1).optional(),
    parentSessionId: z.string().min(1).optional(),
    forkMessageId: z.string().min(1).optional(),
    /**
     * How the parent→child edge is drawn on Session Graph.
     * `below` = full-context / title / latest-turn fork under the parent.
     * `aside` = mid-turn fork attached to a strip row on the parent's right.
     */
    forkLayout: z.enum(["below", "aside"]).optional(),
    /** Display-only anchor for a changed graph relationship; preserves original fork context. */
    forkDisplayMessageId: z.string().optional(),
    /** Y offset (px) from parent card top for aside-edge attachment. */
    forkAnchorOffsetY: z.number().finite().optional(),
    /** Shared canvas group for topic sessions. Multi-root forests share one graphId. */
    graphId: z.string().min(1).optional(),
    /** Cache of Session Workspace membership. Authoritative list lives in the workspace doc. */
    workspaceId: z.string().min(1).optional(),
    classification: ChatSessionClassificationSchema.optional(),
    classificationSource: ChatSessionClassificationSourceSchema.optional(),
    responsibility: z.string().trim().min(1).max(240).optional(),
    /** Curated highlight reel for Session Graph cards (newest first, max 5). */
    previewStrip: z.array(SessionGraphStripItemSchema).max(SESSION_GRAPH_STRIP_MAX_ITEMS).optional(),
    /** Message count for Session Graph card footers. */
    messageCount: z.number().int().nonnegative().optional(),
  })
  .strict();

export const LatestAskTraceSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("running"),
      scope: AgentConversationScopeSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("complete"),
      scope: AgentConversationScopeSchema,
      result: AgentAnswerResultSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("cancelled"),
      scope: AgentConversationScopeSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("error"),
      scope: AgentConversationScopeSchema,
      message: z.string(),
    })
    .strict(),
]);

export const ChatSessionSnapshotSchema = z
  .object({
    pendingRefinement: PromptRefinementSchema.nullable().optional(),
    refinementConfirmed: z.boolean().optional(),
    latestAskTrace: LatestAskTraceSchema.nullable().optional(),
    pendingPlan: ImplementationPlanSchema.nullable().optional(),
    planConfirmed: z.boolean().optional(),
    latestPlanTrace: LatestPlanTraceSchema.nullable().optional(),
    debugSession: DebugSessionSnapshotSchema.nullable().optional(),
    agentFlowSubject: z.enum(["ask", "run", "plan", "debug"]).optional(),
    flowStatus: ChatSessionStatusSchema.optional(),
    activeRunId: z.string().nullable().optional(),
    hasPendingRefinement: z.boolean().optional(),
    hasPendingPlan: z.boolean().optional(),
    activeCustomModeSkillId: z.string().min(1).nullable().optional(),
    customModePreviousChatMode: ChatSessionModeSchema.nullable().optional(),
    /** Workforce agent for Agent Mode; null = General Agent. */
    activeAgentDefinitionId: z.string().min(1).nullable().optional(),
    conversationCheckpoints: z.array(ConversationCheckpointSchema).optional(),
    /** Hashes of the last delivered six-slot assembly. No slot bodies. */
    latestContextAssembly: ContextAssemblySchema.optional(),
    /** An Agent request's intent card that was not yet approved; it comes back with the conversation. */
    pendingIntent: RequestIntentSchema.nullable().optional(),
  })
  .strict();

export const SessionCompactionSchema = z
  .object({
    hash: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
    sourceMessageIds: z.array(z.string().min(1)),
    summary: z.string().max(8_000),
    createdAt: z.string().min(1),
  })
  .strict();

export const ChatSessionRecordSchema = z
  .object({
    version: ChatSessionVersionSchema,
    head: ChatSessionHeadSchema,
    messages: z.array(ChatMessageSchema),
    draftInput: z.string().optional(),
    draftComposer: ComposerDraftSchema.optional(),
    snapshot: ChatSessionSnapshotSchema.optional(),
    contextDigest: SessionContextDigestSchema.optional(),
    inheritedDigest: SessionContextDigestSchema.optional(),
    compaction: SessionCompactionSchema.optional(),
  })
  .strict();

export const ChatSessionIndexSchema = z
  .object({
    version: ChatSessionVersionSchema,
    pinnedIds: z.array(z.string().min(1)),
    lastActiveId: z.string().min(1).optional(),
    heads: z.array(ChatSessionHeadSchema),
  })
  .strict();

export type ChatSessionStatus = z.infer<typeof ChatSessionStatusSchema>;
export type ChatSessionMode = z.infer<typeof ChatSessionModeSchema>;
export type ChatSessionTitleSource = z.infer<typeof ChatSessionTitleSourceSchema>;
export type ChatSessionClassification = z.infer<typeof ChatSessionClassificationSchema>;
export type ChatSessionClassificationSource = z.infer<
  typeof ChatSessionClassificationSourceSchema
>;
export type SessionGraphStripKind = z.infer<typeof SessionGraphStripKindSchema>;
export type SessionGraphStripItem = z.infer<typeof SessionGraphStripItemSchema>;
export type SessionContextDigest = z.infer<typeof SessionContextDigestSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatSessionHead = z.infer<typeof ChatSessionHeadSchema>;
export type LatestAskTrace = z.infer<typeof LatestAskTraceSchema>;
export type ChatSessionSnapshot = z.infer<typeof ChatSessionSnapshotSchema>;
export type SessionCompaction = z.infer<typeof SessionCompactionSchema>;
export type ChatSessionRecord = z.infer<typeof ChatSessionRecordSchema>;
export type ChatSessionIndex = z.infer<typeof ChatSessionIndexSchema>;
