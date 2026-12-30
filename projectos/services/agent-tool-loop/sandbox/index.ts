/**
 * AG-09 + AG-11: Isolation, rollback & command permission sandbox.
 *
 * Standalone under `projectos/services/agent-tool-loop/sandbox/`.
 */

export {
  captureGitSnapshot,
  rollbackToSnapshot,
  diffSinceSnapshot,
  getGitSnapshot,
  listGitSnapshots,
  discardGitSnapshot,
  GitSnapshotError,
} from "./git-snapshot.js";
export type {
  GitSnapshot,
  SnapshotDiff,
  RollbackResult,
} from "./git-snapshot.js";

export {
  createIsolatedWorktree,
  listIsolatedWorktrees,
  getIsolatedWorktree,
  pathOwnedBySandbox,
  assertPathOwned,
  commitOwnedChanges,
  detectWorktreeConflicts,
  mergeWorktreeBack,
  cleanupWorktree,
  pruneWorktrees,
  loadWorktreeManifest,
  WorktreeManagerError,
} from "./worktree-manager.js";
export type {
  WorktreeSandbox,
  WorktreeSandboxStatus,
  WorktreeManifest,
  CreateWorktreeOptions,
  MergeWorktreeResult,
} from "./worktree-manager.js";

export {
  classifyCommand,
  isCommandAllowed,
} from "./command-policy.js";
export type {
  CommandRiskTier,
  CommandPolicyVerdict,
  CommandPolicyInput,
  CommandPolicyDecision,
} from "./command-policy.js";

export {
  OsSandboxWrapper,
  createOsSandboxWrapper,
  resolveOsSandboxCapability,
  getOsSandboxCapability,
  resetOsSandboxCapabilityCache,
  evaluateSoftPolicy,
  buildBwrapArgv,
  generateSeatbeltProfile,
  wrapSpawnForSeatbelt,
  wrapSpawnForOsSandbox,
} from "./os-sandbox-wrapper.js";
export type {
  OsSandboxMode,
  OsSandboxCapability,
  OsSandboxWrapperOptions,
  OsSandboxWrapInput,
  OsSandboxWrapResult,
} from "./os-sandbox-wrapper.js";
