/**
 * AG-12 Prompt-Cache-Stable Prefix Discipline.
 *
 * Keeps system prompt + tool definitions (+ static repo-map already folded
 * into the system prompt) byte-stable across turns so Anthropic/OpenAI prompt
 * caches hit. Dynamic plan/step state must live in trailing user/assistant
 * messages — never in this prefix.
 */

import { createHash } from "node:crypto";

import type { ModelToolDefinition } from "../../../contracts/model-gateway.js";
import { estimateTokensFromText } from "../compaction/token-budget.js";
import type {
  PromptCachePrefixSnapshot,
  PromptCacheTurnTelemetry,
  ModelPhase,
} from "./types.js";

/** Patterns that must not appear in a cacheable system prefix. */
const VOLATILE_PATTERNS: readonly RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/u, // ISO timestamps
  /\brun_[A-Za-z0-9_-]+\b/u,
  /\bevt_[A-Za-z0-9_-]+\b/u,
  /\bMath\.random\b/u,
];

/**
 * Deterministic JSON for tool definitions: name-sorted, keys sorted recursively.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

/**
 * Sort tools by name and canonicalize parameters for byte-stable serialization.
 * Does not mutate the input array.
 */
export function canonicalizeTools(
  tools: readonly ModelToolDefinition[],
): ModelToolDefinition[] {
  return [...tools]
    .map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.function.name,
        ...(tool.function.description !== undefined
          ? { description: tool.function.description }
          : {}),
        parameters: canonicalizeJsonValue(tool.function.parameters) as Record<
          string,
          unknown
        >,
      },
    }))
    .sort((a, b) => a.function.name.localeCompare(b.function.name));
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    out[key] = canonicalizeJsonValue(record[key]);
  }
  return out;
}

export function hashPrefixText(prefixText: string): string {
  return createHash("sha256").update(prefixText, "utf8").digest("hex");
}

/**
 * Scan for volatile markers that would thrash prompt caches.
 * Returns human-readable findings (empty when clean).
 */
export function findVolatilePrefixMarkers(text: string): string[] {
  const findings: string[] = [];
  for (const pattern of VOLATILE_PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      findings.push(`volatile_marker:${match[0]}`);
    }
  }
  return findings;
}

/**
 * Build the cacheable prefix snapshot from system prompt + tools.
 * Repo-map must already be folded into `systemPrompt` (static for the run).
 */
export function buildCacheablePrefix(input: {
  systemPrompt: string;
  tools: readonly ModelToolDefinition[];
  repoMapIncluded?: boolean;
}): PromptCachePrefixSnapshot {
  const canonicalTools = canonicalizeTools(input.tools);
  const toolsJson = stableStringify(canonicalTools);
  const prefixText = `${input.systemPrompt}\n\n__TOOLS__\n${toolsJson}`;
  return {
    prefixText,
    prefixHash: hashPrefixText(prefixText),
    estimatedPrefixTokens: estimateTokensFromText(prefixText),
    parts: {
      systemPrompt: input.systemPrompt,
      toolsJson,
      repoMapIncluded: input.repoMapIncluded === true,
    },
  };
}

/**
 * Assert prefix discipline for tests / debug. Throws when volatile markers
 * appear in the system prompt (tools are already canonicalized).
 */
export function assertPrefixCacheSafe(systemPrompt: string): void {
  const findings = findVolatilePrefixMarkers(systemPrompt);
  if (findings.length > 0) {
    throw new Error(
      `Prompt-cache prefix is not byte-stable: ${findings.join(", ")}`,
    );
  }
}

export class PromptCacheTelemetryTracker {
  private previousHash: string | undefined;
  private readonly turns: PromptCacheTurnTelemetry[] = [];
  private stableTurnCount = 0;
  private unstableTurnCount = 0;

  record(input: {
    turn: number;
    phase: ModelPhase;
    snapshot: PromptCachePrefixSnapshot;
    modelId: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
    estimatedCostUsd?: number;
  }): PromptCacheTurnTelemetry {
    const isBaseline = this.previousHash === undefined;
    const prefixStable =
      isBaseline || this.previousHash === input.snapshot.prefixHash;
    if (!isBaseline) {
      if (prefixStable) this.stableTurnCount += 1;
      else this.unstableTurnCount += 1;
    }
    this.previousHash = input.snapshot.prefixHash;

    const row: PromptCacheTurnTelemetry = {
      turn: input.turn,
      phase: input.phase,
      prefixHash: input.snapshot.prefixHash,
      prefixStable,
      estimatedPrefixTokens: input.snapshot.estimatedPrefixTokens,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      modelId: input.modelId,
      ...(input.cacheReadInputTokens !== undefined
        ? { cacheReadInputTokens: input.cacheReadInputTokens }
        : {}),
      ...(input.cacheCreationInputTokens !== undefined
        ? { cacheCreationInputTokens: input.cacheCreationInputTokens }
        : {}),
      ...(input.estimatedCostUsd !== undefined
        ? { estimatedCostUsd: input.estimatedCostUsd }
        : {}),
    };
    this.turns.push(row);
    return row;
  }

  getTurns(): readonly PromptCacheTurnTelemetry[] {
    return this.turns;
  }

  summary(): {
    turns: number;
    stableTransitions: number;
    unstableTransitions: number;
    uniquePrefixHashes: number;
    totalCacheReadInputTokens: number;
    totalCacheCreationInputTokens: number;
  } {
    const hashes = new Set(this.turns.map((t) => t.prefixHash));
    return {
      turns: this.turns.length,
      stableTransitions: this.stableTurnCount,
      unstableTransitions: this.unstableTurnCount,
      uniquePrefixHashes: hashes.size,
      totalCacheReadInputTokens: this.turns.reduce(
        (sum, t) => sum + (t.cacheReadInputTokens ?? 0),
        0,
      ),
      totalCacheCreationInputTokens: this.turns.reduce(
        (sum, t) => sum + (t.cacheCreationInputTokens ?? 0),
        0,
      ),
    };
  }
}
