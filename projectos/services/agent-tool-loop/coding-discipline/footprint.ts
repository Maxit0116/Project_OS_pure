/**
 * Measure the cacheable coding prefix (system prompt + builtin tool schemas)
 * for token/char footprint regression tests.
 */

import {
  createFullBuiltinTools,
  createGoldenTools,
  createToolsForProfile,
} from "../builtins.js";
import {
  buildCacheablePrefix,
  canonicalizeTools,
} from "../model-tiering/prefix-stability.js";
import { AgentToolRegistry } from "../tool-registry.js";
import type { AgentToolProfile } from "../tool-profile.js";
import { DEFAULT_CODING_SYSTEM_PROMPT } from "./system-prompt.js";

/** Pre-V6 baseline measured on the V5 `agent` tip (chars/4 estimator). */
export const LEGACY_CODING_PREFIX_FOOTPRINT = {
  systemPromptChars: 556,
  toolsJsonChars: 13_756,
  prefixChars: 14_324,
  estimatedPrefixTokens: 3_581,
  toolDescriptionChars: 3_101,
} as const;

export interface CodingPrefixFootprint {
  systemPromptChars: number;
  toolsJsonChars: number;
  prefixChars: number;
  estimatedPrefixTokens: number;
  toolDescriptionChars: number;
  toolCount: number;
  prefixHash: string;
  systemPrompt: string;
  toolsJson: string;
  toolProfile: AgentToolProfile;
}

export function measureCodingPrefixFootprint(
  systemPrompt: string = DEFAULT_CODING_SYSTEM_PROMPT,
  profile: AgentToolProfile = "golden",
): CodingPrefixFootprint {
  const tools =
    profile === "golden" ? createGoldenTools() : createFullBuiltinTools();
  const registry = new AgentToolRegistry();
  registry.registerAll(tools);
  const modelTools = canonicalizeTools(registry.toModelTools());
  const snapshot = buildCacheablePrefix({
    systemPrompt,
    tools: modelTools,
  });
  const toolDescriptionChars = modelTools.reduce(
    (sum, tool) => sum + (tool.function.description?.length ?? 0),
    0,
  );
  return {
    systemPromptChars: systemPrompt.length,
    toolsJsonChars: snapshot.parts.toolsJson.length,
    prefixChars: snapshot.prefixText.length,
    estimatedPrefixTokens: snapshot.estimatedPrefixTokens,
    toolDescriptionChars,
    toolCount: modelTools.length,
    prefixHash: snapshot.prefixHash,
    systemPrompt,
    toolsJson: snapshot.parts.toolsJson,
    toolProfile: profile,
  };
}

/** Compare golden vs full tool-schema JSON size (char footprint). */
export function measureToolSchemaReduction(): {
  golden: CodingPrefixFootprint;
  full: CodingPrefixFootprint;
  toolsJsonReductionRatio: number;
  estimatedTokenReductionRatio: number;
} {
  const golden = measureCodingPrefixFootprint(
    DEFAULT_CODING_SYSTEM_PROMPT,
    "golden",
  );
  const full = measureCodingPrefixFootprint(
    DEFAULT_CODING_SYSTEM_PROMPT,
    "full",
  );
  const toolsJsonReductionRatio =
    full.toolsJsonChars > 0
      ? (full.toolsJsonChars - golden.toolsJsonChars) / full.toolsJsonChars
      : 0;
  const estimatedTokenReductionRatio =
    full.estimatedPrefixTokens > 0
      ? (full.estimatedPrefixTokens - golden.estimatedPrefixTokens) /
        full.estimatedPrefixTokens
      : 0;
  return {
    golden,
    full,
    toolsJsonReductionRatio,
    estimatedTokenReductionRatio,
  };
}

export function footprintReductionRatio(
  current: Pick<CodingPrefixFootprint, "estimatedPrefixTokens">,
  baseline: Pick<
    typeof LEGACY_CODING_PREFIX_FOOTPRINT,
    "estimatedPrefixTokens"
  > = LEGACY_CODING_PREFIX_FOOTPRINT,
): number {
  if (baseline.estimatedPrefixTokens <= 0) return 0;
  return (
    (baseline.estimatedPrefixTokens - current.estimatedPrefixTokens) /
    baseline.estimatedPrefixTokens
  );
}

/** Ensure createToolsForProfile stays wired for both profiles. */
export function listProfileToolNames(
  profile: AgentToolProfile,
): string[] {
  return createToolsForProfile(profile).map((tool) => tool.name);
}
