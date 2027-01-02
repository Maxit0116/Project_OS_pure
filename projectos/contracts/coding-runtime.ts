import { z } from "zod";

export const CodingEngineIdSchema = z.enum([
  "claude-code",
  "codex",
  "acp",
  "grok-build",
  "builtin-tool-loop",
]);

export const CodingEnginePreferenceSchema = z.union([
  CodingEngineIdSchema,
  z.literal("auto"),
]);

export const CodingRuntimeProbeResultSchema = z
  .object({
    id: CodingEngineIdSchema,
    available: z.boolean(),
    command: z.string().min(1),
    version: z.string().min(1).optional(),
    detail: z.string().min(1).optional(),
  })
  .strict();

export const CodingRuntimeProbeSnapshotSchema = z
  .object({
    runtimes: z.record(CodingEngineIdSchema, CodingRuntimeProbeResultSchema),
    recommendedDefault: CodingEngineIdSchema,
  })
  .strict();

export const CodingApprovalDecisionSchema = z.enum([
  "allow",
  "deny",
  "allow-session",
]);

export const ResolveCodingApprovalRequestSchema = z
  .object({
    runId: z.string().trim().min(1),
    approvalId: z.string().trim().min(1),
    decision: CodingApprovalDecisionSchema,
  })
  .strict();

export const ResolveCodingApprovalResultSchema = z
  .object({
    resolved: z.boolean(),
  })
  .strict();

export type CodingEngineId = z.infer<typeof CodingEngineIdSchema>;
export type CodingEnginePreference = z.infer<typeof CodingEnginePreferenceSchema>;
export type CodingRuntimeProbeResult = z.infer<
  typeof CodingRuntimeProbeResultSchema
>;
export type CodingRuntimeProbeSnapshot = z.infer<
  typeof CodingRuntimeProbeSnapshotSchema
>;
export type CodingApprovalDecision = z.infer<typeof CodingApprovalDecisionSchema>;
export type ResolveCodingApprovalRequest = z.infer<
  typeof ResolveCodingApprovalRequestSchema
>;
export type ResolveCodingApprovalResult = z.infer<
  typeof ResolveCodingApprovalResultSchema
>;
