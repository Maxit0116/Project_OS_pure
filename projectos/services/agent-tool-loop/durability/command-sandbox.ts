/**
 * V7-1 + X13-B durability CommandSandbox.
 *
 * Re-exports the canonical AG-11 sandbox types, and wraps evaluation so the
 * live durability path also applies DestructiveCommandGuard by default.
 * Confirm-tier patterns refuse with a clear block reason (no interactive hang)
 * unless run approvals are already resolved; hard `block` always refuses.
 */

import {
  CommandSandbox as BaseCommandSandbox,
  createCommandSandbox as createBaseCommandSandbox,
  type CommandSandboxOptions,
  type CommandSandboxStrictness,
  type CommandSandboxVerdict,
} from "../sandbox/command-sandbox.js";
import {
  enforceLiveDestructiveCommand,
  isLiveDestructiveCommandGuardEnabled,
} from "../../harness/security/live-path.js";

export type {
  CommandSandboxOptions,
  CommandSandboxStrictness,
  CommandSandboxVerdict,
};

export class CommandSandbox extends BaseCommandSandbox {
  private readonly liveWorkspaceRoot: string;
  private readonly liveApproved: boolean;
  private readonly liveRunApprovalsResolved: boolean;
  private readonly liveStrictness: CommandSandboxStrictness;

  constructor(options: CommandSandboxOptions) {
    super(options);
    this.liveWorkspaceRoot = options.workspaceRoot;
    this.liveApproved = Boolean(options.approved);
    this.liveRunApprovalsResolved = Boolean(options.runApprovalsResolved);
    this.liveStrictness = options.strictness ?? "soft";
  }

  override evaluate(input: {
    command: string;
    args?: readonly string[];
    cwd?: string;
  }): CommandSandboxVerdict {
    // X13-B: destructive patterns first (default-on; opt-out via env=0).
    if (isLiveDestructiveCommandGuardEnabled()) {
      const destructive = enforceLiveDestructiveCommand({
        command: input.command,
        ...(input.args !== undefined ? { args: input.args } : {}),
        workspaceRoot: this.liveWorkspaceRoot,
        ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
        approvalsResolved:
          this.liveApproved || this.liveRunApprovalsResolved,
      });
      if (destructive.blocked) {
        // observe mode still hard-blocks catastrophic `block` decisions so
        // durability instrumentation cannot silently allow rm -rf /.
        if (
          this.liveStrictness === "observe" &&
          destructive.verdict.decision === "confirm"
        ) {
          // Fall through to base classify for confirm-tier under observe.
        } else {
          return {
            decision: {
              tier: "destructive-or-external",
              decision:
                destructive.verdict.decision === "block" ? "deny" : "ask",
              reasons: [
                `destructive_guard:${destructive.verdict.category}`,
                destructive.verdict.reason,
              ],
              binary: input.command.trim().split(/[\\/]/u).pop()?.toLowerCase() ?? "",
            },
            blocked: true,
            blockReason:
              destructive.message ??
              `destructive_guard:${destructive.verdict.reason}`,
          };
        }
      }
    }

    return super.evaluate(input);
  }
}

export function createCommandSandbox(
  options: CommandSandboxOptions,
): CommandSandbox {
  return new CommandSandbox(options);
}

/** Escape hatch: construct the pre-X13-B AG-11-only sandbox (tests). */
export function createBaseOnlyCommandSandbox(
  options: CommandSandboxOptions,
): BaseCommandSandbox {
  return createBaseCommandSandbox(options);
}
