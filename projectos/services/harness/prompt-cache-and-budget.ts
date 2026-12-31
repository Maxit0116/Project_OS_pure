/**
 * Milestone X1-C — Strict Prompt-Cache Prefix Stability Guard + Soft/Hard
 * Token & Cost Budget Circuit.
 *
 * Keeps `(staticSystemPrompt + canonicalToolSchemas + repoRulesBlock)` byte-
 * stable across turns so provider prompt caches hit. All dynamic per-turn
 * content (memories, diagnostics, timestamps, latest errors) is placed in a
 * trailing turn message so the prefix hash stays invariant.
 *
 * TaskBudgetController returns deterministic action directives:
 *   continue → compact_and_downgrade → pause_for_approval
 */

import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CacheStableRole = "system" | "user" | "assistant" | "tool";

export interface CacheStableMessage {
  role: CacheStableRole;
  content: string;
  /** Optional tool-call id for role=tool. */
  toolCallId?: string;
  name?: string;
}

export interface ToolSchemaLike {
  type?: string;
  function?: {
    name: string;
    description?: string;
    parameters?: unknown;
  };
  name?: string;
  description?: string;
  parameters?: unknown;
  [key: string]: unknown;
}

export interface DynamicTurnContext {
  recalledMemories?: string;
  diagnostics?: string;
  latestErrors?: string;
  /** Wall-clock / turn clock — MUST stay out of the static prefix. */
  currentTimestamp?: string;
  /** Free-form trailing notes (steering, nudges, etc.). */
  extra?: string;
  [key: string]: unknown;
}

export interface BuildCacheStableMessagesInput {
  staticSystemPrompt: string;
  toolSchemas: readonly ToolSchemaLike[];
  repoRulesBlock: string;
  conversationHistory: readonly CacheStableMessage[];
  dynamicTurnContext: DynamicTurnContext;
}

export interface CacheStableMessagesResult {
  /** Full message list ready for the model. */
  messages: CacheStableMessage[];
  /** Immutable cacheable prefix text. */
  prefixText: string;
  /** sha256 of prefixText. */
  prefixHash: string;
  /** Canonicalized tool schemas JSON embedded in the prefix. */
  canonicalToolSchemas: string;
  /** Index of the trailing dynamic turn message. */
  dynamicMessageIndex: number;
}

export interface PromptCacheMonitorSnapshot {
  prefixHash: string;
  prefixStable: boolean;
  turn: number;
  volatileFindings: string[];
}

export interface PromptCacheMonitorSummary {
  turns: number;
  prefixDriftCount: number;
  estimatedCacheHitRate: number;
  uniquePrefixHashes: number;
  lastPrefixHash: string | null;
  volatileInjectionCount: number;
}

export type BudgetAction =
  | "continue"
  | "compact_and_downgrade"
  | "pause_for_approval";

export interface TaskBudgetLimits {
  softTokenLimit: number;
  hardTokenLimit: number;
  softCostUsd: number;
  hardCostUsd: number;
  /** Optional pricing overrides (USD / 1M tokens). */
  pricing?: Partial<BudgetPricing>;
}

export interface BudgetPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  cachedInputPerMillion: number;
}

export interface TaskBudgetUsageDelta {
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
  /** Override estimated cost for this delta; otherwise computed from pricing. */
  estimatedCostUsd?: number;
}

export interface TaskBudgetTotals {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  /** input + output (cached counted inside input). */
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface TaskBudgetDirective {
  action: BudgetAction;
  reason: string;
  totals: TaskBudgetTotals;
  crossedSoft: boolean;
  crossedHard: boolean;
  /** Suggested model tier when action is compact_and_downgrade. */
  suggestedModelTier?: "fast";
  /** True when a hard-limit pause should persist a checkpoint first. */
  shouldSaveCheckpoint: boolean;
}

// ---------------------------------------------------------------------------
// Defaults & volatile patterns
// ---------------------------------------------------------------------------

export const DEFAULT_BUDGET_PRICING: Readonly<BudgetPricing> = {
  inputPerMillion: 3,
  outputPerMillion: 15,
  cachedInputPerMillion: 0.3,
};

/** Patterns that must never appear in a cacheable static prefix. */
const VOLATILE_PATTERNS: readonly { name: string; pattern: RegExp }[] = [
  {
    name: "iso_timestamp",
    pattern: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/u,
  },
  {
    name: "uuid",
    pattern:
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/iu,
  },
  {
    name: "run_id",
    pattern: /\brun_[A-Za-z0-9_-]+\b/u,
  },
];

const PREFIX_SEPARATOR = "\n\n__CACHE_PREFIX_BOUNDARY__\n\n";
const TOOLS_MARKER = "\n\n__TOOLS__\n";
const RULES_MARKER = "\n\n__REPO_RULES__\n";

// ---------------------------------------------------------------------------
// Canonicalization / hashing
// ---------------------------------------------------------------------------

/**
 * Deterministic JSON: object keys sorted recursively; arrays keep order.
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

/**
 * Normalize tool schemas: name-sorted, keys sorted recursively.
 * Accepts either OpenAI-style `{type,function:{name,...}}` or flat `{name,...}`.
 */
export function canonicalizeToolSchemas(
  tools: readonly ToolSchemaLike[],
): unknown[] {
  const normalized = tools.map((tool) => {
    const fn = tool.function;
    const name = fn?.name ?? tool.name ?? "";
    const description = fn?.description ?? tool.description;
    const parameters = canonicalizeJsonValue(
      fn?.parameters ?? tool.parameters ?? {},
    );
    return {
      type: "function" as const,
      function: {
        name,
        ...(description !== undefined ? { description } : {}),
        parameters,
      },
    };
  });
  return normalized.sort((a, b) =>
    a.function.name.localeCompare(b.function.name),
  );
}

export function hashPrefixText(prefixText: string): string {
  return createHash("sha256").update(prefixText, "utf8").digest("hex");
}

/**
 * Scan text for volatile markers that would thrash prompt caches.
 * Returns human-readable findings (empty when clean).
 */
export function findVolatilePrefixMarkers(text: string): string[] {
  const findings: string[] = [];
  for (const { name, pattern } of VOLATILE_PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      findings.push(`volatile:${name}:${match[0]}`);
    }
  }
  return findings;
}

function buildPrefixText(input: {
  staticSystemPrompt: string;
  canonicalToolSchemas: string;
  repoRulesBlock: string;
}): string {
  return (
    input.staticSystemPrompt +
    TOOLS_MARKER +
    input.canonicalToolSchemas +
    RULES_MARKER +
    input.repoRulesBlock
  );
}

function formatDynamicTurnContent(ctx: DynamicTurnContext): string {
  const sections: string[] = ["<dynamic_turn_context>"];
  if (ctx.currentTimestamp) {
    sections.push(`timestamp: ${ctx.currentTimestamp}`);
  }
  if (ctx.recalledMemories) {
    sections.push(`## Recalled memories\n${ctx.recalledMemories}`);
  }
  if (ctx.diagnostics) {
    sections.push(`## Diagnostics\n${ctx.diagnostics}`);
  }
  if (ctx.latestErrors) {
    sections.push(`## Latest errors\n${ctx.latestErrors}`);
  }
  if (ctx.extra) {
    sections.push(ctx.extra);
  }
  // Include any additional unknown keys so callers can attach free-form fields
  // without folding them into the static prefix.
  const known = new Set([
    "recalledMemories",
    "diagnostics",
    "latestErrors",
    "currentTimestamp",
    "extra",
  ]);
  for (const [key, value] of Object.entries(ctx)) {
    if (known.has(key) || value === undefined || value === null) continue;
    if (typeof value === "string" && value.length > 0) {
      sections.push(`## ${key}\n${value}`);
    } else if (typeof value !== "string") {
      sections.push(`## ${key}\n${stableStringify(value)}`);
    }
  }
  sections.push("</dynamic_turn_context>");
  return sections.join("\n\n");
}

/**
 * Build cache-stable messages: immutable prefix + conversation history +
 * trailing dynamic turn context. The prefix hash is 100% invariant as long as
 * staticSystemPrompt / toolSchemas / repoRulesBlock do not change.
 */
export function buildCacheStableMessages(
  input: BuildCacheStableMessagesInput,
): CacheStableMessagesResult {
  const canonical = canonicalizeToolSchemas(input.toolSchemas);
  const canonicalToolSchemas = stableStringify(canonical);
  const prefixText = buildPrefixText({
    staticSystemPrompt: input.staticSystemPrompt,
    canonicalToolSchemas,
    repoRulesBlock: input.repoRulesBlock,
  });
  const prefixHash = hashPrefixText(prefixText);

  const systemContent = `${prefixText}${PREFIX_SEPARATOR}`;
  const dynamicContent = formatDynamicTurnContent(input.dynamicTurnContext);

  const messages: CacheStableMessage[] = [
    { role: "system", content: systemContent },
    ...input.conversationHistory.map((m) => ({ ...m })),
    { role: "user", content: dynamicContent },
  ];

  return {
    messages,
    prefixText,
    prefixHash,
    canonicalToolSchemas,
    dynamicMessageIndex: messages.length - 1,
  };
}

// ---------------------------------------------------------------------------
// PromptCacheMonitor
// ---------------------------------------------------------------------------

/**
 * Tracks prefixHash across turns, detects accidental prefix drift, estimates
 * cache hit rate, and flags volatile patterns injected into the static prefix.
 */
export class PromptCacheMonitor {
  private previousHash: string | undefined;
  private prefixDriftCount = 0;
  private volatileInjectionCount = 0;
  private comparableTransitions = 0;
  private stableTransitions = 0;
  private readonly turns: PromptCacheMonitorSnapshot[] = [];
  private readonly hashes = new Set<string>();

  /**
   * Record one turn's prefix. Pass the static prefix text (not the dynamic
   * trailing message) so volatile scans stay meaningful.
   */
  recordTurn(input: {
    turn: number;
    prefixHash: string;
    prefixText?: string;
  }): PromptCacheMonitorSnapshot {
    const volatileFindings = input.prefixText
      ? findVolatilePrefixMarkers(input.prefixText)
      : [];
    if (volatileFindings.length > 0) {
      this.volatileInjectionCount += 1;
    }

    const isBaseline = this.previousHash === undefined;
    const prefixStable = isBaseline || this.previousHash === input.prefixHash;
    if (!isBaseline) {
      this.comparableTransitions += 1;
      if (prefixStable) {
        this.stableTransitions += 1;
      } else {
        this.prefixDriftCount += 1;
      }
    }
    this.previousHash = input.prefixHash;
    this.hashes.add(input.prefixHash);

    const snapshot: PromptCacheMonitorSnapshot = {
      prefixHash: input.prefixHash,
      prefixStable,
      turn: input.turn,
      volatileFindings,
    };
    this.turns.push(snapshot);
    return snapshot;
  }

  getTurns(): readonly PromptCacheMonitorSnapshot[] {
    return this.turns;
  }

  /**
   * estimatedCacheHitRate = stableTransitions / comparableTransitions.
   * Baseline turn is excluded (nothing to compare against).
   */
  summary(): PromptCacheMonitorSummary {
    const estimatedCacheHitRate =
      this.comparableTransitions === 0
        ? 1
        : this.stableTransitions / this.comparableTransitions;
    return {
      turns: this.turns.length,
      prefixDriftCount: this.prefixDriftCount,
      estimatedCacheHitRate,
      uniquePrefixHashes: this.hashes.size,
      lastPrefixHash: this.previousHash ?? null,
      volatileInjectionCount: this.volatileInjectionCount,
    };
  }
}

// ---------------------------------------------------------------------------
// TaskBudgetController
// ---------------------------------------------------------------------------

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function estimateBudgetCostUsd(input: {
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
  pricing?: Partial<BudgetPricing>;
}): number {
  const pricing: BudgetPricing = {
    ...DEFAULT_BUDGET_PRICING,
    ...input.pricing,
  };
  const cached = Math.max(0, input.cachedInputTokens ?? 0);
  const billedInput = Math.max(0, input.inputTokens - cached);
  const inputCost = (billedInput / 1_000_000) * pricing.inputPerMillion;
  const cacheCost = (cached / 1_000_000) * pricing.cachedInputPerMillion;
  const outputCost =
    (Math.max(0, input.outputTokens) / 1_000_000) * pricing.outputPerMillion;
  return roundUsd(inputCost + cacheCost + outputCost);
}

/**
 * Soft/hard token & cost budget circuit. Deterministic action on every turn:
 *   - continue              (under soft)
 *   - compact_and_downgrade (crossed soft, under hard)
 *   - pause_for_approval    (crossed hard — save checkpoint, pause)
 */
export class TaskBudgetController {
  private readonly limits: TaskBudgetLimits;
  private readonly pricing: BudgetPricing;
  private inputTokens = 0;
  private cachedInputTokens = 0;
  private outputTokens = 0;
  private estimatedCostUsd = 0;
  private softTriggered = false;
  private hardTriggered = false;

  constructor(limits: TaskBudgetLimits) {
    this.limits = { ...limits };
    this.pricing = {
      ...DEFAULT_BUDGET_PRICING,
      ...limits.pricing,
    };
  }

  getLimits(): Readonly<TaskBudgetLimits> {
    return this.limits;
  }

  totals(): TaskBudgetTotals {
    return {
      inputTokens: this.inputTokens,
      cachedInputTokens: this.cachedInputTokens,
      outputTokens: this.outputTokens,
      totalTokens: this.inputTokens + this.outputTokens,
      estimatedCostUsd: this.estimatedCostUsd,
    };
  }

  /** Record usage after a model turn; returns the latest action directive. */
  record(delta: TaskBudgetUsageDelta): TaskBudgetDirective {
    const cost =
      delta.estimatedCostUsd ??
      estimateBudgetCostUsd({
        inputTokens: delta.inputTokens,
        cachedInputTokens: delta.cachedInputTokens,
        outputTokens: delta.outputTokens,
        pricing: this.pricing,
      });

    this.inputTokens += Math.max(0, delta.inputTokens);
    this.cachedInputTokens += Math.max(0, delta.cachedInputTokens ?? 0);
    this.outputTokens += Math.max(0, delta.outputTokens);
    this.estimatedCostUsd = roundUsd(this.estimatedCostUsd + cost);

    return this.evaluate();
  }

  /** Evaluate current totals without recording. */
  evaluate(): TaskBudgetDirective {
    const totals = this.totals();
    const crossedHard =
      totals.totalTokens >= this.limits.hardTokenLimit ||
      totals.estimatedCostUsd >= this.limits.hardCostUsd;
    const crossedSoft =
      totals.totalTokens >= this.limits.softTokenLimit ||
      totals.estimatedCostUsd >= this.limits.softCostUsd;

    if (crossedHard) {
      this.hardTriggered = true;
      const byTokens = totals.totalTokens >= this.limits.hardTokenLimit;
      return {
        action: "pause_for_approval",
        reason: byTokens
          ? `Hard token limit reached (${totals.totalTokens}/${this.limits.hardTokenLimit})`
          : `Hard cost limit reached ($${totals.estimatedCostUsd}/$${this.limits.hardCostUsd})`,
        totals,
        crossedSoft: true,
        crossedHard: true,
        shouldSaveCheckpoint: true,
      };
    }

    if (crossedSoft) {
      this.softTriggered = true;
      const byTokens = totals.totalTokens >= this.limits.softTokenLimit;
      return {
        action: "compact_and_downgrade",
        reason: byTokens
          ? `Soft token limit reached (${totals.totalTokens}/${this.limits.softTokenLimit})`
          : `Soft cost limit reached ($${totals.estimatedCostUsd}/$${this.limits.softCostUsd})`,
        totals,
        crossedSoft: true,
        crossedHard: false,
        suggestedModelTier: "fast",
        shouldSaveCheckpoint: false,
      };
    }

    return {
      action: "continue",
      reason: "within_soft_budget",
      totals,
      crossedSoft: false,
      crossedHard: false,
      shouldSaveCheckpoint: false,
    };
  }

  hasTriggeredSoft(): boolean {
    return this.softTriggered;
  }

  hasTriggeredHard(): boolean {
    return this.hardTriggered;
  }
}

export function createTaskBudgetController(
  limits: TaskBudgetLimits,
): TaskBudgetController {
  return new TaskBudgetController(limits);
}

export function createPromptCacheMonitor(): PromptCacheMonitor {
  return new PromptCacheMonitor();
}
