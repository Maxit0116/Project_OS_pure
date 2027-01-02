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

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { ProjectOSError } from "../../../errors.js";
import {
  detectBashMutations,
  enrichBashToolOutcome,
  resolveTestHangTimeouts,
  snapshotWorkspaceGit,
  type BashMutationReport,
} from "../../harness/bash-test-watchdog.js";
import {
  compressToolOutput,
  DEFAULT_COMPRESS_MAX_CHARS,
} from "../../harness/output-compressor.js";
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
import {
  enforceLiveDestructiveCommand,
  formatLiveCommandSummary,
  redactLivePathText,
  redactLivePathValue,
  recordLivePathAuditEvent,
} from "../../harness/security/live-path.js";
import { runShellWithDurability } from "../durability/shell-runner.js";
import { revertProtectedBashMutations } from "../protected-files.js";
import { capTimeoutToRemainingBudget } from "../remaining-budget-timeout.js";
import { resolveHostProjectOsBinDir } from "../sandbox/os-sandbox-wrapper.js";
import { formatSchemaSelfRepairHint } from "../tool-schema-validate.js";
import { X2_BASH_COMPRESS_THRESHOLD_CHARS } from "../x2-adoption.js";
import { listChangedFilesFromGit } from "./select-impacted-tests.js";
import type { AgentToolDefinition, AgentToolExecutionContext } from "../types.js";

const DEFAULT_SHELL = process.platform === "win32" ? "cmd.exe" : "/bin/bash";

/** X3-A: unmistakable exit-code marker for the model + completion gates. */
export function formatExitCodeMarker(exitCode: number | null): string {
  const code = exitCode === null || exitCode === undefined ? -1 : exitCode;
  return `[EXIT_CODE=${code}]`;
}

/**
 * X3-A: align ok/isError with the real process exit code. Pipefail makes
 * mid-pipe failures non-zero; this ensures we never report success when
 * exitCode !== 0.
 */
export function alignOkWithExitCode(
  ok: boolean,
  exitCode: number | null,
): boolean {
  if (typeof exitCode === "number" && exitCode !== 0) return false;
  return ok;
}

/** Build/temp/cache paths that must never inflate bashMutationEdits. */
const PORCELAIN_NOISE_DIR_RE =
  /(^|\/)(?:node_modules|dist|build|\.cache|\.vitest|coverage|\.next|\.turbo|eval-output|\.projectos)(\/|$)/i;
const PORCELAIN_NOISE_FILE_RE = /\.(?:tmp|log|map|tsbuildinfo)$/i;

export function isNoisePorcelainPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  if (!normalized || normalized.startsWith(".git/")) return true;
  if (PORCELAIN_NOISE_DIR_RE.test(normalized)) return true;
  if (PORCELAIN_NOISE_FILE_RE.test(normalized)) return true;
  return false;
}

/**
 * Expand an untracked directory reported by porcelain (`?? src/`) into the
 * concrete file paths underneath so heredoc writes are never lost. Skips
 * noise dirs (node_modules/dist/build/.cache/.vitest/…).
 */
function expandUntrackedDir(workspaceRoot: string, relDir: string): string[] {
  const abs = join(workspaceRoot, relDir);
  if (!existsSync(abs)) return [];
  try {
    if (!statSync(abs).isDirectory()) {
      const rel = relDir.replace(/\/$/, "");
      return isNoisePorcelainPath(rel) ? [] : [rel];
    }
  } catch {
    return [];
  }
  const out: string[] = [];
  const walk = (dirAbs: string, dirRel: string): void => {
    let entries: string[] = [];
    try {
      entries = readdirSync(dirAbs);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === "." || name === ".." || name === ".git") continue;
      if (
        name === "node_modules" ||
        name === "dist" ||
        name === "build" ||
        name === ".cache" ||
        name === ".vitest" ||
        name === "coverage"
      ) {
        continue;
      }
      const childAbs = join(dirAbs, name);
      const childRel = dirRel ? `${dirRel}/${name}` : name;
      if (isNoisePorcelainPath(childRel)) continue;
      try {
        const st = statSync(childAbs);
        if (st.isDirectory()) {
          walk(childAbs, childRel);
        } else if (st.isFile()) {
          out.push(childRel.replace(/\\/g, "/"));
        }
      } catch {
        // skip
      }
    }
  };
  walk(abs, relDir.replace(/\/$/, ""));
  return out;
}

/**
 * X3-A / X4-A: list porcelain paths with `--untracked-files=normal` so
 * `.gitignore`d build/temp/cache outputs are ignored. Filters noise dirs/files
 * and expands untracked directory entries (`?? src/`) for heredoc writes.
 */
export function listPorcelainPaths(workspaceRoot: string): string[] {
  try {
    // --untracked-files=normal respects .gitignore (unlike showing ignored
    // build artifacts). Expand dirs ourselves so heredoc creates are kept.
    const result = spawnSync(
      "git",
      ["status", "--porcelain", "--untracked-files=normal"],
      {
        cwd: workspaceRoot,
        encoding: "utf8",
        timeout: 5_000,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      },
    );
    if (result.status !== 0 || result.error) return [];
    const paths: string[] = [];
    for (const line of String(result.stdout ?? "").split("\n")) {
      if (!line.trim()) continue;
      let pathPart = line.slice(3);
      const rename = pathPart.indexOf(" -> ");
      if (rename >= 0) pathPart = pathPart.slice(rename + 4);
      const rel = pathPart.replace(/^"|"$/g, "").trim().replace(/\\/g, "/");
      if (!rel || isNoisePorcelainPath(rel.replace(/\/$/, ""))) continue;
      if (rel.endsWith("/")) {
        paths.push(...expandUntrackedDir(workspaceRoot, rel));
      } else {
        paths.push(rel);
      }
    }
    return [...new Set(paths.filter((p) => !isNoisePorcelainPath(p)))].sort();
  } catch {
    return [];
  }
}

/**
 * X4-A: merge mutation detection with the *delta* of filtered porcelain
 * (after − before). Never re-counts pre-existing dirtiness or noise paths
 * from test runners (dist/, .cache/, *.tmp, *.log, .vitest/, …).
 */
export function mergeMutationReport(
  mutation: BashMutationReport | undefined,
  workspaceRoot: string,
  beforePorcelainPaths: readonly string[] = [],
): BashMutationReport | undefined {
  const afterPorcelain = listPorcelainPaths(workspaceRoot);
  const beforeSet = new Set(
    beforePorcelainPaths.filter((p) => !isNoisePorcelainPath(p)),
  );
  const newlyDirty = afterPorcelain.filter((p) => !beforeSet.has(p));

  const filteredMutationFiles = (mutation?.mutatedFiles ?? []).filter(
    (p) => !isNoisePorcelainPath(p),
  );

  const merged = new Set<string>([...filteredMutationFiles, ...newlyDirty]);
  if (merged.size === 0) {
    if (!mutation && newlyDirty.length === 0) return mutation;
    return {
      bashEditDetected: false,
      mutatedFiles: [],
      sourceEditDetected: false,
      beforeOk: mutation?.beforeOk ?? true,
      afterOk: mutation?.afterOk ?? true,
    };
  }
  const mutatedFiles = [...merged].sort();
  const sourceEditDetected = mutatedFiles.some((p) =>
    /\.(?:[cm]?[jt]sx?|mjs|cjs|json|md|py|go|rs)$/i.test(p),
  );
  return {
    bashEditDetected: mutatedFiles.length > 0,
    mutatedFiles,
    sourceEditDetected,
    beforeOk: mutation?.beforeOk ?? true,
    afterOk: mutation?.afterOk ?? true,
  };
}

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
/**
 * X2-A: fold verbose test/typecheck/build logs via output-compressor while
 * leaving short outputs untouched. Runs AFTER V30 hang/mutation enrichment
 * so watchdog telemetry stays intact.
 */
function maybeCompressBashOutput(input: {
  output: string;
  workspaceRoot: string;
  isTestOrBuild: boolean;
  x2Adoption?: AgentToolExecutionContext["x2Adoption"];
}): {
  output: string;
  compressed?: boolean;
  compression?: ReturnType<typeof compressToolOutput>;
} {
  const raw = input.output;
  if (raw.length <= X2_BASH_COMPRESS_THRESHOLD_CHARS) {
    return { output: raw };
  }
  // Only fold when the command looks like a test/typecheck/build OR the
  // payload is already very large (cat dumps still benefit from structure).
  if (!input.isTestOrBuild && raw.length < X2_BASH_COMPRESS_THRESHOLD_CHARS * 2) {
    return { output: raw };
  }
  const compression = compressToolOutput(raw, {
    maxChars: DEFAULT_COMPRESS_MAX_CHARS,
    workspaceRoot: input.workspaceRoot,
  });
  if (compression.compressedChars >= raw.length) {
    return { output: raw };
  }
  if (input.x2Adoption) {
    input.x2Adoption.outputCompressions += 1;
  }
  return {
    output: compression.text,
    compressed: true,
    compression,
  };
}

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
      // X8-A: structured self-repair (registry usually catches this first).
      const example = { command: "node --test" };
      const content = formatSchemaSelfRepairHint({
        toolName: "bash",
        issues: [
          {
            field: "command",
            reason:
              typeof args.command === "string" ? "empty_string" : "missing",
            expectedType: "string",
          },
        ],
        example,
      });
      return {
        ok: false,
        isError: true,
        content,
        data: {
          schemaValidationError: true,
          missingFields: ["command"],
          example,
        },
      };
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
    let timeoutMs =
      typeof args.timeoutMs === "number" && args.timeoutMs >= 100
        ? Math.min(args.timeoutMs, 300_000)
        : 60_000;
    // X14: never let a single shell call burn the entire remaining task
    // wall-clock (reserve 20s; floor 5s).
    timeoutMs = capTimeoutToRemainingBudget(
      timeoutMs,
      ctx.remainingBudgetMs,
    );
    // V30 Track B: test/build commands get short idle+wall hang limits so a
    // single async deadlock cannot burn the full task wall-clock.
    const hangLimits = resolveTestHangTimeouts(command, {
      callerTimeoutMs: timeoutMs,
    });
    if (hangLimits.isTestOrBuild) {
      timeoutMs = Math.min(timeoutMs, hangLimits.wallTimeoutMs);
    }
    const cwd =
      typeof args.cwd === "string" && args.cwd.trim()
        ? args.cwd.trim()
        : undefined;
    const argv = shellArgv(command);
    const policyTool = "shell" as const;

    // X13-B: DestructiveCommandGuard on the live bash path (default ON).
    // Confirm-tier refuses with a clear message unless approvals are resolved;
    // hard block always refuses. Never hangs waiting for interactive approval.
    const destructive = enforceLiveDestructiveCommand({
      command: argv.command,
      args: argv.args,
      raw: rawCommand,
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
          tool: "bash",
          decision: destructive.verdict.decision,
          category: destructive.verdict.category,
          command: formatLiveCommandSummary(argv.command, argv.args),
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

    // V30 Track B: lightweight git snapshot so bash-bypassed edits are visible.
    const beforeSnap = await snapshotWorkspaceGit(ctx.workspaceRoot);
    // X4-A: pre-command porcelain so we only count *newly* dirty source paths.
    const beforePorcelainPaths = listPorcelainPaths(ctx.workspaceRoot);

    const finalize = async (input: {
      ok: boolean;
      combined: string;
      timedOut?: boolean;
      idleTimedOut?: boolean;
      durationMs?: number;
      hangDiagnostic?: string;
      payloadBase: Record<string, unknown>;
      verificationSummary: string;
      exitCode: number | null;
      stdout: string;
      stderr: string;
    }) => {
      let mutation: BashMutationReport | undefined;
      try {
        const afterSnap = await snapshotWorkspaceGit(ctx.workspaceRoot);
        mutation = detectBashMutations(beforeSnap, afterSnap);
      } catch {
        mutation = undefined;
      }
      // X3-A / X4-A: merge porcelain *delta* (noise-filtered) so heredoc
      // untracked writes are kept without counting test-runner build/cache.
      mutation = mergeMutationReport(
        mutation,
        ctx.workspaceRoot,
        beforePorcelainPaths,
      );

      // X5-A: restore any protected-path mutations from bash (sed/heredoc/cp)
      // so mustNotTouchPaths / explicit protectedPaths stay clean.
      let protectedNotices: string[] = [];
      if (
        mutation &&
        mutation.mutatedFiles.length > 0 &&
        ctx.protectedPaths &&
        ctx.protectedPaths.length > 0
      ) {
        const reverted = revertProtectedBashMutations({
          workspaceRoot: ctx.workspaceRoot,
          mutatedFiles: mutation.mutatedFiles,
          protectedPaths: ctx.protectedPaths,
        });
        protectedNotices = reverted.notices;
        mutation = {
          ...mutation,
          mutatedFiles: reverted.remainingMutatedFiles,
          bashEditDetected: reverted.remainingMutatedFiles.length > 0,
          sourceEditDetected: reverted.remainingMutatedFiles.some((p) =>
            /\.(?:[cm]?[jt]sx?|mjs|cjs|json|md|py|go|rs)$/i.test(p),
          ),
        };
      }

      // X3-A: never report success when the real exit code is non-zero
      // (pipefail mid-pipe failures must surface as failed).
      const ok = alignOkWithExitCode(input.ok, input.exitCode);
      const exitMarker = formatExitCodeMarker(input.exitCode);
      const combinedWithExit = input.combined
        ? `${input.combined}\n${exitMarker}`
        : exitMarker;

      // V30 hang/mutation enrichment first — then X2-A structured compression.
      const enriched = enrichBashToolOutcome({
        workspaceRoot: ctx.workspaceRoot,
        command,
        output: combinedWithExit,
        ok,
        ...(input.timedOut !== undefined ? { timedOut: input.timedOut } : {}),
        ...(input.idleTimedOut !== undefined
          ? { idleTimedOut: input.idleTimedOut }
          : {}),
        ...(input.durationMs !== undefined
          ? { durationMs: input.durationMs }
          : {}),
        ...(mutation ? { mutation } : {}),
      });

      const hangDiagnostic =
        enriched.hangDiagnostic ?? input.hangDiagnostic;

      const compressed = maybeCompressBashOutput({
        output: enriched.output,
        workspaceRoot: ctx.workspaceRoot,
        isTestOrBuild: hangLimits.isTestOrBuild,
        ...(ctx.x2Adoption ? { x2Adoption: ctx.x2Adoption } : {}),
      });

      // Ensure the EXIT_CODE marker survives compression.
      let outputText = compressed.output;
      if (!/\[EXIT_CODE=-?\d+\]/.test(outputText)) {
        outputText = outputText ? `${outputText}\n${exitMarker}` : exitMarker;
      }
      if (protectedNotices.length > 0) {
        outputText = outputText
          ? `${outputText}\n\n${protectedNotices.join("\n")}`
          : protectedNotices.join("\n");
      }

      const payload: Record<string, unknown> = {
        ...input.payloadBase,
        ok,
        exitCode: input.exitCode,
        output: outputText,
        bashEditDetected: enriched.bashEditDetected,
        mutatedFiles: enriched.mutatedFiles,
      };
      if (protectedNotices.length > 0) {
        payload.protectedPathReverts = protectedNotices;
      }
      if (compressed.compressed) {
        payload.outputCompressed = true;
        payload.outputOriginalChars = compressed.compression?.originalChars;
        payload.outputCompressedChars = compressed.compression?.compressedChars;
        if (compressed.compression?.runner) {
          payload.outputRunner = compressed.compression.runner;
        }
      }
      if (enriched.testHangDetected) {
        payload.testHangDetected = true;
        payload.hangReason = enriched.hangReason;
        payload.testHangKills = enriched.testHangKills;
      }
      if (hangDiagnostic) payload.hangDiagnostic = hangDiagnostic;
      if (enriched.bashEditNote) payload.bashEditNote = enriched.bashEditNote;
      if (enriched.failureFingerprint) {
        payload.failureFingerprint = enriched.failureFingerprint;
      }
      if (enriched.repeatedFailure) {
        payload.repeatedFailure = true;
        payload.repeatedFailureWarning = enriched.repeatedFailureWarning;
      }

      const verificationSummary = ok
        ? input.verificationSummary.replace(/\bfailed\b/i, "passed")
        : /failed|blocked|timed out/i.test(input.verificationSummary)
          ? input.verificationSummary
          : `Command failed (exit ${input.exitCode ?? "unknown"})`;

      // X13-B: redact secrets in tool output + best-effort command audit.
      const redactedPayload = redactLivePathValue(payload, ctx.workspaceRoot);
      const content = redactLivePathText(
        prependBashTsDiagnostics(
          ctx.workspaceRoot,
          JSON.stringify(redactedPayload, null, 2),
        ),
        ctx.workspaceRoot,
      );
      recordLivePathAuditEvent({
        workspaceRoot: ctx.workspaceRoot,
        ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
        ...(ctx.projectOSRoot ? { projectOSRoot: ctx.projectOSRoot } : {}),
        runId: ctx.runId,
        action: "command",
        summary: formatLiveCommandSummary(argv.command, argv.args),
        exitCode: input.exitCode,
        meta: {
          tool: "bash",
          ok,
          blocked: Boolean(payload.blocked),
          ...(enriched.mutatedFiles.length > 0
            ? { mutatedFiles: enriched.mutatedFiles.slice(0, 32) }
            : {}),
        },
        ...(enriched.mutatedFiles.length > 0
          ? { paths: enriched.mutatedFiles.slice(0, 32) }
          : {}),
      });

      return {
        ok,
        isError: !ok,
        content,
        data: redactedPayload,
        verification: {
          ok,
          summary: verificationSummary,
          exitCode: input.exitCode,
          ...(input.durationMs !== undefined
            ? { durationMs: input.durationMs }
            : {}),
          stdout: redactLivePathText(input.stdout, ctx.workspaceRoot),
          stderr: redactLivePathText(input.stderr, ctx.workspaceRoot),
        },
      };
    };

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
          recordLivePathAuditEvent({
            workspaceRoot: ctx.workspaceRoot,
            ...(ctx.auditDirectory ? { auditDirectory: ctx.auditDirectory } : {}),
            ...(ctx.projectOSRoot ? { projectOSRoot: ctx.projectOSRoot } : {}),
            runId: ctx.runId,
            action: "guard",
            summary: reason,
            meta: {
              tool: "bash",
              commandSandbox: verdict.decision,
              command: formatLiveCommandSummary(argv.command, argv.args),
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
        const baseWatchdog = ctx.durability.subprocessWatchdog;
        const watchdog = hangLimits.isTestOrBuild
          ? {
              ...baseWatchdog,
              wallClockTimeoutMs: hangLimits.wallTimeoutMs,
              idleTimeoutMs: hangLimits.idleTimeoutMs,
              // Keep grace at ≥2s for clean process-group reclaim on hang.
              gracePeriodMs: Math.max(baseWatchdog.gracePeriodMs ?? 1_000, 2_000),
            }
          : baseWatchdog;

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
          watchdog,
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
        return finalize({
          ok,
          combined,
          timedOut: result.timedOut,
          ...(result.idleTimedOut !== undefined
            ? { idleTimedOut: result.idleTimedOut }
            : {}),
          durationMs: result.durationMs,
          ...(hangDiagnostic ? { hangDiagnostic } : {}),
          exitCode: result.exitCode,
          stdout,
          stderr,
          payloadBase: {
            ok,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            timedOut: result.timedOut,
            ...(result.idleTimedOut ? { idleTimedOut: true } : {}),
            blocked: Boolean(result.blocked),
            sandbox: result.sandbox,
            stdout,
            stderr,
            ...(hangDiagnostic ? { hangDiagnostic } : {}),
            ...(result.watchdogReason
              ? { watchdogReason: result.watchdogReason }
              : {}),
            ...(result.processCleanup
              ? { processCleanup: result.processCleanup }
              : {}),
          },
          verificationSummary: ok
            ? `Command passed (exit ${result.exitCode ?? 0})`
            : result.blocked
              ? `Command blocked: ${combined.slice(0, 500)}`
              : result.idleTimedOut
                ? "Command idle-timed out (subprocess watchdog)"
                : result.timedOut
                  ? "Command timed out (subprocess watchdog)"
                  : `Command failed (exit ${result.exitCode})`,
        });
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
      return finalize({
        ok,
        combined,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        ...(hangDiagnostic ? { hangDiagnostic } : {}),
        exitCode: result.exitCode,
        stdout,
        stderr,
        payloadBase: {
          ok,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          blocked: Boolean(result.blocked),
          sandbox: result.sandbox,
          stdout,
          stderr,
          ...(hangDiagnostic ? { hangDiagnostic } : {}),
        },
        verificationSummary: ok
          ? `Command passed (exit ${result.exitCode ?? 0})`
          : result.blocked
            ? `Command blocked: ${combined.slice(0, 500)}`
            : `Command failed (exit ${result.exitCode})`,
      });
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
