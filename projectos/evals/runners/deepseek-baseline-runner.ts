/**
 * V13-2 — `--runner deepseek-baseline`
 *
 * Honest DeepSeek **raw** harness for A/B measurement against Path C upgrades.
 * Same `deepseek-chat` model, same golden 6 tools, same workspace + grader —
 * with Path C features explicitly disabled:
 *
 * - `postEditVerifier`: off
 * - `bestOfN`: 1 (no worktree escalation)
 * - `contextCompactor`: false (no KV-cache micro-compactor)
 * - `edit_file`: strict exact-match only (no fuzzy-indent / closest-3 hints)
 * - `bash`: no auto `--test-timeout=15000` / no hang-diagnostic attachment
 * - no Explore / subagent delegation
 * - no explore-to-edit coding-discipline nudges
 * - no `explore_codebase` (enableExploreSubagent: false)
 * - no zero-diff finish gate (zeroDiffFinishGate: false)
 * - no model tiering (tieredModels: false)
 */
import { readFileSync } from "node:fs";

import {
  applyWorkspacePatch,
  findExactMatches,
  normalizeNewlines,
  resolveEditFileHunks,
  type AgentToolDefinition,
  type PatchHunk,
} from "../../services/agent-tool-loop/index.js";
import {
  assertWorkspaceRelative,
  resolveWorkspaceFile,
} from "../../services/agent-tool-loop/path-safety.js";
import {
  evaluateCodingToolCall,
  policyErrorContent,
} from "../../services/agent-tool-loop/policy.js";
import {
  loadShellSandboxConfig,
  runSandboxedCommand,
} from "../../services/harness/index.js";
import type { EvalAgentRunner } from "../types.js";
import {
  createDeepSeekEvalRunner,
  resolveDeepSeekPathCOptions,
  type DeepSeekEvalRunnerOptions,
} from "./deepseek-runner.js";
import {
  DEFAULT_DEEPSEEK_MODEL,
  resolveDeepSeekConfig,
} from "./openai-compatible-model.js";

/** Frozen profile used by tests + A/B scorecards. */
export const DEEPSEEK_BASELINE_PROFILE = {
  id: "deepseek-baseline",
  model: DEFAULT_DEEPSEEK_MODEL,
  toolProfile: "golden" as const,
  tools: [
    "read_file",
    "edit_file",
    "write_file",
    "glob",
    "grep",
    "bash",
  ] as const,
  postEditVerifier: false,
  bestOfN: 1 as const,
  contextCompactor: false,
  codingDiscipline: false,
  delegation: false,
  exactMatchEditFile: true,
  fuzzyIndentFallback: false,
  closestLineWindowHints: false,
  bashAutoTestTimeout: false,
  bashHangDiagnostics: false,
  exploreSubagentDelegation: false,
  enableExploreSubagent: false,
  zeroDiffFinishGate: false,
  tieredModels: false,
} as const;

export type DeepSeekBaselineEvalRunnerOptions = Omit<
  DeepSeekEvalRunnerOptions,
  "rawBaseline" | "bestOfN" | "id"
> & {
  id?: string;
};

function toPatchHunk(hunk: {
  old_string: string;
  new_string: string;
  replace_all?: boolean;
}): PatchHunk {
  return {
    oldText: hunk.old_string,
    newText: hunk.new_string,
    ...(hunk.replace_all === true ? { replaceAll: true } : {}),
  };
}

/**
 * Preflight: every hunk must have a unique (or replace_all) **exact** match.
 * Never falls back to fuzzy-indent and never emits closest-3 line windows.
 */
export function assertExactOnlyHunks(
  fileText: string,
  hunks: readonly PatchHunk[],
): { ok: true } | { ok: false; error: string } {
  let haystack = normalizeNewlines(fileText);
  for (let i = 0; i < hunks.length; i += 1) {
    const hunk = hunks[i]!;
    const matches = findExactMatches(haystack, hunk.oldText);
    if (matches.length === 0) {
      return {
        ok: false,
        error:
          `edit_file exact-match only: hunk[${i}] oldText not found exactly ` +
          `(fuzzy-indent / closest-line hints disabled in deepseek-baseline)`,
      };
    }
    if (!hunk.replaceAll && matches.length !== 1) {
      return {
        ok: false,
        error:
          `edit_file exact-match only: hunk[${i}] oldText matched ` +
          `${matches.length} times (ambiguous; set replace_all or narrow oldText)`,
      };
    }
    // Advance haystack so subsequent hunks see prior exact replacements.
    if (hunk.replaceAll) {
      haystack = haystack.split(normalizeNewlines(hunk.oldText)).join(
        normalizeNewlines(hunk.newText),
      );
    } else {
      const m = matches[0]!;
      haystack =
        haystack.slice(0, m.start) +
        normalizeNewlines(hunk.newText) +
        haystack.slice(m.end);
    }
  }
  return { ok: true };
}

/** Baseline `edit_file`: exact substring match only. */
export function createBaselineExactEditFileTool(): AgentToolDefinition {
  return {
    name: "edit_file",
    description:
      "Precision Search/Replace edit (STRICT exact match only — no fuzzy " +
      "indent fallback, no nearby-line hints). Supports single or multi-hunk edits.",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative path" },
        old_string: {
          type: "string",
          description: "Exact text to find (must be unique unless replace_all)",
        },
        new_string: { type: "string", description: "Replacement text" },
        replace_all: { type: "boolean", description: "Replace every occurrence" },
        hunks: {
          type: "array",
          description:
            "Multi-hunk edits (exclusive with top-level old/new_string)",
          items: {
            type: "object",
            properties: {
              old_string: { type: "string" },
              new_string: { type: "string" },
              replace_all: { type: "boolean" },
              oldText: { type: "string" },
              newText: { type: "string" },
              replaceAll: { type: "boolean" },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    async execute(args, ctx) {
      const rawPath = typeof args.path === "string" ? args.path : "";
      let relativePath: string;
      try {
        relativePath = assertWorkspaceRelative(rawPath);
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content: error instanceof Error ? error.message : String(error),
        };
      }

      const decision = evaluateCodingToolCall(
        { tool: "apply_diff", path: relativePath },
        ctx.policy,
        { rules: ctx.permissionRules },
      );
      if (decision.decision !== "allow") {
        return {
          ok: false,
          isError: true,
          content: policyErrorContent(decision),
          data: { decision: decision.decision, reason: decision.reason },
        };
      }

      const resolved = resolveEditFileHunks(args);
      if (!resolved.ok) {
        return { ok: false, isError: true, content: resolved.error };
      }
      const patchHunks = resolved.hunks.map(toPatchHunk);

      let beforeText = "";
      try {
        beforeText = readFileSync(
          resolveWorkspaceFile(ctx.workspaceRoot, relativePath),
          "utf8",
        );
      } catch (error) {
        return {
          ok: false,
          isError: true,
          content:
            error instanceof Error
              ? error.message
              : `Cannot read '${relativePath}' for exact-match edit`,
        };
      }

      const exact = assertExactOnlyHunks(beforeText, patchHunks);
      if (!exact.ok) {
        return {
          ok: false,
          isError: true,
          content: exact.error,
          data: {
            ok: false,
            path: relativePath,
            matchMode: "exact",
            exactOnly: true,
          },
        };
      }

      // Exact preflight passed → applyWorkspacePatch hits the exact tier first.
      const result = await applyWorkspacePatch({
        workspaceRoot: ctx.workspaceRoot,
        projectId: ctx.projectId,
        runId: ctx.runId,
        nodeId: ctx.nodeId,
        projectOSRoot: ctx.projectOSRoot,
        path: relativePath,
        hunks: patchHunks,
      });

      if (!result.ok) {
        // Strip any closest-window payload — baseline never surfaces them.
        return {
          ok: false,
          isError: true,
          content: result.content,
          data: {
            ok: false,
            path: relativePath,
            matchMode: "exact",
            exactOnly: true,
          },
          ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
        };
      }

      const summary = {
        ok: true as const,
        path: relativePath,
        hunksApplied: patchHunks.length,
        changed: Boolean(result.fileDiff),
        matchMode: "exact" as const,
        exactOnly: true,
        ...(result.diffPreview ? { diffPreview: result.diffPreview } : {}),
        ...(result.fileDiff
          ? {
              beforeSha256: result.fileDiff.beforeSha256,
              afterSha256: result.fileDiff.afterSha256,
              backupId: result.fileDiff.backupId,
              unifiedDiff: result.fileDiff.diff,
            }
          : { message: "No content change" }),
      };
      return {
        ok: true,
        content: JSON.stringify(summary, null, 2),
        data: summary,
        ...(result.fileDiff ? { fileDiffs: [result.fileDiff] } : {}),
      };
    },
  };
}

const DEFAULT_SHELL = process.platform === "win32" ? "cmd.exe" : "/bin/bash";

function resolveShellBinary(): string {
  const fromEnv = process.env.SHELL?.trim();
  if (fromEnv) return fromEnv;
  return DEFAULT_SHELL;
}

function shellArgv(command: string): { command: string; args: string[] } {
  if (process.platform === "win32") {
    return { command: resolveShellBinary(), args: ["/d", "/s", "/c", command] };
  }
  // V26: non-login `-c` so `/etc/profile` cannot wipe sandbox PATH (`tsc`).
  return { command: resolveShellBinary(), args: ["-c", command] };
}

/**
 * Baseline `bash`: sandboxed shell **without** auto `--test-timeout=15000`
 * injection and **without** `analyzeCommandTimeout` hang diagnostics.
 */
export function createBaselineRawBashTool(): AgentToolDefinition {
  return {
    name: "bash",
    description:
      "Run a shell command in the workspace (tests, git, tsc, npm, …). " +
      "Raw baseline: no auto --test-timeout injection, no hang diagnostics.",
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
      const command =
        typeof args.command === "string" ? args.command.trim() : "";
      if (!command) {
        return { ok: false, isError: true, content: "command is required" };
      }
      const timeoutMs =
        typeof args.timeoutMs === "number" && args.timeoutMs >= 100
          ? Math.min(args.timeoutMs, 300_000)
          : 60_000;
      const cwd =
        typeof args.cwd === "string" && args.cwd.trim()
          ? args.cwd.trim()
          : undefined;
      const argv = shellArgv(command);
      const config = loadShellSandboxConfig(ctx.workspaceRoot);
      const result = await runSandboxedCommand({
        command: {
          command: argv.command,
          args: argv.args,
          timeoutMs,
          ...(cwd ? { cwd } : {}),
        },
        cwd: ctx.workspaceRoot,
        config,
        approvalResolved: Boolean(ctx.sandboxApprovalResolved),
        ...(ctx.signal ? { signal: ctx.signal } : {}),
        ...(ctx.extraReadOnlyBinDirs && ctx.extraReadOnlyBinDirs.length > 0
          ? { extraReadOnlyBinDirs: ctx.extraReadOnlyBinDirs }
          : {}),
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
        // Explicitly absent: hangDiagnostic / auto --test-timeout
        baselineRawBash: true,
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
              : result.timedOut
                ? "Command timed out"
                : `Command failed (exit ${result.exitCode})`,
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          stdout,
          stderr,
        },
      };
    },
  };
}

export function createDeepSeekBaselineTools(): AgentToolDefinition[] {
  return [createBaselineExactEditFileTool(), createBaselineRawBashTool()];
}

/**
 * Live DeepSeek raw-baseline runner (`--runner deepseek-baseline`).
 */
export function createDeepSeekBaselineEvalRunner(
  options: DeepSeekBaselineEvalRunnerOptions = {},
): EvalAgentRunner {
  const model =
    options.model?.trim() ||
    resolveDeepSeekConfig().model ||
    DEFAULT_DEEPSEEK_MODEL;
  const runner = createDeepSeekEvalRunner({
    ...options,
    id: options.id ?? DEEPSEEK_BASELINE_PROFILE.id,
    model,
    rawBaseline: true,
    bestOfN: 1,
    postEditVerifier: false,
    contextCompactor: false,
    codingDiscipline: false,
    delegation: false,
    // CRITICAL: keep A/B honest — never enable Path C V14-1/V14-2 gates here.
    enableExploreSubagent: false,
    zeroDiffFinishGate: false,
    tieredModels: false,
    tools: createDeepSeekBaselineTools(),
  });
  return runner;
}

/** Config snapshot for unit tests / scorecard headers. */
export function describeDeepSeekBaselineConfig(
  options: DeepSeekBaselineEvalRunnerOptions = {},
): Omit<typeof DEEPSEEK_BASELINE_PROFILE, "model"> & {
  resolvedPathC: ReturnType<typeof resolveDeepSeekPathCOptions>;
  model: string;
} {
  const resolvedPathC = resolveDeepSeekPathCOptions({
    ...options,
    rawBaseline: true,
    bestOfN: 1,
  });
  return {
    ...DEEPSEEK_BASELINE_PROFILE,
    resolvedPathC,
    model:
      options.model?.trim() ||
      resolveDeepSeekConfig().model ||
      DEFAULT_DEEPSEEK_MODEL,
  };
}
