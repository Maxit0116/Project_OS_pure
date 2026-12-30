/**
 * Watchdog-backed shell runner for AgentToolLoop run_shell / run_diagnostics.
 *
 * Flow: ToolPolicy → optional CommandSandbox → SubprocessWatchdog spawn.
 */

import { isAbsolute, resolve } from "node:path";

import { ProjectOSError } from "../../../errors.js";
import {
  latestAllow,
  recordedAllow,
  recordAuditApproval,
  shellCommandHash,
} from "../../harness/audit.js";
import { loadToolPermissionDocument } from "../../harness/permissions.js";
import { evaluateToolCall } from "../../harness/tool-policy.js";
import { getSandboxCapability } from "../../harness/seatbelt-profile.js";
import { runWatchedProcess } from "../watchdog/process-watchdog.js";
import type { AgentToolExecutionContext } from "../types.js";
import type { CommandSandbox } from "../sandbox/command-sandbox.js";
import type { ResolvedDurabilityHooks } from "./types.js";

export interface DurabilityShellRunInput {
  workspaceRoot: string;
  command: string;
  args: readonly string[];
  timeoutMs: number;
  cwd?: string;
  policyTool?: "shell" | "run_verification";
  ctx: AgentToolExecutionContext;
  /** When provided, apply AG-11 command classification before spawn. */
  commandSandbox?: CommandSandbox;
  watchdog: ResolvedDurabilityHooks["subprocessWatchdog"];
}

export interface DurabilityShellRunResult {
  status: "passed" | "failed";
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  idleTimedOut?: boolean;
  blocked: boolean;
  cancelled?: boolean;
  stdout: string;
  stderr: string;
  output: string;
  sandbox?: {
    decision: "allow" | "ask" | "deny";
    reasons: string[];
    softOnly: boolean;
    isolationMode: string;
    platform: string;
    fallbackReason?: string;
  };
  processCleanup?: string;
  watchdogReason?: string;
}

function resolveCwd(
  workspaceRoot: string,
  cwd: string | undefined,
): string {
  if (!cwd || !cwd.trim()) return workspaceRoot;
  const trimmed = cwd.trim();
  return isAbsolute(trimmed) ? trimmed : resolve(workspaceRoot, trimmed);
}

/**
 * Run a shell command with ToolPolicy + optional CommandSandbox + watchdog.
 */
export async function runShellWithDurability(
  input: DurabilityShellRunInput,
): Promise<DurabilityShellRunResult> {
  const policyTool = input.policyTool ?? "shell";
  const match = [input.command, ...input.args].join(" ");
  const permissionRules =
    input.ctx.permissionRules ??
    loadToolPermissionDocument(input.workspaceRoot).rules;
  const decision = evaluateToolCall(
    { tool: policyTool, match },
    input.ctx.policy,
    { rules: permissionRules },
  );

  const commandSetHash = shellCommandHash({
    command: input.command,
    args: [...input.args],
    timeoutMs: input.timeoutMs,
  });

  if (decision.decision === "deny") {
    if (input.ctx.auditDirectory) {
      recordAuditApproval(input.ctx.auditDirectory, {
        tool: policyTool,
        decision: "deny",
        commandSetHash,
      });
    }
    throw new ProjectOSError("tool_policy_denied", decision.reason, {
      details: {
        tool: policyTool,
        decision: decision.decision,
        match,
      },
    });
  }

  const shellApproved =
    policyTool === "shell" &&
    input.ctx.auditDirectory !== undefined &&
    recordedAllow(latestAllow(input.ctx.auditDirectory, commandSetHash));
  const verificationApproved =
    policyTool === "run_verification" && input.ctx.policyAskResolved === true;
  if (decision.decision === "ask" && !shellApproved && !verificationApproved) {
    const capability = getSandboxCapability();
    const reason = `tool_policy_ask: ${decision.reason}`;
    return {
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      blocked: true,
      stdout: "",
      stderr: reason,
      output: reason,
      sandbox: {
        decision: "ask",
        reasons: ["tool_policy_ask", decision.reason],
        softOnly: capability.softOnly,
        isolationMode: capability.isolationMode,
        platform:
          process.platform === "darwin"
            ? "darwin"
            : process.platform === "linux"
              ? "linux"
              : process.platform === "win32"
                ? "win32"
                : "other",
        ...(capability.fallbackReason
          ? { fallbackReason: capability.fallbackReason }
          : {}),
      },
    };
  }

  if (input.commandSandbox) {
    const verdict = input.commandSandbox.evaluate({
      command: input.command,
      args: input.args,
      ...(input.cwd ? { cwd: input.cwd } : {}),
    });
    if (verdict.blocked) {
      const reason =
        verdict.blockReason ??
        `command_sandbox_${verdict.decision.decision}: ${verdict.decision.reasons.join("; ")}`;
      return {
        status: "failed",
        exitCode: null,
        durationMs: 0,
        timedOut: false,
        blocked: true,
        stdout: "",
        stderr: reason,
        output: reason,
        sandbox: {
          decision: verdict.decision.decision,
          reasons: verdict.decision.reasons,
          softOnly: true,
          isolationMode: "command-sandbox",
          platform:
            process.platform === "darwin"
              ? "darwin"
              : process.platform === "linux"
                ? "linux"
                : process.platform === "win32"
                  ? "win32"
                  : "other",
        },
      };
    }
  }

  if (input.ctx.signal?.aborted) {
    return {
      status: "failed",
      exitCode: null,
      durationMs: 0,
      timedOut: false,
      blocked: true,
      cancelled: true,
      stdout: "",
      stderr: "shell_cancelled: command was not run",
      output: "shell_cancelled: command was not run",
    };
  }

  const cwd = resolveCwd(input.workspaceRoot, input.cwd);
  const wallClockTimeoutMs =
    input.watchdog.wallClockTimeoutMs ?? Math.max(1, input.timeoutMs);
  const idleTimeoutMs = Math.max(
    1,
    Math.min(input.watchdog.idleTimeoutMs, wallClockTimeoutMs),
  );

  const watched = await runWatchedProcess({
    command: input.command,
    args: [...input.args],
    cwd,
    mode: "foreground",
    wallClockTimeoutMs,
    idleTimeoutMs,
    gracePeriodMs: input.watchdog.gracePeriodMs,
    ...(input.ctx.signal ? { signal: input.ctx.signal } : {}),
  });

  const stdout = watched.stdout ?? "";
  const stderr = watched.stderr ?? "";
  const combined = [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`]
    .filter(Boolean)
    .join("\n\n");
  const timedOut = watched.timedOut || watched.idleTimedOut;
  const cancelled = watched.aborted;
  const ok =
    !timedOut &&
    !cancelled &&
    watched.reason === "exit" &&
    watched.exitCode === 0;

  let output = combined;
  if (watched.idleTimedOut) {
    output = [output, "subprocess_watchdog: idle timeout"].filter(Boolean).join("\n");
  } else if (watched.timedOut) {
    output = [output, "subprocess_watchdog: wall-clock timeout"]
      .filter(Boolean)
      .join("\n");
  } else if (watched.spawnError) {
    output = [output, `subprocess_watchdog: ${watched.spawnError}`]
      .filter(Boolean)
      .join("\n");
  }

  return {
    status: ok ? "passed" : "failed",
    exitCode: watched.exitCode,
    durationMs: watched.durationMs,
    timedOut,
    ...(watched.idleTimedOut ? { idleTimedOut: true } : {}),
    blocked: false,
    ...(cancelled ? { cancelled: true } : {}),
    stdout,
    stderr,
    output,
    processCleanup: watched.processCleanup,
    watchdogReason: watched.reason,
  };
}
