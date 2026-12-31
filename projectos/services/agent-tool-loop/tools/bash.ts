/**
 * Golden `bash` primitive — controlled shell execution with process-group
 * watchdog & command sandbox. Replaces forcing the LLM to juggle overlapping
 * diagnostic / test / git tools: run `npm test`, `tsc`, `git status`, etc. here.
 *
 * Accepts a shell command string (Claude-Code / Codex style). Internally
 * invokes `/bin/bash -c` (or `process.env.SHELL`) under the durability runner
 * when armed, otherwise the harness soft-sandbox shell.
 *
 * V26: use non-login `-c` (not `-lc`) so `/etc/profile` cannot wipe the
 * sandbox-injected PATH that exposes host `projectos/node_modules/.bin/tsc`.
 */

import { ProjectOSError } from "../../../errors.js";
import { runHarnessShell } from "../../harness/run-shell.js";
import {
  analyzeCommandTimeout,
  withBashPipefail,
  withForegroundServerTimeout,
} from "../../harness/hang-diagnostics.js";
import {
  collectInlineTsDiagnostics,
  formatTsDiagnosticsBlock,
  isTsEditPath,
} from "../../harness/ts-language-service.js";
import { runShellWithDurability } from "../durability/shell-runner.js";
import { resolveHostProjectOsBinDir } from "../sandbox/os-sandbox-wrapper.js";
import { listChangedFilesFromGit } from "./select-impacted-tests.js";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../types.js";

const DEFAULT_SHELL = process.platform === "win32" ? "cmd.exe" : "/bin/bash";

function resolveExtraBinDirs(
  ctx: AgentToolExecutionContext,
): string[] | undefined {
  const hostBin = resolveHostProjectOsBinDir({
    startDirs: [ctx.workspaceRoot],
  });
  const dirs = [
    ...(ctx.extraReadOnlyBinDirs ?? []),
    ...(hostBin ? [hostBin] : []),
  ];
  return dirs.length > 0 ? dirs : undefined;
}

/**
 * V9-3 glue: when a shell command times out, append a compact hang diagnostic
 * so the model immediately sees WHICH test case hung (if partial TAP/vitest/
 * jest/pytest output named one).
 */
function withTimeoutHangDiagnostic(input: {
  command: string;
  stdout: string;
  stderr: string;
  elapsedMs: number;
  output: string;
}): { output: string; hangDiagnostic?: string } {
  const report = analyzeCommandTimeout(
    input.command,
    input.stdout,
    input.stderr,
    input.elapsedMs,
  );
  const useful =
    Boolean(report.unfinishedTest) ||
    Boolean(report.lastStartedTest) ||
    (report.runner !== "unknown" &&
      (report.passedCount !== null || report.failedCount !== null));
  if (!useful) return { output: input.output };
  const hangDiagnostic = report.diagnosticBlock;
  const output = input.output
    ? `${input.output}\n\n${hangDiagnostic}`
    : hangDiagnostic;
  return { output, hangDiagnostic };
}

function resolveShellBinary(): string {
  const fromEnv = process.env.SHELL?.trim();
  if (fromEnv) return fromEnv;
  return DEFAULT_SHELL;
}

function shouldUseDurabilityRunner(ctx: AgentToolExecutionContext): boolean {
  return Boolean(
    ctx.durability?.subprocessWatchdog?.enabled ||
      ctx.durability?.commandSandbox,
  );
}

/**
 * V26: build argv for the bash tool. Non-login `-c` preserves sandbox PATH
 * (`--setenv` / spawn env); login `-lc` sources `/etc/profile` and resets it.
 */
export function shellArgvForSandbox(command: string): {
  command: string;
  args: string[];
} {
  if (process.platform === "win32") {
    return { command: resolveShellBinary(), args: ["/d", "/s", "/c", command] };
  }
  return { command: resolveShellBinary(), args: ["-c", command] };
}

function shellArgv(command: string): { command: string; args: string[] } {
  return shellArgvForSandbox(command);
}

/**
 * V19: when bash mutates `.ts`/`.tsx` (heredoc / sed / cp), optionally attach a
 * compact top-of-output `[TS Diagnostics]` summary for newly dirty TS files.
 */
function prependBashTsDiagnostics(
  workspaceRoot: string,
  content: string,
): string {
  let changed: string[] = [];
  try {
    changed = listChangedFilesFromGit(workspaceRoot);
  } catch {
    return content;
  }
  const tsFiles = changed.filter((path) => isTsEditPath(path)).slice(0, 4);
  if (tsFiles.length === 0) return content;
  const entries = [];
  for (const filePath of tsFiles) {
    try {
      entries.push(
        ...collectInlineTsDiagnostics({ workspaceRoot, filePath }),
      );
    } catch {
      // ignore per-file failures
    }
  }
  const block = formatTsDiagnosticsBlock(entries);
  if (!block) return content;
  return `${block}\n\n${content}`;
}

export const bashTool: AgentToolDefinition = {
  name: "bash",
  description:
    "Run a shell command in the workspace (tests, git, tsc, npm, …). " +
    "Sandboxed + process-group watched when durability is armed. " +
    "Prefer for verification instead of specialized diagnostic tools. " +
    "For HTTP probes: `node server.mjs >/dev/null 2>&1 & PID=$!; " +
    "trap 'kill $PID 2>/dev/null' EXIT; sleep 0.3; curl -sf …` " +
    "(never `kill %1`; never leave servers in foreground). " +
    "Skip redundant re-runs when DiffVerifier/tsc already confirmed the edit.",
  readOnly: false,
  parameters: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "Shell command string to execute",
      },
      cwd: {
        type: "string",
        description: "Project-relative working directory",
      },
      timeoutMs: {
        type: "integer",
        minimum: 100,
        maximum: 300_000,
        description: "Timeout ms (default 60000)",
      },
    },
    required: ["command"],
    additionalProperties: false,
  },
  async execute(args, ctx) {
    const rawCommand =
      typeof args.command === "string" ? args.command.trim() : "";
    if (!rawCommand) {
      return { ok: false, isError: true, content: "command is required" };
    }
    // V15-1: cap foreground long-lived servers before they burn the 60s bash
    // wall-clock (runtime-fullstack-pagination-cursor hang). Idempotent when
    // os-sandbox-runner also applies the same guard on the -c script.
    // V19: `set -o pipefail` so `node --test … | tail` propagates real exits
    // (bash/zsh only; skipped on win32 / plain sh).
    const withServer = withForegroundServerTimeout(rawCommand);
    const command =
      process.platform === "win32"
        ? withServer
        : withBashPipefail(withServer);
    const timeoutMs =
      typeof args.timeoutMs === "number" && args.timeoutMs >= 100
        ? Math.min(args.timeoutMs, 300_000)
        : 60_000;
    const cwd =
      typeof args.cwd === "string" && args.cwd.trim()
        ? args.cwd.trim()
        : undefined;
    const argv = shellArgv(command);
    const policyTool = "shell" as const;

    try {
      if (
        ctx.durability?.commandSandbox &&
        !ctx.durability.subprocessWatchdog?.enabled
      ) {
        const verdict = ctx.durability.commandSandbox.evaluate({
          command: argv.command,
          args: argv.args,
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
          return {
            ok: false,
            isError: true,
            content: reason,
            data: {
              ok: false,
              blocked: true,
              commandSandbox: verdict.decision,
            },
          };
        }
      }

      if (
        shouldUseDurabilityRunner(ctx) &&
        ctx.durability?.subprocessWatchdog?.enabled
      ) {
        if (ctx.durability.commandSandbox) {
          const preview = ctx.durability.commandSandbox.evaluate({
            command: argv.command,
            args: argv.args,
            ...(cwd ? { cwd } : {}),
          });
          ctx.durability.onCommandSandboxDecision?.({
            decision: preview.decision,
            blocked: preview.blocked,
            command,
          });
        }

        const extraBins = resolveExtraBinDirs(ctx);
        const result = await runShellWithDurability({
          workspaceRoot: ctx.workspaceRoot,
          command: argv.command,
          args: argv.args,
          timeoutMs,
          ...(cwd ? { cwd } : {}),
          policyTool,
          ctx,
          ...(ctx.durability.commandSandbox
            ? { commandSandbox: ctx.durability.commandSandbox }
            : {}),
          ...(extraBins ? { extraReadOnlyBinDirs: extraBins } : {}),
          watchdog: ctx.durability.subprocessWatchdog,
        });

        const stdout = result.stdout ?? "";
        const stderr = result.stderr ?? "";
        let combined =
          result.output ||
          [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`]
            .filter(Boolean)
            .join("\n\n");
        let hangDiagnostic: string | undefined;
        if (result.timedOut || result.idleTimedOut) {
          const enriched = withTimeoutHangDiagnostic({
            command,
            stdout,
            stderr,
            elapsedMs: result.durationMs,
            output: combined,
          });
          combined = enriched.output;
          hangDiagnostic = enriched.hangDiagnostic;
        }
        const ok = result.status === "passed" && !result.blocked;
        const payload = {
          ok,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          ...(result.idleTimedOut ? { idleTimedOut: true } : {}),
          blocked: Boolean(result.blocked),
          sandbox: result.sandbox,
          stdout,
          stderr,
          output: combined,
          ...(hangDiagnostic ? { hangDiagnostic } : {}),
          ...(result.watchdogReason
            ? { watchdogReason: result.watchdogReason }
            : {}),
          ...(result.processCleanup
            ? { processCleanup: result.processCleanup }
            : {}),
        };
        return {
          ok,
          isError: !ok,
          content: prependBashTsDiagnostics(
            ctx.workspaceRoot,
            JSON.stringify(payload, null, 2),
          ),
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
            stdout,
            stderr,
          },
        };
      }

      const extraBins = resolveExtraBinDirs(ctx);
      const result = await runHarnessShell({
        workspaceRoot: ctx.workspaceRoot,
        command: {
          command: argv.command,
          args: argv.args,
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
        ...(extraBins ? { extraReadOnlyBinDirs: extraBins } : {}),
      });

      const stdout = result.stdout ?? "";
      const stderr = result.stderr ?? "";
      let combined =
        result.output ??
        [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`]
          .filter(Boolean)
          .join("\n\n");
      let hangDiagnostic: string | undefined;
      if (result.timedOut) {
        const enriched = withTimeoutHangDiagnostic({
          command,
          stdout,
          stderr,
          elapsedMs: result.durationMs,
          output: combined,
        });
        combined = enriched.output;
        hangDiagnostic = enriched.hangDiagnostic;
      }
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
        ...(hangDiagnostic ? { hangDiagnostic } : {}),
      };
      return {
        ok,
        isError: !ok,
        content: prependBashTsDiagnostics(
          ctx.workspaceRoot,
          JSON.stringify(payload, null, 2),
        ),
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
      if (
        error instanceof ProjectOSError &&
        error.code === "tool_policy_denied"
      ) {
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
