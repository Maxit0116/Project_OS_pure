/**
 * Milestone X2-A — Adoption helpers that wire X1 harness modules into the
 * live AgentToolLoop without overlapping X2-B/C/D file scope.
 *
 * Keeps opt-in resolvers, Turn-1 repo bootstrap injection, prompt-cache /
 * budget monitors, and shared adoption telemetry counters in one place so
 * loop-engine / edit_file / bash stay thin.
 */

import {
  capMarkdownToTokens,
  DEFAULT_MULTI_RULES_MAX_TOKENS,
  loadMultiRulesCompatibilityMarkdown,
  type LoadMultiRulesCompatibilityOptions,
} from "../harness/instructions.js";
import {
  discoverRepoBootstrap,
  formatRepoBootstrapBlock,
  type RepoBootstrapResult,
} from "../harness/repo-context-bootstrap.js";

export { DEFAULT_MULTI_RULES_MAX_TOKENS };

/**
 * X3-A: Turn-1 repoBootstrap stays ultra-lean so the static prefix remains
 * tiny and cache-hot. Emits only canonical test/build/typecheck commands +
 * AGENTS.md / CLAUDE.md rules (skips noisy cursor-rules / CI boilerplate).
 */
export const DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS = 180;
import {
  createPromptCacheMonitor,
  createTaskBudgetController,
  hashPrefixText,
  type PromptCacheMonitor,
  type TaskBudgetController,
  type TaskBudgetLimits,
} from "../harness/prompt-cache-and-budget.js";
import {
  createLiveSteeringQueue,
  createTurnCheckpointManager,
  type LiveSteeringQueue,
  type TurnCheckpointManager,
} from "../harness/turn-checkpoint-steering.js";
import type { PatchMatchMode, PatchMatchTier } from "./patch-editor.js";
import type { SurgicalEditTier } from "../harness/surgical-edit.js";

// ---------------------------------------------------------------------------
// Telemetry counters (mutable; shared via AgentToolExecutionContext)
// ---------------------------------------------------------------------------

export interface X2AdoptionCounters {
  surgicalFuzzyEdits: number;
  surgicalAnchorEdits: number;
  surgicalExactEdits: number;
  syntaxCheckRejections: number;
  outputCompressions: number;
  cachePrefixStable: boolean;
  steeringInjections: number;
  turnCheckpoints: number;
  repoBootstrapInjected: boolean;
  repoBootstrapTokens: number;
  budgetCompactSignals: number;
  budgetPauseSignals: number;
}

export function createX2AdoptionCounters(): X2AdoptionCounters {
  return {
    surgicalFuzzyEdits: 0,
    surgicalAnchorEdits: 0,
    surgicalExactEdits: 0,
    syntaxCheckRejections: 0,
    outputCompressions: 0,
    cachePrefixStable: true,
    steeringInjections: 0,
    turnCheckpoints: 0,
    repoBootstrapInjected: false,
    repoBootstrapTokens: 0,
    budgetCompactSignals: 0,
    budgetPauseSignals: 0,
  };
}

export type X2AdoptionMetrics = Readonly<X2AdoptionCounters>;

export function recordSurgicalTier(
  counters: X2AdoptionCounters | undefined,
  tiers: readonly SurgicalEditTier[],
): void {
  if (!counters) return;
  for (const tier of tiers) {
    if (tier === "exact") counters.surgicalExactEdits += 1;
    else if (tier === "fuzzy") counters.surgicalFuzzyEdits += 1;
    else if (tier === "anchor") counters.surgicalAnchorEdits += 1;
  }
}

export function mapSurgicalTierToPatch(
  tier: SurgicalEditTier,
): { matchMode: PatchMatchMode; matchTier: PatchMatchTier } {
  if (tier === "exact") {
    return { matchMode: "exact", matchTier: "exact" };
  }
  // Fuzzy + anchor both surface as fuzzy-indent for existing return shapes.
  return {
    matchMode: "fuzzy-indent",
    matchTier: tier === "fuzzy" ? "indent_normalized" : "line_trimmed",
  };
}

export function matchModeFromSurgicalTiers(
  tiers: readonly SurgicalEditTier[],
): PatchMatchMode {
  return tiers.some((tier) => tier !== "exact") ? "fuzzy-indent" : "exact";
}

// ---------------------------------------------------------------------------
// Repo bootstrap (Turn-1, cache-stable)
// ---------------------------------------------------------------------------

export interface RepoBootstrapHookConfig {
  enabled: boolean;
  maxTokens: number;
}

/**
 * Default-on for builtin coding runs (same convention as repo-map). Explicit
 * `false` disables. Object form allows a custom token cap (default ≤180).
 */
export function resolveRepoBootstrapHook(
  raw:
    | boolean
    | { enabled?: boolean; maxTokens?: number }
    | undefined,
  includeBuiltins: boolean,
): RepoBootstrapHookConfig {
  const defaultOn = includeBuiltins;
  if (raw === false) return { enabled: false, maxTokens: DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS };
  if (raw === undefined) {
    return {
      enabled: defaultOn,
      maxTokens: DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS,
    };
  }
  if (raw === true) {
    return { enabled: true, maxTokens: DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS };
  }
  return {
    enabled: raw.enabled !== false,
    maxTokens:
      typeof raw.maxTokens === "number" && raw.maxTokens > 0
        ? Math.floor(raw.maxTokens)
        : DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS,
  };
}

/**
 * X3-A: strip noisy bootstrap sections so Turn-1 only keeps instruction files
 * (AGENTS.md / CLAUDE.md) plus package/makefile/py/go/cargo test+build hints.
 */
export function leanRepoBootstrapResult(
  result: RepoBootstrapResult,
): RepoBootstrapResult {
  return {
    ...result,
    // Keep AGENTS.md / CLAUDE.md only — drop .cursor/rules noise.
    instructions: result.instructions.filter(
      (file) =>
        file.path === "AGENTS.md" ||
        file.path === "CLAUDE.md" ||
        /(^|\/)(AGENTS|CLAUDE)\.md$/i.test(file.path),
    ),
    cursorRules: [],
    // Cap CI noise — prefer package scripts / makefile targets instead.
    ciCommands: [],
  };
}

export interface RepoBootstrapInjection {
  block: string;
  result: RepoBootstrapResult;
  estimatedTokens: number;
}

export interface RepoBootstrapInjectionOptions {
  globalDir?: string;
  homeDir?: string;
  /** Selected file, so subdirectory PROJECTOS/AGENTS/CLAUDE/.cursorrules load. */
  selectedFilePath?: string;
  /**
   * Compatibility-block token cap (chars/4). Default
   * {@link DEFAULT_MULTI_RULES_MAX_TOKENS}. `0` disables the addendum.
   * This budget is separate from the X3-A lean cap so cursor-rules / CI
   * noise stays out of the 180-token command block.
   */
  multiRulesMaxTokens?: number;
  readFile?: LoadMultiRulesCompatibilityOptions["readFile"];
  exists?: LoadMultiRulesCompatibilityOptions["exists"];
}

/**
 * Layered compatibility files that the lean Turn-1 block does not already
 * preview. AGENTS.md / CLAUDE.md paths kept by {@link leanRepoBootstrapResult}
 * are suppressed; `.cursor/rules` is never part of this filename set.
 * No timestamps — the frozen prefix stays byte-stable across turns.
 */
export function buildMultiRulesBootstrapAddendum(
  workspaceRoot: string,
  lean: RepoBootstrapResult,
  options: RepoBootstrapInjectionOptions = {},
): string {
  const maxTokens = options.multiRulesMaxTokens ?? DEFAULT_MULTI_RULES_MAX_TOKENS;
  if (maxTokens <= 0) return "";
  const previews = lean.instructions
    .map((file) => file.preview)
    .filter((preview) => preview.trim().length > 0)
    .join("\n\n");
  let markdown = "";
  try {
    markdown = loadMultiRulesCompatibilityMarkdown({
      workspaceRoot,
      suppressRelativePaths: lean.instructions.map((file) => file.path),
      ...(previews ? { alreadyInjectedMarkdown: previews } : {}),
      ...(options.globalDir ? { globalDir: options.globalDir } : {}),
      ...(options.homeDir ? { homeDir: options.homeDir } : {}),
      ...(options.selectedFilePath
        ? { selectedFilePath: options.selectedFilePath }
        : {}),
      ...(options.readFile ? { readFile: options.readFile } : {}),
      ...(options.exists ? { exists: options.exists } : {}),
    });
  } catch {
    return "";
  }
  const capped = capMarkdownToTokens(markdown, maxTokens);
  if (!capped) return "";
  // The injector appends one trailing newline. Keep that inside the token cap.
  if (Math.ceil((capped.length + 1) / 4) <= maxTokens) return capped;
  return capMarkdownToTokens(markdown, Math.max(0, maxTokens - 1));
}

/**
 * Discover + format a compact bootstrap block. Safe to call on non-repos
 * (returns a tiny header-only block). Never includes wall-clock timestamps
 * so the frozen system prefix stays byte-stable across turns.
 *
 * X3-A default cap is 180 tokens (canonical commands + AGENTS/CLAUDE only).
 * X13-D appends a separately capped multi-rules addendum (PROJECTOS.md,
 * .cursorrules, global rules, and not-yet-injected subdirectory files).
 * Files the lean block already injects are omitted. `.cursor/rules` and CI
 * workflows stay out.
 */
export function buildRepoBootstrapInjection(
  workspaceRoot: string,
  maxTokens: number = DEFAULT_REPO_BOOTSTRAP_MAX_TOKENS,
  options: RepoBootstrapInjectionOptions = {},
): RepoBootstrapInjection {
  const discovered = discoverRepoBootstrap(workspaceRoot);
  // Keep discoveredAt literal so format stays cache-stable.
  discovered.discoveredAt = "turn-1";
  const result = leanRepoBootstrapResult(discovered);
  const leanBlock = formatRepoBootstrapBlock(result, maxTokens);
  const addendum = buildMultiRulesBootstrapAddendum(
    workspaceRoot,
    result,
    options,
  );
  const block = addendum
    ? `${leanBlock.trimEnd()}\n\n${addendum.trim()}\n`
    : leanBlock;
  const estimatedTokens = Math.max(1, Math.ceil(block.length / 4));
  return { block, result, estimatedTokens };
}

export function appendRepoBootstrapToSystemPrompt(
  systemPrompt: string,
  block: string,
): string {
  const trimmed = block.trim();
  if (!trimmed) return systemPrompt;
  return `${systemPrompt}\n\n${trimmed}`;
}

// ---------------------------------------------------------------------------
// Prompt-cache monitor + task budget (alongside existing V17 / runBudget)
// ---------------------------------------------------------------------------

export interface X2PromptCacheBudgetRuntime {
  monitor: PromptCacheMonitor;
  budget: TaskBudgetController | null;
}

export function resolveX2PromptCacheBudget(input: {
  /** When true, always arm the PromptCacheMonitor (prefix-stability telemetry). */
  promptCacheEnabled: boolean;
  taskBudget?: boolean | TaskBudgetLimits;
}): X2PromptCacheBudgetRuntime | null {
  const wantsBudget =
    input.taskBudget === true ||
    (typeof input.taskBudget === "object" && input.taskBudget !== null);
  if (!input.promptCacheEnabled && !wantsBudget) {
    return null;
  }

  const monitor = createPromptCacheMonitor();
  let budget: TaskBudgetController | null = null;
  if (wantsBudget) {
    const limits: TaskBudgetLimits =
      input.taskBudget === true
        ? {
            softTokenLimit: 80_000,
            hardTokenLimit: 160_000,
            softCostUsd: 2,
            hardCostUsd: 5,
          }
        : (input.taskBudget as TaskBudgetLimits);
    budget = createTaskBudgetController(limits);
  }
  return { monitor, budget };
}

export function recordX2PrefixHash(
  runtime: X2PromptCacheBudgetRuntime | null,
  counters: X2AdoptionCounters | undefined,
  input: { turn: number; prefixText: string },
): { prefixHash: string; prefixStable: boolean } | null {
  if (!runtime) return null;
  const prefixHash = hashPrefixText(input.prefixText);
  const snapshot = runtime.monitor.recordTurn({
    turn: input.turn,
    prefixHash,
    prefixText: input.prefixText,
  });
  if (counters) {
    counters.cachePrefixStable =
      counters.cachePrefixStable && snapshot.prefixStable;
  }
  return {
    prefixHash: snapshot.prefixHash,
    prefixStable: snapshot.prefixStable,
  };
}

// ---------------------------------------------------------------------------
// Turn time-machine + live steering (opt-in)
// ---------------------------------------------------------------------------

export interface X2TimeMachineSteeringRuntime {
  checkpoints: TurnCheckpointManager | null;
  steering: LiveSteeringQueue | null;
}

/**
 * Opt-in hooks for X1-C turn checkpoints + live steering. Off by default so
 * V30 best-checkpoint / completion-gate behavior is unchanged unless armed.
 */
export function resolveX2TimeMachineSteering(input: {
  workspaceRoot: string;
  turnCheckpoints?: boolean;
  liveSteering?: boolean | LiveSteeringQueue;
}): X2TimeMachineSteeringRuntime {
  let checkpoints: TurnCheckpointManager | null = null;
  if (input.turnCheckpoints === true) {
    try {
      checkpoints = createTurnCheckpointManager(input.workspaceRoot);
    } catch {
      // Non-git workspaces (unit test temps) quietly skip the time-machine.
      checkpoints = null;
    }
  }

  let steering: LiveSteeringQueue | null = null;
  if (input.liveSteering === true) {
    steering = createLiveSteeringQueue();
  } else if (input.liveSteering && typeof input.liveSteering === "object") {
    steering = input.liveSteering;
  }

  return { checkpoints, steering };
}

/** Soft threshold: leave short bash outputs untouched. */
export const X2_BASH_COMPRESS_THRESHOLD_CHARS = 3_500;
