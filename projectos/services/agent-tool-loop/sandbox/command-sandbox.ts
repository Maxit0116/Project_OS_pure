/**
 * Canonical CommandSandbox — live mediation over AG-11 `classifyCommand`.
 *
 * V7-1: this module is the single source of truth. `durability/command-sandbox`
 * re-exports from here so callers keep working.
 */

import {
  classifyCommand,
  type CommandPolicyDecision,
  type CommandPolicyInput,
} from "./command-policy.js";

/** How CommandSandbox decisions are enforced. */
export type CommandSandboxStrictness =
  /** Classify + emit events only; never block (safest for existing tests). */
  | "observe"
  /**
   * Block hard `deny`. Treat `ask` as allow when the run already has
   * sandbox/policy approval resolved; otherwise block ask.
   */
  | "soft"
  /** Block both `deny` and unresolved `ask`. */
  | "enforce";

export interface CommandSandboxOptions {
  workspaceRoot: string;
  strictness?: CommandSandboxStrictness;
  /** Explicit approval for ask-tier commands. */
  approved?: boolean;
  /**
   * When true (run already resolved sandbox/policy asks), soft mode treats
   * ask as allow.
   */
  runApprovalsResolved?: boolean;
}

export interface CommandSandboxVerdict {
  decision: CommandPolicyDecision;
  /** True when the caller must not execute the command. */
  blocked: boolean;
  /** Human-readable block reason (when blocked). */
  blockReason?: string;
}

/**
 * Tiered command permission sandbox for AgentToolLoop shell tools.
 */
export class CommandSandbox {
  private readonly workspaceRoot: string;
  private readonly strictness: CommandSandboxStrictness;
  private readonly approved: boolean;
  private readonly runApprovalsResolved: boolean;

  constructor(options: CommandSandboxOptions) {
    this.workspaceRoot = options.workspaceRoot;
    this.strictness = options.strictness ?? "soft";
    this.approved = Boolean(options.approved);
    this.runApprovalsResolved = Boolean(options.runApprovalsResolved);
  }

  evaluate(input: {
    command: string;
    args?: readonly string[];
    cwd?: string;
  }): CommandSandboxVerdict {
    const policyInput: CommandPolicyInput = {
      command: input.command,
      args: input.args ?? [],
      workspaceRoot: this.workspaceRoot,
      approved: this.approved || this.runApprovalsResolved,
      ...(input.cwd ? { cwd: input.cwd } : {}),
    };
    const decision = classifyCommand(policyInput);

    if (this.strictness === "observe") {
      return { decision, blocked: false };
    }

    if (decision.decision === "deny") {
      return {
        decision,
        blocked: true,
        blockReason: `command_sandbox_deny: ${decision.reasons.join("; ")}`,
      };
    }

    if (decision.decision === "ask") {
      const allowAsk =
        this.approved ||
        (this.strictness === "soft" && this.runApprovalsResolved);
      if (allowAsk) {
        return { decision, blocked: false };
      }
      if (this.strictness === "enforce" || this.strictness === "soft") {
        return {
          decision,
          blocked: true,
          blockReason: `command_sandbox_ask: ${decision.reasons.join("; ")}`,
        };
      }
    }

    return { decision, blocked: false };
  }
}

export function createCommandSandbox(
  options: CommandSandboxOptions,
): CommandSandbox {
  return new CommandSandbox(options);
}
