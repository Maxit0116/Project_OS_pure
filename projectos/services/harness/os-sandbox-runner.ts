/**
 * Path C V11-2 / V15-1 — OS sandbox command runner with automatic hang
 * protection.
 *
 * Wraps {@link runSandboxedCommand} so every sandboxed invocation of
 * `node --test` gets `--test-timeout=15000` (unless the caller already set
 * one), and foreground long-lived server starts (`node server.mjs`,
 * `npm run dev`, …) are capped with `timeout 8s` so they cannot burn the
 * full bash wall-clock. On wall-clock / command timeout, attaches
 * {@link analyzeCommandTimeout} diagnostics so the model sees the unfinished
 * test name / server-hang hint instead of a mute kill.
 */

import type { ExecCommand } from "../../contracts/exec-command.js";
import {
  analyzeCommandTimeout,
  DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC,
  withBashPipefail,
  withForegroundServerTimeout,
  withNodeTestTimeout,
} from "./hang-diagnostics.js";
import {
  runSandboxedCommand,
  type RunSandboxedCommandInput,
  type RunSandboxedCommandResult,
} from "./shell-sandbox.js";

/** Default per-test timeout injected into bare `node --test` commands. */
export const DEFAULT_NODE_TEST_TIMEOUT_MS = 15_000;

function isShellBinary(token: string): boolean {
  const base = token.split(/[/\\]/u).pop()?.toLowerCase() ?? "";
  return (
    base === "bash" ||
    base === "sh" ||
    base === "zsh" ||
    base === "dash" ||
    base === "ksh" ||
    base === "cmd.exe" ||
    base === "cmd"
  );
}

/** True for shells that support `set -o pipefail` (bash/zsh/ksh; not plain sh/dash). */
function supportsPipefail(token: string): boolean {
  const base = token.split(/[/\\]/u).pop()?.toLowerCase() ?? "";
  return base === "bash" || base === "zsh" || base === "ksh";
}

function scriptArgIndex(args: readonly string[]): number {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === "-lc" || a === "-c" || a === "/c" || a === "/C") {
      return i + 1 < args.length ? i + 1 : -1;
    }
    // cmd.exe /d /s /c <script>
    if (a === "/s" || a === "/S" || a === "/d" || a === "/D") continue;
  }
  return -1;
}

/**
 * Inject `--test-timeout=<ms>` into `node --test` argv **or** into a shell
 * `-lc` / `-c` script string when the flag is absent.
 */
export function prepareCommandWithNodeTestTimeout(
  command: ExecCommand,
  timeoutMs: number = DEFAULT_NODE_TEST_TIMEOUT_MS,
): ExecCommand {
  const ms = Math.max(1, Math.floor(timeoutMs));
  const bin = command.command;
  const args = [...command.args];

  // Direct: node [--flags] --test ...
  const direct = withNodeTestTimeout([bin, ...args], ms);
  if (
    direct.length !== args.length + 1 ||
    direct.some((t, i) => t !== (i === 0 ? bin : args[i - 1]))
  ) {
    return {
      ...command,
      command: direct[0]!,
      args: direct.slice(1),
    };
  }

  // Shell wrapper: bash -lc "node --test …"
  if (isShellBinary(bin)) {
    const idx = scriptArgIndex(args);
    if (idx >= 0) {
      const script = args[idx]!;
      const next = withNodeTestTimeout(script, ms);
      if (next !== script) {
        const newArgs = [...args];
        newArgs[idx] = next;
        return { ...command, args: newArgs };
      }
    }
  }

  return command;
}

/**
 * V15-1: wrap foreground long-lived server starts with `timeout <sec>s`.
 * Applies to direct argv (`node server.mjs`) and shell `-lc` scripts.
 */
export function prepareCommandWithForegroundServerTimeout(
  command: ExecCommand,
  timeoutSec: number = DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC,
): ExecCommand {
  const sec = Math.max(1, Math.floor(timeoutSec));
  const bin = command.command;
  const args = [...command.args];

  // Direct: node server.mjs / npm run dev
  const direct = withForegroundServerTimeout([bin, ...args], sec);
  if (
    direct.length !== args.length + 1 ||
    direct.some((t, i) => t !== (i === 0 ? bin : args[i - 1]))
  ) {
    return {
      ...command,
      command: direct[0]!,
      args: direct.slice(1),
    };
  }

  // Shell wrapper: bash -lc "node server.mjs"
  if (isShellBinary(bin)) {
    const idx = scriptArgIndex(args);
    if (idx >= 0) {
      const script = args[idx]!;
      const next = withForegroundServerTimeout(script, sec);
      if (next !== script) {
        const newArgs = [...args];
        newArgs[idx] = next;
        return { ...command, args: newArgs };
      }
    }
  }

  return command;
}

/**
 * V19: Inject `set -o pipefail` into bash/zsh/ksh `-lc` / `-c` script strings
 * so pipelines propagate real non-zero exit codes. Leaves `sh`/`dash` and
 * non-shell argv alone.
 */
export function prepareCommandWithPipefail(command: ExecCommand): ExecCommand {
  const bin = command.command;
  if (!supportsPipefail(bin)) return command;
  const args = [...command.args];
  const idx = scriptArgIndex(args);
  if (idx < 0) return command;
  const script = args[idx]!;
  const next = withBashPipefail(script);
  if (next === script) return command;
  const newArgs = [...args];
  newArgs[idx] = next;
  return { ...command, args: newArgs };
}

/**
 * Apply all hang guards (node --test timeout + foreground server cap +
 * V19 bash pipefail).
 */
export function prepareCommandWithHangGuards(
  command: ExecCommand,
  options?: {
    nodeTestTimeoutMs?: number;
    foregroundServerTimeoutSec?: number;
    /** When false, skip pipefail injection. Default true. */
    pipefail?: boolean;
  },
): ExecCommand {
  const withNode = prepareCommandWithNodeTestTimeout(
    command,
    options?.nodeTestTimeoutMs ?? DEFAULT_NODE_TEST_TIMEOUT_MS,
  );
  const withServer = prepareCommandWithForegroundServerTimeout(
    withNode,
    options?.foregroundServerTimeoutSec ?? DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC,
  );
  if (options?.pipefail === false) return withServer;
  return prepareCommandWithPipefail(withServer);
}

export interface RunOsSandboxedCommandInput extends RunSandboxedCommandInput {
  /**
   * Per-test timeout to inject into bare `node --test` commands.
   * Default {@link DEFAULT_NODE_TEST_TIMEOUT_MS} (15000).
   */
  nodeTestTimeoutMs?: number;
  /**
   * V15-1: wall-clock seconds for foreground long-lived server starts.
   * Default {@link DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC} (8).
   */
  foregroundServerTimeoutSec?: number;
}

export interface RunOsSandboxedCommandResult extends RunSandboxedCommandResult {
  /** Present when the command timed out and hang analysis ran. */
  hangDiagnostics?: ReturnType<typeof analyzeCommandTimeout>;
}

function attachHangDiagnostic(
  result: RunSandboxedCommandResult,
): RunOsSandboxedCommandResult {
  if (!result.timedOut) return result;
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const report = analyzeCommandTimeout(
    [result.command.command, ...result.command.args].join(" "),
    stdout,
    stderr,
    result.durationMs,
  );
  const useful =
    Boolean(report.unfinishedTest) ||
    Boolean(report.lastStartedTest) ||
    (report.runner !== "unknown" &&
      (report.passedCount !== null || report.failedCount !== null));
  if (!useful) {
    return {
      ...result,
      hangDiagnostics: report,
    };
  }
  const block = report.diagnosticBlock;
  const output = result.output ? `${result.output}\n\n${block}` : block;
  return {
    ...result,
    output,
    hangDiagnostics: report,
  };
}

/**
 * Run a command under the OS / soft sandbox after auto-injecting
 * `--test-timeout` for `node --test`. On timeout, attach hang diagnostics.
 */
export async function runOsSandboxedCommand(
  input: RunOsSandboxedCommandInput,
): Promise<RunOsSandboxedCommandResult> {
  const prepared = prepareCommandWithHangGuards(input.command, {
    nodeTestTimeoutMs:
      input.nodeTestTimeoutMs ?? DEFAULT_NODE_TEST_TIMEOUT_MS,
    foregroundServerTimeoutSec:
      input.foregroundServerTimeoutSec ?? DEFAULT_FOREGROUND_SERVER_TIMEOUT_SEC,
  });
  const result = await runSandboxedCommand({
    ...input,
    command: prepared,
  });
  return attachHangDiagnostic(result);
}
