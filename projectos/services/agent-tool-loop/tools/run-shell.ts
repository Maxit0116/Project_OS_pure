import { ProjectOSError } from "../../../errors.js";
import { runHarnessShell } from "../../harness/run-shell.js";
import type { AgentToolDefinition } from "../types.js";

export const runShellTool: AgentToolDefinition = {
  name: "run_shell",
  description:
    "Run a sandboxed shell command (ToolPolicy + soft/Seatbelt sandbox). " +
    "Returns structured stdout/stderr/exitCode/duration for self-healing loops.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "Executable name (no shell metacharacters; argv form)",
      },
      args: {
        type: "array",
        items: { type: "string" },
        description: "Argument vector",
      },
      cwd: {
        type: "string",
        description: "Optional project-relative working directory",
      },
      timeoutMs: {
        type: "integer",
        minimum: 100,
        maximum: 300_000,
        description: "Timeout in ms (default 60_000)",
      },
      policyTool: {
        type: "string",
        enum: ["shell", "run_verification"],
        description: "Policy tool id (default shell)",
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
    const timeoutMs =
      typeof args.timeoutMs === "number" && args.timeoutMs >= 100
        ? Math.min(args.timeoutMs, 300_000)
        : 60_000;
    const cwd = typeof args.cwd === "string" && args.cwd.trim() ? args.cwd.trim() : undefined;
    const policyTool =
      args.policyTool === "run_verification" ? "run_verification" : "shell";

    try {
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
      const payload = {
        ok,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        timedOut: result.timedOut,
        blocked: Boolean(result.blocked),
        sandbox: result.sandbox,
        stdout,
        stderr,
        output: combined,
      };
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
          stdout,
          stderr,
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
