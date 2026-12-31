/**
 * X3-A — Immutable Golden Checkpoint helpers for AgentToolLoop.
 *
 * Complements the harness V30 CompletionAndCheckpointGuard without modifying
 * harness sources. When a canonical repo test exits 0, the live loop locks the
 * current git/file tree as an immutable Golden Checkpoint so automatic
 * dead-end rollback can only restore *to* that tree (never behind it).
 */

import {
  DeadEndRollbackCheckpoint,
  isCanonicalRepoTestCommand,
} from "./watchdog/dead-end-rollback.js";
import { looksLikeVerificationCommand } from "./watchdog/dead-end-circuit-breaker.js";

export { isCanonicalRepoTestCommand };

/**
 * Lock (or refresh+lock) the Golden Checkpoint after a clean canonical test.
 * Returns the locked tree id, or null when rollback is disabled / capture fails.
 */
export function lockImmutableGoldenCheckpoint(
  rollback: DeadEndRollbackCheckpoint | null | undefined,
  workspaceRoot: string,
): string | null {
  if (!rollback || !rollback.isEnabled()) return null;
  return rollback.lockGoldenCheckpoint(workspaceRoot);
}

/**
 * True when this bash/verification observation may lock or refresh the Golden
 * Checkpoint (official test runners only — never ad-hoc probes).
 */
export function shouldLockGoldenFromCommand(command: string): boolean {
  return (
    isCanonicalRepoTestCommand(command) || looksLikeVerificationCommand(command)
  );
}

/**
 * Classify a shell command for rollback accounting.
 * - `canonical`: official test runner → may lock golden / count fail cycles
 * - `adhoc`: probes / one-liners → must never trigger rollback accounting
 */
export function classifyTestCommand(
  command: string,
): "canonical" | "adhoc" {
  return isCanonicalRepoTestCommand(command) ||
    looksLikeVerificationCommand(command)
    ? "canonical"
    : "adhoc";
}
