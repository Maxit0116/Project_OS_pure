/**
 * Path C V11-2 — OS sandbox command runner with automatic `node --test`
 * hang protection.
 *
 * Wraps {@link runSandboxedCommand} so every sandboxed invocation of
 * `node --test` gets `--test-timeout=15000` (unless the caller already set
 * one). On wall-clock / command timeout, attaches {@link analyzeCommandTimeout}
 * diagnostics so the model sees the unfinished test name instead of a mute
 * kill.
 */

import type { ExecCommand } from "../../contracts/exec-command.js";
import {
  analyzeCommandTimeout,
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

export interface RunOsSandboxedCommandInput extends RunSandboxedCommandInput {
  /**
   * Per-test timeout to inject into bare `node --test` commands.
   * Default {@link DEFAULT_NODE_TEST_TIMEOUT_MS} (15000).
   */
  nodeTestTimeoutMs?: number;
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
  const prepared = prepareCommandWithNodeTestTimeout(
    input.command,
    input.nodeTestTimeoutMs ?? DEFAULT_NODE_TEST_TIMEOUT_MS,
  );
  const result = await runSandboxedCommand({
    ...input,
    command: prepared,
  });
  return attachHangDiagnostic(result);
}
