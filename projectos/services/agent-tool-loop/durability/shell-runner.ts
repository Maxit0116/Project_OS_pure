/**
 * Watchdog-backed shell runner for AgentToolLoop run_shell / run_diagnostics.
 *
 * Flow: ToolPolicy → optional CommandSandbox → OsSandboxWrapper → SubprocessWatchdog.
 *
 * V7-3: OS-native confinement (Seatbelt / bwrap) when available; soft-policy
 * argv allowlist otherwise. Sandbox mode is always reported in result metadata.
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
import {
  createOsSandboxWrapper,
  resolveHostProjectOsBinDir,
  type OsSandboxMode,
  type OsSandboxWrapper,
} from "../sandbox/os-sandbox-wrapper.js";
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
  /**
   * Optional pre-built OS sandbox wrapper. When omitted, one is created from
   * the workspace root (and optional network approval from ctx).
   */
  osSandbox?: OsSandboxWrapper;
  /** Override network for OS sandbox (default false). */
  allowNetwork?: boolean;
  /**
   * Extra read-only toolchain bin dirs (host `projectos/node_modules/.bin`).
   * Merged with auto-discovered dirs and `ctx.extraReadOnlyBinDirs`.
   */
  extraReadOnlyBinDirs?: readonly string[];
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
    decision: "allow" | "ask" | "deny" | "sandboxed";
    reasons: string[];
    softOnly: boolean;
    isolationMode: OsSandboxMode | string;
    platform: string;
    fallbackReason?: string;
    wrapped?: boolean;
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

function platformLabel(): "darwin" | "linux" | "win32" | "other" {
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux") return "linux";
  if (process.platform === "win32") return "win32";
  return "other";
}

/**
 * Run a shell command with ToolPolicy + optional CommandSandbox +
 * OsSandboxWrapper + watchdog.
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

  const hostBin = resolveHostProjectOsBinDir({
    startDirs: [input.workspaceRoot],
  });
  const extraBinDirs = [
    ...(input.extraReadOnlyBinDirs ?? []),
    ...(input.ctx.extraReadOnlyBinDirs ?? []),
    ...(hostBin ? [hostBin] : []),
  ];
  const osSandbox =
    input.osSandbox ??
    createOsSandboxWrapper({
      workspaceRoot: input.workspaceRoot,
      allowNetwork: input.allowNetwork === true,
      ...(extraBinDirs.length > 0
        ? { extraReadOnlyBinDirs: extraBinDirs }
        : {}),
    });
  const osMeta = osSandbox.metadata();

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
        softOnly: osMeta.softOnly,
        isolationMode: osMeta.isolationMode,
        platform: osMeta.platform,
        ...(osMeta.fallbackReason
          ? { fallbackReason: osMeta.fallbackReason }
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
          platform: platformLabel(),
        },
      };
    }
  }

  const approved =
    shellApproved ||
    verificationApproved ||
    input.ctx.sandboxApprovalResolved === true ||
    input.ctx.policyAskResolved === true;

  const wrapped = osSandbox.wrap({
    command: input.command,
    args: input.args,
    approved,
    ...(input.cwd ? { cwd: input.cwd } : {}),
  });

  if (wrapped.blocked) {
    const reason =
      wrapped.blockReason ??
      `os_sandbox_${wrapped.policy.decision}: ${wrapped.policy.reasons.join("; ")}`;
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
        decision: wrapped.policy.decision,
        reasons: wrapped.policy.reasons,
        softOnly: wrapped.softOnly,
        isolationMode: wrapped.isolationMode,
        platform: osMeta.platform,
        wrapped: false,
        ...(wrapped.fallbackReason
          ? { fallbackReason: wrapped.fallbackReason }
          : {}),
      },
    };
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
      sandbox: {
        decision: "sandboxed",
        reasons: ["cancelled_before_spawn"],
        softOnly: wrapped.softOnly,
        isolationMode: wrapped.isolationMode,
        platform: osMeta.platform,
        ...(wrapped.fallbackReason
          ? { fallbackReason: wrapped.fallbackReason }
          : {}),
      },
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
    command: wrapped.command,
    args: wrapped.args,
    cwd,
    env: wrapped.env,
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
    sandbox: {
      decision: "sandboxed",
      reasons: [
        `os_sandbox:${wrapped.isolationMode}`,
        ...(wrapped.wrapped ? ["argv_wrapped"] : ["soft_policy_passthrough"]),
        ...wrapped.policy.reasons,
      ],
      softOnly: wrapped.softOnly,
      isolationMode: wrapped.isolationMode,
      platform: osMeta.platform,
      wrapped: wrapped.wrapped,
      ...(wrapped.fallbackReason
        ? { fallbackReason: wrapped.fallbackReason }
        : {}),
    },
    processCleanup: watched.processCleanup,
    watchdogReason: watched.reason,
  };
}
