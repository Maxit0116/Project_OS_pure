import { z } from "zod";

import { BugAlignmentItemSchema } from "./alignment-contract.js";
import { AgentConversationScopeSchema, AskExplorationTraceSchema } from "./agent-conversation.js";
import {
  HarnessHypothesisSchema,
  HarnessProposedFixSchema,
  HarnessVerificationSchema,
} from "./harness.js";
import {
  DiagramProposalSchema,
  DiagramRefSchema,
  MAX_AGENT_DIAGRAMS_PER_TURN,
} from "./diagram-graph.js";
import { ModelImagePartSchema } from "./model-gateway.js";
import { PromptComposerFieldsSchema } from "./prompt-composer.js";

export const DebugSessionVersionSchema = z.literal("0.1.0");

export const DebugInstrumentationStatusSchema = z.enum([
  "pending",
  "applied",
  "removed",
]);

export const DebugInstrumentationSchema = z
  .object({
    id: z.string().min(1),
    filePath: z.string().min(1),
    lineRange: z.string().min(1),
    kind: z.enum(["fetch_log", "console_log"]),
    status: DebugInstrumentationStatusSchema,
    hypothesisId: z.string().min(1).optional(),
  })
  .strict();

export const DebugLogEntrySchema = z
  .object({
    timestamp: z.string().min(1),
    sessionId: z.string().min(1),
    hypothesisId: z.string().min(1).optional(),
    location: z.string().min(1),
    payload: z.unknown(),
  })
  .strict();

export const DebugSessionPhaseSchema = z.enum([
  "align",
  "hypothesize",
  "instrument",
  "reproduce",
  "analyze",
  "fix",
  "verify",
  "cleanup",
  "complete",
]);

export const DebugSessionSchema = z
  .object({
    version: DebugSessionVersionSchema,
    sessionId: z.string().min(1),
    projectId: z.string().min(1),
    scope: AgentConversationScopeSchema,
    bugDescription: z.string().trim().min(1),
    reproSteps: z.array(z.string().trim().min(1)),
    hypotheses: z.array(HarnessHypothesisSchema),
    chosenRootCauseId: z.string().min(1).optional(),
    proposedFix: HarnessProposedFixSchema.optional(),
    instrumentation: z.array(DebugInstrumentationSchema),
    logEntries: z.array(DebugLogEntrySchema),
    phase: DebugSessionPhaseSchema,
    linkedRunId: z.string().min(1).optional(),
    verification: HarnessVerificationSchema,
    debugLogPort: z.number().int().positive().optional(),
    chatSessionId: z.string().min(1).optional(),
    explorationTrace: AskExplorationTraceSchema.optional(),
    /** Multi-bug alignment; absent on legacy sessions = single implicit bug. */
    bugs: z.array(BugAlignmentItemSchema).max(24).optional(),
    bugsAligned: z.boolean().optional(),
    /** Set only on the submitDebugRepro response (never stored): diagrams the agent chose to attach. */
    diagramProposals: z.array(DiagramProposalSchema).max(MAX_AGENT_DIAGRAMS_PER_TURN).optional(),
    /** Host-owned: diagrams generated for this session. */
    diagramRefs: z.array(DiagramRefSchema).max(8).optional(),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict();

export const StartDebugSessionRequestSchema = z
  .object({
    projectId: z.string().min(1),
    scope: AgentConversationScopeSchema,
    bugDescription: z.string().trim().min(1),
    rawError: z.string().optional(),
    chatSessionId: z.string().min(1).optional(),
    images: z.array(ModelImagePartSchema).max(4).optional(),
  })
  .merge(PromptComposerFieldsSchema)
  .strict();

export const SubmitDebugReproRequestSchema = z
  .object({
    sessionId: z.string().min(1),
    logs: z.array(DebugLogEntrySchema).optional(),
    /** Offer the agent the option to attach a diagram to its root-cause analysis. */
    diagramTool: z.boolean().optional(),
  })
  .strict();

export const DebugSessionSnapshotSchema = DebugSessionSchema;

export type DebugSessionVersion = z.infer<typeof DebugSessionVersionSchema>;
export type DebugInstrumentationStatus = z.infer<
  typeof DebugInstrumentationStatusSchema
>;
export type DebugInstrumentation = z.infer<typeof DebugInstrumentationSchema>;
export type DebugLogEntry = z.infer<typeof DebugLogEntrySchema>;
export type DebugSessionPhase = z.infer<typeof DebugSessionPhaseSchema>;
export type DebugSession = z.infer<typeof DebugSessionSchema>;
export type StartDebugSessionRequest = z.infer<
  typeof StartDebugSessionRequestSchema
>;
export type SubmitDebugReproRequest = z.infer<
  typeof SubmitDebugReproRequestSchema
>;
export type DebugSessionSnapshot = z.infer<typeof DebugSessionSnapshotSchema>;
