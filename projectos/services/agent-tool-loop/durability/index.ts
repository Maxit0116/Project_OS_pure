/**
 * V4-1 live durability & safety wiring for AgentToolLoop.
 *
 * Facades + hook helpers over AG-07 checkpoint, AG-08 watchdog, and
 * AG-09/11 sandbox modules. Opt-in via AgentToolLoopOptions.
 */

export {
  resolveDurabilityHooks,
  createDurabilityRuntime,
  tryHydrateFromCheckpoint,
  sideEffectIdForToolCall,
  isMutatingToolName,
  filterToolCallsForResume,
  appendCheckpointStep,
} from "./hooks.js";
export type {
  DurabilityRuntime,
  ResumeHydration,
} from "./hooks.js";

export {
  CommandSandbox,
  createCommandSandbox,
} from "./command-sandbox.js";
export type {
  CommandSandboxOptions,
  CommandSandboxVerdict,
} from "./command-sandbox.js";

export {
  GitSnapshotGuard,
  createGitSnapshotGuard,
} from "./git-snapshot-guard.js";
export type { GitSnapshotGuardOptions } from "./git-snapshot-guard.js";

export {
  StuckLoopDetector,
  createStuckLoopDetector,
} from "./stuck-loop-detector.js";

export { runShellWithDurability } from "./shell-runner.js";
export type {
  DurabilityShellRunInput,
  DurabilityShellRunResult,
} from "./shell-runner.js";

export type {
  CommandSandboxStrictness,
  AgentToolLoopCheckpointOptions,
  AgentToolLoopStuckLoopOptions,
  AgentToolLoopSubprocessWatchdogOptions,
  AgentToolLoopCommandSandboxOptions,
  AgentToolLoopGitSnapshotOptions,
  ResolvedDurabilityHooks,
  AgentToolLoopDurabilityMeta,
} from "./types.js";
