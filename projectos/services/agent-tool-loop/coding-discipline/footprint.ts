/**
 * Measure the cacheable coding prefix (system prompt + builtin tool schemas)
 * for token/char footprint regression tests.
 */

import { createBuiltinTools } from "../builtins.js";
import {
  buildCacheablePrefix,
  canonicalizeTools,
} from "../model-tiering/prefix-stability.js";
import { AgentToolRegistry } from "../tool-registry.js";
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
}

export function measureCodingPrefixFootprint(
  systemPrompt: string = DEFAULT_CODING_SYSTEM_PROMPT,
): CodingPrefixFootprint {
  const tools = createBuiltinTools();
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
