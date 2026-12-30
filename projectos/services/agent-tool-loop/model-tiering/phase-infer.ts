/**
 * Infer the coding-agent model phase from turn context.
 *
 * Dynamic plan / step state stays in trailing messages; this helper only
 * chooses which model tier should answer the next turn.
 */

import type { ModelPhase } from "./types.js";

const PLANNING_TOOL_NAMES = new Set([
  "create_plan",
  "update_plan_step",
  "replan",
  "get_plan_status",
  // V5-3: task decomposition / parallel worktree coordination.
  "delegate_subtask",
]);

const VERIFIER_TOOL_NAMES = new Set([
  "run_diagnostics",
  "lsp_diagnostics",
  // V5-2: TypeScript LanguageService navigation feeds verifier follow-up.
  "lsp_definition",
  "lsp_references",
  "lsp_type_info",
  "run_shell",
  // V5-4: targeted test selection before full verification.
  "select_impacted_tests",
]);

export interface PhaseInferContext {
  turn: number;
  /** Explicit override wins over inference. */
  phaseOverride?: ModelPhase;
  /** True while the loop is about to invoke LLM compaction summarization. */
  isCompacting?: boolean;
  /** Planning hooks enabled for this run. */
  planningEnabled?: boolean;
  /** Whether a task plan already exists. */
  hasPlan?: boolean;
  /** Tool names requested on the previous model turn. */
  previousToolNames?: readonly string[];
  /** Soft-budget asked us to prefer summarizer / cheaper path. */
  preferSummarizer?: boolean;
}

export function inferModelPhase(ctx: PhaseInferContext): ModelPhase {
  if (ctx.phaseOverride) return ctx.phaseOverride;
  if (ctx.isCompacting || ctx.preferSummarizer) return "summarizer";

  const previous = ctx.previousToolNames ?? [];
  const previousHadPlanning = previous.some((name) =>
    PLANNING_TOOL_NAMES.has(name),
  );
  const previousHadVerifier = previous.some((name) =>
    VERIFIER_TOOL_NAMES.has(name),
  );

  // After diagnostics / shell checks, prefer the verifier tier for the
  // follow-up judgment turn.
  if (previousHadVerifier && !previousHadPlanning) {
    return "verifier";
  }

  // First turn (or early planning) uses the planner when planning is on and
  // no plan exists yet — or when the last turn touched planning tools.
  if (ctx.planningEnabled) {
    if (previousHadPlanning) return "planner";
    if (ctx.turn <= 1 && !ctx.hasPlan) return "planner";
  }

  return "coder";
}

export function isPlanningToolName(name: string): boolean {
  return PLANNING_TOOL_NAMES.has(name);
}

export function isVerifierToolName(name: string): boolean {
  return VERIFIER_TOOL_NAMES.has(name);
}
