/**
 * Attach Path C hang diagnostics when an external CLI run stalls / times out.
 */
import {
  analyzeCommandTimeout,
  type HangDiagnosticReport,
} from "../hang-diagnostics.js";

export function buildCliTimeoutDiagnostics(input: {
  label: string;
  command: string;
  args: readonly string[];
  stdout: string;
  stderr: string;
  elapsedMs: number;
}): { message: string; hangDiagnostics: HangDiagnosticReport } {
  const cmdline = [input.command, ...input.args]
    .filter((part) => part.length > 0)
    .join(" ");
  const hangDiagnostics = analyzeCommandTimeout(
    cmdline || input.command,
    input.stdout,
    input.stderr,
    input.elapsedMs,
  );
  const message = [
    `${input.label} timed out after ${input.elapsedMs}ms`,
    hangDiagnostics.diagnosticBlock.trim(),
  ]
    .filter(Boolean)
    .join("\n");
  return { message, hangDiagnostics };
}
