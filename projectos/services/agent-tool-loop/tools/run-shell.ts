import { ProjectOSError } from "../../../errors.js";
import { runHarnessShell } from "../../harness/run-shell.js";
import {
  enforceLiveDestructiveCommand,
  formatLiveCommandSummary,
  redactLivePathText,
  redactLivePathValue,
  recordLivePathAuditEvent,
} from "../../harness/security/live-path.js";
import { runShellWithDurability } from "../durability/shell-runner.js";
import { capTimeoutToRemainingBudget } from "../remaining-budget-timeout.js";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../types.js";

function shouldUseDurabilityRunner(ctx: AgentToolExecutionContext): boolean {
  return Boolean(
    ctx.durability?.subprocessWatchdog?.enabled ||
      ctx.durability?.commandSandbox,
  );
}

export const runShellTool: AgentToolDefinition = {
  name: "run_shell",
  description:
    "Run a sandboxed argv command; returns stdout/stderr/exitCode/duration.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "Executable (argv form; no shell metacharacters)",
      },
      args: {
        type: "array",
        items: { type: "string" },
        description: "Argv",
      },
      cwd: {
        type: "string",
        description: "Project-relative cwd",
      },
      timeoutMs: {
        type: "integer",
        minimum: 100,
        maximum: 300_000,
        description: "Timeout ms (default 60000)",
      },
      policyTool: {
        type: "string",
        enum: ["shell", "run_verification"],
        description: "Policy id (default shell)",
      },
    },
    required: ["command"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const command = typeof args.command === "string" ? args.command.trim() : "";
    if (!command) {
      return { ok: false, isError: true, content: "command is required" };
    }
    const argv = Array.isArray(args.args)
      ? args.args.filter((item): item is string => typeof item === "string")
      : [];
    let timeoutMs =
      typeof args.timeoutMs === "number" && args.timeoutMs >= 100
        ? Math.min(args.timeoutMs, 300_000)
        : 60_000;
    // X14: cap against remaining wall-clock so hung probes cannot exhaust the
    // outer task deadline.
    timeoutMs = capTimeoutToRemainingBudget(
      timeoutMs,
      ctx.remainingBudgetMs,
    );
    const cwd = typeof args.cwd === "string" && args.cwd.trim() ? args.cwd.trim() : undefined;
    const policyTool =
      args.policyTool === "run_verification" ? "run_verification" : "shell";

    try {
      // X13-B: DestructiveCommandGuard on the live run_shell path (default ON).
      const destructive = enforceLiveDestructiveCommand({
        command,
        args: argv,
        workspaceRoot: ctx.workspaceRoot,
        ...(cwd ? { cwd } : {}),
        approvalsResolved: Boolean(
          ctx.sandboxApprovalResolved || ctx.policyAskResolved,
        ),
      });
      if (destructive.blocked) {
        const message =
          destructive.message ??
          `destructive_command_blocked: ${destructive.verdict.reason}`;
        recordLivePathAuditEvent({
          workspaceRoot: ctx.workspaceRoot,
          ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
          ...(ctx.projectOSRoot ? { projectOSRoot: ctx.projectOSRoot } : {}),
          runId: ctx.runId,
          action: "guard",
          summary: message,
          meta: {
            tool: "run_shell",
            decision: destructive.verdict.decision,
            category: destructive.verdict.category,
            command: formatLiveCommandSummary(command, argv),
          },
        });
        return {
          ok: false,
          isError: true,
          content: message,
          data: {
            ok: false,
            blocked: true,
            destructiveGuard: destructive.verdict,
          },
        };
      }

      // When CommandSandbox is armed without watchdog, still enforce classify
      // before falling through to the harness soft-sandbox runner.
      if (ctx.durability?.commandSandbox && !ctx.durability.subprocessWatchdog?.enabled) {
        const verdict = ctx.durability.commandSandbox.evaluate({
          command,
          args: argv,
          ...(cwd ? { cwd } : {}),
        });
        ctx.durability.onCommandSandboxDecision?.({
          decision: verdict.decision,
          blocked: verdict.blocked,
          command,
        });
        if (verdict.blocked) {
          const reason =
            verdict.blockReason ??
            `command_sandbox_${verdict.decision.decision}: ${verdict.decision.reasons.join("; ")}`;
          recordLivePathAuditEvent({
            workspaceRoot: ctx.workspaceRoot,
            ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
            ...(ctx.projectOSRoot ? { projectOSRoot: ctx.projectOSRoot } : {}),
            runId: ctx.runId,
            action: "guard",
            summary: reason,
            meta: {
              tool: "run_shell",
              commandSandbox: verdict.decision,
              command: formatLiveCommandSummary(command, argv),
            },
          });
          return {
            ok: false,
            isError: true,
            content: redactLivePathText(reason, ctx.workspaceRoot),
            data: {
              ok: false,
              blocked: true,
              commandSandbox: verdict.decision,
            },
          };
        }
      }

      if (shouldUseDurabilityRunner(ctx) && ctx.durability?.subprocessWatchdog?.enabled) {
        // Pre-classify for events even when the durability runner also classifies.
        if (ctx.durability.commandSandbox) {
          const preview = ctx.durability.commandSandbox.evaluate({
            command,
            args: argv,
            ...(cwd ? { cwd } : {}),
          });
          ctx.durability.onCommandSandboxDecision?.({
            decision: preview.decision,
            blocked: preview.blocked,
            command,
          });
        }

        const result = await runShellWithDurability({
          workspaceRoot: ctx.workspaceRoot,
          command,
          args: argv,
          timeoutMs,
          ...(cwd ? { cwd } : {}),
          policyTool,
          ctx,
          ...(ctx.durability.commandSandbox
            ? { commandSandbox: ctx.durability.commandSandbox }
            : {}),
          watchdog: ctx.durability.subprocessWatchdog,
        });

        const stdout = result.stdout ?? "";
        const stderr = result.stderr ?? "";
        const combined =
          result.output ||
          [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`]
            .filter(Boolean)
            .join("\n\n");
        const ok = result.status === "passed" && !result.blocked;
        const payload = redactLivePathValue(
          {
            ok,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            timedOut: result.timedOut,
            ...(result.idleTimedOut ? { idleTimedOut: true } : {}),
            blocked: Boolean(result.blocked),
            sandbox: result.sandbox,
            stdout: redactLivePathText(stdout, ctx.workspaceRoot),
            stderr: redactLivePathText(stderr, ctx.workspaceRoot),
            output: redactLivePathText(combined, ctx.workspaceRoot),
            ...(result.watchdogReason
              ? { watchdogReason: result.watchdogReason }
              : {}),
            ...(result.processCleanup
              ? { processCleanup: result.processCleanup }
              : {}),
          },
          ctx.workspaceRoot,
        );
        recordLivePathAuditEvent({
          workspaceRoot: ctx.workspaceRoot,
          ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
          ...(ctx.projectOSRoot ? { projectOSRoot: ctx.projectOSRoot } : {}),
          runId: ctx.runId,
          action: "command",
          summary: formatLiveCommandSummary(command, argv),
          exitCode: result.exitCode,
          meta: {
            tool: "run_shell",
            ok,
            blocked: Boolean(result.blocked),
          },
        });
        return {
          ok,
          isError: !ok,
          content: JSON.stringify(payload, null, 2),
          data: payload,
          verification: {
            ok,
            summary: ok
              ? `Command passed (exit ${result.exitCode ?? 0})`
              : result.blocked
                ? `Command blocked: ${combined.slice(0, 500)}`
                : result.idleTimedOut
                  ? "Command idle-timed out (subprocess watchdog)"
                  : result.timedOut
                    ? "Command timed out (subprocess watchdog)"
                    : `Command failed (exit ${result.exitCode})`,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            stdout: String(payload.stdout ?? ""),
            stderr: String(payload.stderr ?? ""),
          },
        };
      }

      const result = await runHarnessShell({
        workspaceRoot: ctx.workspaceRoot,
        command: {
          command,
          args: argv,
          timeoutMs,
          ...(cwd ? { cwd } : {}),
        },
        policy: ctx.policy,
        policyTool,
        permissionRules: ctx.permissionRules,
        ...(ctx.sandboxApprovalResolved !== undefined
          ? { sandboxApprovalResolved: ctx.sandboxApprovalResolved }
          : {}),
        ...(ctx.policyAskResolved !== undefined
          ? { policyAskResolved: ctx.policyAskResolved }
          : {}),
        ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });

      const stdout = result.stdout ?? "";
      const stderr = result.stderr ?? "";
      const combined =
        result.output ??
        [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`]
          .filter(Boolean)
          .join("\n\n");
      const ok = result.status === "passed" && !result.blocked;
      const payload = redactLivePathValue(
        {
          ok,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          blocked: Boolean(result.blocked),
          sandbox: result.sandbox,
          stdout: redactLivePathText(stdout, ctx.workspaceRoot),
          stderr: redactLivePathText(stderr, ctx.workspaceRoot),
          output: redactLivePathText(combined, ctx.workspaceRoot),
        },
        ctx.workspaceRoot,
      );
      recordLivePathAuditEvent({
        workspaceRoot: ctx.workspaceRoot,
        ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
        ...(ctx.projectOSRoot ? { projectOSRoot: ctx.projectOSRoot } : {}),
        runId: ctx.runId,
        action: "command",
        summary: formatLiveCommandSummary(command, argv),
        exitCode: result.exitCode,
        meta: {
          tool: "run_shell",
          ok,
          blocked: Boolean(result.blocked),
        },
      });
      return {
        ok,
        isError: !ok,
        content: JSON.stringify(payload, null, 2),
        data: payload,
        verification: {
          ok,
          summary: ok
            ? `Command passed (exit ${result.exitCode ?? 0})`
            : result.blocked
              ? `Command blocked: ${combined.slice(0, 500)}`
              : `Command failed (exit ${result.exitCode})`,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          stdout: String(payload.stdout ?? ""),
          stderr: String(payload.stderr ?? ""),
        },
      };
    } catch (error) {
      if (error instanceof ProjectOSError && error.code === "tool_policy_denied") {
        return {
          ok: false,
          isError: true,
          content: `tool_policy_denied: ${error.message}`,
          data: error.details ?? {},
        };
      }
      return {
        ok: false,
        isError: true,
        content: error instanceof Error ? error.message : String(error),
      };
    }
  },
};
