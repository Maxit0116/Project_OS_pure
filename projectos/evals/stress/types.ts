/**
 * AG-13 stress / endurance scenario types.
 *
 * Stress scenarios exercise V3 durability modules (checkpoint, watchdog,
 * sandbox) with deterministic fault injection. They are not fixture overlays —
 * they mutate real temp workspaces and assert module contracts.
 */

import type { EvalCategory, FailureTaxonomy } from "../types.js";

export type StressScenarioCategory =
  | "endurance"
  | "fault_injection"
  | "adversarial"
  | "worktree_stress";

export interface StressScenarioMetrics {
  /** Simulated or real tool / journal steps executed. */
  steps?: number;
  /** Compaction generations applied. */
  compactionGenerations?: number;
  /** Peak context-window ratio observed (0–1). */
  peakWindowRatio?: number;
  /** Duplicate mutating side effects avoided on resume. */
  duplicatesAvoided?: number;
  /** Stuck-loop interventions observed (reflect / halt). */
  interventions?: number;
  /** Hung process lingering PIDs after cleanup (must be 0). */
  lingeringPids?: number;
  /** Parallel worktrees exercised. */
  worktreeCount?: number;
  /** Cross-worktree contamination events (must be 0). */
  contaminationEvents?: number;
  /** Snapshot rollback restored file count. */
  rollbackRestoredFiles?: number;
  [key: string]: number | string | boolean | undefined;
}

export interface StressScenarioResult {
  scenarioId: string;
  name: string;
  category: StressScenarioCategory;
  passed: boolean;
  durationMs: number;
  reasons: readonly string[];
  failureTaxonomy: FailureTaxonomy | null;
  metrics: StressScenarioMetrics;
  notes?: string;
}

export interface StressScenario {
  id: string;
  name: string;
  category: StressScenarioCategory;
  /** Soft wall-clock budget for the scenario (harness may abort after). */
  timeoutMs?: number;
  run(signal?: AbortSignal): Promise<StressScenarioResult>;
}

/** Map stress categories onto EvalCategory for shared reporting. */
export function stressCategoryToEval(
  category: StressScenarioCategory,
): EvalCategory {
  return category;
}
