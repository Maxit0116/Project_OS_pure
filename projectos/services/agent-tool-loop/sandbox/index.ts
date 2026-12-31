/**
 * AG-09 + AG-11: Isolation, rollback & command permission sandbox.
 *
 * Standalone under `projectos/services/agent-tool-loop/sandbox/`.
 * V7-1: also the canonical home for CommandSandbox + GitSnapshotGuard
 * (durability/ re-exports these — do not fork implementations).
 * V7-3: OS-native Seatbelt / bwrap wrapper + soft-policy fallback.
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

/** Canonical live command sandbox + git snapshot guard (V7-1). */
export {
  CommandSandbox,
  createCommandSandbox,
} from "./command-sandbox.js";
export type {
  CommandSandboxStrictness,
  CommandSandboxOptions,
  CommandSandboxVerdict,
} from "./command-sandbox.js";

export {
  GitSnapshotGuard,
  createGitSnapshotGuard,
} from "./git-snapshot-guard.js";
export type { GitSnapshotGuardOptions } from "./git-snapshot-guard.js";

/** OS-native lightweight sandbox (V7-3). */
export {
  OsSandboxWrapper,
  createOsSandboxWrapper,
  resolveOsSandboxCapability,
  getOsSandboxCapability,
  resetOsSandboxCapabilityCache,
  evaluateSoftPolicy,
  buildBwrapArgv,
  computeBwrapSiblingHideOverlays,
  classifyBwrapHideOverlay,
  bwrapHideOverlayPaths,
  generateSeatbeltProfile,
  wrapSpawnForSeatbelt,
  wrapSpawnForOsSandbox,
  resolveHostProjectOsBinDir,
  discoverToolchainBinDirs,
  expandToolchainReadOnlyRoots,
  buildSandboxToolchainEnv,
  resolveProjectOsPackageRoot,
} from "./os-sandbox-wrapper.js";
export type {
  OsSandboxMode,
  OsSandboxCapability,
  OsSandboxWrapperOptions,
  OsSandboxWrapInput,
  OsSandboxWrapResult,
  BwrapHideOverlay,
  BwrapHideOverlayKind,
} from "./os-sandbox-wrapper.js";
