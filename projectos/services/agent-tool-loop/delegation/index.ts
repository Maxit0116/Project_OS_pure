/**
 * V5-3: Sub-agent task delegation & parallel worktree coordinator.
 */

export {
  remainingParentBudget,
  partitionChildBudget,
  budgetsForBatch,
} from "./budget.js";

export {
  collectChildPatch,
  detectFileOverlapConflicts,
  PatchCollectorError,
} from "./patch-collector.js";
export type { CollectedChildPatch } from "./patch-collector.js";

export {
  SubagentWorktreeCoordinator,
  resolveDelegationConfig,
} from "./coordinator.js";
export type {
  SubagentCoordinatorParentContext,
  SubagentWorktreeCoordinatorOptions,
} from "./coordinator.js";

export {
  createDelegationTools,
  DELEGATION_TOOL_NAMES,
} from "./delegate-tool.js";
export type { DelegationToolName } from "./delegate-tool.js";

export {
  DEFAULT_DELEGATION_MAX_PARALLEL,
  DEFAULT_DELEGATION_MAX_DEPTH,
} from "./types.js";
export type {
  SubagentMode,
  SubagentTaskStatus,
  SubagentTaskSpec,
  SubagentUsage,
  SubagentTaskResult,
  ChildBudgetShare,
  AgentToolLoopDelegationOptions,
  ResolvedDelegationConfig,
  DelegationBatchResult,
} from "./types.js";
