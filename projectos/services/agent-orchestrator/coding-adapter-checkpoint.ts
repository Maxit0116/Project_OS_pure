import { z } from "zod";

import {
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  ACP_RUNTIME_ID,
  GROK_BUILD_RUNTIME_ID,
  type CodingEngineId,
  type CodingEnginePreference,
} from "../harness/runtime-adapters/types.js";

/** Registry / picker id for Path C auto-select (not a concrete engine). */
export const CODING_ENGINE_AUTO_ID = "auto" as const;

export const CodingEngineIdSchema = z.enum([
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  ACP_RUNTIME_ID,
  GROK_BUILD_RUNTIME_ID,
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
]);

/**
 * Opaque bag stored on `RunCheckpoint.adapterCheckpoint` so follow-up turns
 * can `resumeSession` on the same engine that ran turn 1.
 */
export const CodingAdapterCheckpointSchema = z
  .object({
    kind: z.literal("coding_engine"),
    engineKind: CodingEngineIdSchema,
    sessionId: z.string().min(1).optional(),
    preference: z
      .union([CodingEngineIdSchema, z.literal("auto")])
      .optional(),
    updatedAt: z.string().min(1).optional(),
  })
  .strict();

export type CodingAdapterCheckpoint = z.infer<
  typeof CodingAdapterCheckpointSchema
>;

export function codingCheckpointId(runId: string): string {
  return `checkpoint_coding_${runId}`;
}

export function parseCodingAdapterCheckpoint(
  value: unknown,
): CodingAdapterCheckpoint | undefined {
  const parsed = CodingAdapterCheckpointSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function isCodingEnginePreference(
  value: string,
): value is CodingEnginePreference {
  return (
    value === "auto" ||
    value === CLAUDE_CODE_RUNTIME_ID ||
    value === CODEX_RUNTIME_ID ||
    value === ACP_RUNTIME_ID ||
    value === GROK_BUILD_RUNTIME_ID ||
    value === BUILTIN_TOOL_LOOP_RUNTIME_ID
  );
}

export function isConcreteCodingEngineId(
  value: string,
): value is CodingEngineId {
  return CodingEngineIdSchema.safeParse(value).success;
}
