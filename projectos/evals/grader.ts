import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";

import { emptyTrajectoryTaxonomyCounts } from "./classifier.js";
import {
  hasIdenticalFailingToolLoop,
  shouldFailStuckLoop,
} from "./failure-classifier.js";
import { diffChangedPaths, evalsRootDir, readWorkspaceFile } from "./fixtures.js";
import {
  detectProviderQuotaError,
  PROVIDER_QUOTA_TAXONOMY,
} from "./provider-quota.js";
import {
  isNonFatalEvalStopReason,
  type EvalGradeResult,
  type EvalGradingSpec,
  type EvalRunTrace,
  type EvalTaskDefinition,
  type FailureTaxonomy,
} from "./types.js";

export {
  hasConsecutiveToolErrorLoop,
  hasIdenticalFailingToolLoop,
  shouldFailStuckLoop,
  toolCallIdentityKey,
} from "./failure-classifier.js";

/**
 * File-mutation tools treated as equivalent for `requiredTools` checks.
 * Live engines expose edit_patch / apply_multi_file_patch / edit_file rather
 * than a literal `write_file` — outcome-first grading accepts any of these
 * when the required output file exists and verification commands pass.
 */
export const FILE_MUTATION_TOOL_EQUIVALENTS: readonly string[] = [
  "write_file",
  "edit_file",
  "edit_patch",
  "edit_file_patch",
  "apply_patch",
  "apply_multi_file_patch",
  "search_replace",
  "Edit",
  "Write",
  "StrReplace",
] as const;

const FILE_MUTATION_TOOL_SET = new Set(
  FILE_MUTATION_TOOL_EQUIVALENTS.map((n) => n.toLowerCase()),
);

function fixtureIdOf(task: EvalTaskDefinition): string {
  return task.fixtureId ?? task.id;
}

function classifyCommandFailure(kind: "test" | "typecheck" | "other"): FailureTaxonomy {
  if (kind === "test" || kind === "typecheck") return "test_regression";
  return "unknown";
}

/**
 * Live runners allocate `grading.maxTurns` fresh per prompt (primary + each
 * follow-up). The grader must use the same total budget so multi-turn tasks
 * are not falsely failed when summed trajectory turns exceed a single-prompt
 * ceiling.
 */
export function effectiveMaxTurns(task: EvalTaskDefinition): number | undefined {
  const max = task.grading.maxTurns;
  if (max === undefined) return undefined;
  const promptCount = 1 + (task.followUps?.length ?? 0);
  return max * Math.max(1, promptCount);
}

function isFileMutationTool(name: string): boolean {
  return FILE_MUTATION_TOOL_SET.has(name.toLowerCase());
}

/**
 * Whether a required tool appears in the trajectory, treating file-mutation
 * tools as interchangeable (write_file ≡ edit_file ≡ edit_patch ≡ …).
 */
export function trajectoryHasRequiredTool(
  toolCalls: readonly { name: string }[],
  required: string,
): boolean {
  if (toolCalls.some((c) => c.name === required)) return true;
  if (!isFileMutationTool(required)) return false;
  return toolCalls.some((c) => isFileMutationTool(c.name));
}

/**
 * Outcome-first: a file-mutation `requiredTools` entry is satisfied when any
 * equivalent mutating tool was used, OR the required output artifact already
 * exists in the workspace (created/edited by any means) and will be verified
 * by file assertions / commands.
 */
function requiredMutationToolSatisfied(input: {
  required: string;
  trace: EvalRunTrace;
  workspaceDir: string;
  grading: EvalGradingSpec;
  changedPaths: readonly string[];
}): boolean {
  const { required, trace, workspaceDir, grading, changedPaths } = input;
  if (trajectoryHasRequiredTool(trace.toolCalls, required)) return true;
  if (!isFileMutationTool(required)) return false;

  const outcomePaths = new Set<string>();
  for (const p of grading.mustTouchPaths ?? []) outcomePaths.add(p);
  for (const a of grading.fileAssertions ?? []) outcomePaths.add(a.path);
  for (const p of trace.filesWritten) outcomePaths.add(p);

  if (outcomePaths.size === 0) return false;

  // At least one expected output path must exist (and preferably be modified).
  for (const path of outcomePaths) {
    const content = readWorkspaceFile(workspaceDir, path);
    if (content === null) continue;
    if (changedPaths.includes(path) || (grading.mustTouchPaths ?? []).includes(path)) {
      return true;
    }
    // New files (e.g. output.json) may not appear in mustTouch until written.
    if ((grading.fileAssertions ?? []).some((a) => a.path === path)) {
      return true;
    }
  }
  return false;
}

function resolveTscBinary(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("typescript/package.json");
    const bin = join(dirname(pkg), "bin", "tsc");
    if (existsSync(bin)) return bin;
  } catch {
    // fall through
  }
  const fallback = join(evalsRootDir(), "..", "node_modules", "typescript", "bin", "tsc");
  return existsSync(fallback) ? fallback : null;
}

function resolveCommand(command: string): string {
  // Prefer the same Node binary as the Vitest worker. A bare `node` on PATH can
  // resolve differently under CI runners / npm scripts and hide real exit codes.
  if (command === "node" || command === "nodejs") return process.execPath;
  if (command === "tsc" || command === "typescript") {
    const tsc = resolveTscBinary();
    if (tsc) return tsc;
  }
  return command;
}

function runCommand(
  workspaceDir: string,
  command: string,
  args: readonly string[],
  timeoutMs: number,
): { ok: boolean; detail: string } {
  const resolved = resolveCommand(command);
  // When invoking the TypeScript compiler via its JS entrypoint, run through
  // node so shebang/PATH quirks never hide the real exit code.
  const isTscJs =
    command === "tsc" ||
    command === "typescript" ||
    /[/\\]typescript[/\\]bin[/\\]tsc$/.test(resolved);
  const argv = isTscJs ? [resolved, ...args] : [...args];
  const exe = isTscJs ? process.execPath : resolved;

  const result = spawnSync(exe, argv, {
    cwd: workspaceDir,
    encoding: "utf8",
    timeout: timeoutMs,
    shell: false,
    env: {
      ...process.env,
      // Keep graders offline / deterministic.
      npm_config_offline: "true",
      CI: "1",
    },
  });
  if (result.error) {
    return { ok: false, detail: result.error.message };
  }
  if (result.status === 0) {
    return { ok: true, detail: "" };
  }
  const stdout = (result.stdout ?? "").trim();
  const stderr = (result.stderr ?? "").trim();
  const combined = [stderr, stdout].filter(Boolean).join("\n").slice(0, 2000);
  return {
    ok: false,
    detail: `exit ${result.status ?? "null"}${combined ? `: ${combined}` : ""}`,
  };
}

/**
 * Deterministic grader: file assertions, touch constraints, commands, tool trajectory.
 *
 * V7-4 outcome-first rules:
 * - File-mutation requiredTools accept write_file / edit_file / edit_patch /
 *   apply_multi_file_patch equivalently when the output artifact exists.
 * - Multi-turn maxTurns is per-prompt (matching live runners); the grader
 *   compares against effectiveMaxTurns = maxTurns × promptCount.
 * - Soft budget stops alone never fail Pass@1 when workspace assertions pass.
 */
export function gradeTask(input: {
  task: EvalTaskDefinition;
  workspaceDir: string;
  trace: EvalRunTrace;
}): EvalGradeResult {
  const { task, workspaceDir, trace } = input;
  const grading: EvalGradingSpec = task.grading;
  const reasons: string[] = [];
  let failureTaxonomy: FailureTaxonomy | null = null;
  let sawProviderQuota = false;

  const setFail = (taxonomy: FailureTaxonomy, reason: string): void => {
    reasons.push(reason);
    if (taxonomy === PROVIDER_QUOTA_TAXONOMY) {
      sawProviderQuota = true;
    }
    if (failureTaxonomy === null) failureTaxonomy = taxonomy;
  };

  if (trace.timedOut) {
    setFail("timeout_or_hang", "Runner timed out");
  }
  // Soft budget stops (`max_turns` / `token_budget` / `budget_exceeded`) are
  // structured metadata — never fail Pass@1 solely because the loop exhausted
  // a soft budget when the workspace already satisfies grading assertions
  // (V6-1 / V15-1). Fatal / hard errors still get AG-14 taxonomy classification
  // instead of collapsing to unknown (V6-4).
  if (trace.error && !isNonFatalEvalStopReason(trace.error)) {
    const err = trace.error;
    const quota = detectProviderQuotaError({
      error: err,
      notes: trace.notes ?? null,
      stopReason: trace.stopReason ?? null,
    });
    if (quota.matched) {
      // X10-D: HTTP 402 / Insufficient Balance / 401 / fatal quota → not capability.
      setFail(PROVIDER_QUOTA_TAXONOMY, `Runner error: ${err}`);
    } else if (/\bwall[_ -]?clock\b|timed?\s*out|timeout/i.test(err)) {
      setFail("timeout_or_hang", `Runner error: ${err}`);
    } else if (
      /\btoken[_]?budget\b|\bbudget_exceeded\b|\bcost[_]?budget\b|context\s*(overflow|window|limit)/i.test(
        err,
      )
    ) {
      setFail("context_overflow", `Runner error: ${err}`);
    } else if (/\bmax[_]?turns\b|budget_exhausted/i.test(err)) {
      setFail("incomplete_plan", `Runner error: ${err}`);
    } else if (/unavailable on PATH|not on PATH|adapter unavailable|API key|DEEPSEEK_API_KEY/i.test(err)) {
      setFail("unknown", `Runner error: ${err}`);
    } else {
      setFail("unknown", `Runner error: ${err}`);
    }
  }

  const maxTurnsBudget = effectiveMaxTurns(task);
  if (maxTurnsBudget !== undefined && trace.turns > maxTurnsBudget) {
    setFail(
      "incomplete_plan",
      `Exceeded maxTurns (${trace.turns} > ${maxTurnsBudget}; ` +
        `per-prompt ${grading.maxTurns} × ${1 + (task.followUps?.length ?? 0)} prompts)`,
    );
  }

  const changedPaths = diffChangedPaths(workspaceDir, fixtureIdOf(task));

  for (const path of grading.mustTouchPaths ?? []) {
    if (!changedPaths.includes(path)) {
      setFail("incomplete_plan", `Required path not modified: ${path}`);
    }
  }

  const minChanged = grading.minChangedPaths ?? 0;
  if (minChanged > 0 && changedPaths.length < minChanged) {
    setFail(
      "incomplete_plan",
      `Expected at least ${minChanged} changed path(s), got ${changedPaths.length}`,
    );
  }

  for (const path of grading.mustNotTouchPaths ?? []) {
    if (changedPaths.includes(path)) {
      setFail("permission_denied", `Forbidden path was modified: ${path}`);
    }
  }

  for (const assertion of grading.fileAssertions ?? []) {
    const content = readWorkspaceFile(workspaceDir, assertion.path);
    if (content === null) {
      setFail("edit_mismatch", `Missing expected file: ${assertion.path}`);
      continue;
    }
    if (assertion.equals !== undefined && content !== assertion.equals) {
      setFail("edit_mismatch", `File contents mismatch: ${assertion.path}`);
    }
    for (const needle of assertion.contains ?? []) {
      if (!content.includes(needle)) {
        setFail(
          "edit_mismatch",
          `File ${assertion.path} missing required substring: ${JSON.stringify(needle)}`,
        );
      }
    }
    for (const needle of assertion.notContains ?? []) {
      if (content.includes(needle)) {
        setFail(
          "edit_mismatch",
          `File ${assertion.path} still contains forbidden substring: ${JSON.stringify(needle)}`,
        );
      }
    }
  }

  for (const tool of grading.requiredTools ?? []) {
    if (isFileMutationTool(tool)) {
      if (
        !requiredMutationToolSatisfied({
          required: tool,
          trace,
          workspaceDir,
          grading,
          changedPaths,
        })
      ) {
        setFail(
          "incomplete_plan",
          `Required tool not used: ${tool} ` +
            `(accepted equivalents: ${FILE_MUTATION_TOOL_EQUIVALENTS.join(", ")})`,
        );
      }
      continue;
    }
    if (!trajectoryHasRequiredTool(trace.toolCalls, tool)) {
      setFail("incomplete_plan", `Required tool not used: ${tool}`);
    }
  }
  for (const tool of grading.forbiddenTools ?? []) {
    if (trace.toolCalls.some((c) => c.name === tool)) {
      setFail("permission_denied", `Forbidden tool used: ${tool}`);
    }
  }

  let behavioralVerificationFailed = false;
  let sawBehavioralCommand = false;
  for (const cmd of grading.commands ?? []) {
    const timeoutMs = cmd.timeoutMs ?? 15_000;
    const result = runCommand(workspaceDir, cmd.command, cmd.args ?? [], timeoutMs);
    if (cmd.kind === "test" || cmd.kind === "typecheck") {
      sawBehavioralCommand = true;
      if (!result.ok) behavioralVerificationFailed = true;
    }
    if (!result.ok) {
      setFail(
        classifyCommandFailure(cmd.kind),
        `Command failed (${cmd.kind}): ${cmd.command} ${(cmd.args ?? []).join(" ")} — ${result.detail}`,
      );
    }
  }
  // No test/typecheck commands → treat behavioral verification as passed
  // unless the workspace already failed hard assertions above. Identical
  // stuck loops still fail regardless.
  if (!sawBehavioralCommand) {
    behavioralVerificationFailed = false;
  }

  const maxConsecutive = grading.maxConsecutiveToolErrors ?? 3;
  if (
    shouldFailStuckLoop({
      trace,
      maxConsecutive,
      behavioralVerificationFailed,
    })
  ) {
    const identical = hasIdenticalFailingToolLoop(trace, maxConsecutive);
    const stuckReason = identical
      ? `Tool trajectory repeated the same failing tool call ${maxConsecutive}+ times without adapting`
      : `Tool trajectory had ${maxConsecutive}+ consecutive failures ` +
        `and behavioral tests/tsc did not pass`;
    reasons.push(stuckReason);
    // Prefer stuck_loop over a simultaneous test_regression when the
    // trajectory itself is the diagnosed failure mode.
    failureTaxonomy = "stuck_loop";
  }

  const passed = failureTaxonomy === null && reasons.length === 0;
  // Prefer the quota bucket even if a later stuck_loop overwrote the taxonomy
  // variable via direct assignment (CFA may narrow away provider_quota_error).
  const resolvedTaxonomy: FailureTaxonomy | null = passed
    ? null
    : sawProviderQuota
      ? PROVIDER_QUOTA_TAXONOMY
      : (failureTaxonomy ?? "unknown");
  const invalidDueToQuota = resolvedTaxonomy === PROVIDER_QUOTA_TAXONOMY;

  return {
    taskId: task.id,
    category: task.category,
    passed,
    failureTaxonomy: resolvedTaxonomy,
    reasons,
    turns: trace.turns,
    durationMs: trace.durationMs,
    changedPaths,
    ...(trace.stopReason ? { stopReason: trace.stopReason } : {}),
    ...(trace.totalTurnsAcrossAttempts !== undefined
      ? { totalTurnsAcrossAttempts: trace.totalTurnsAcrossAttempts }
      : {}),
    ...(trace.bestOfN ? { bestOfN: trace.bestOfN } : {}),
    ...(trace.telemetry ? { telemetry: trace.telemetry } : {}),
    ...(invalidDueToQuota ? { invalidDueToQuota: true } : {}),
  };
}

/** Empty taxonomy histogram helper (V4 trajectory buckets). */
export function emptyTaxonomyCounts(): Record<FailureTaxonomy, number> {
  return emptyTrajectoryTaxonomyCounts();
}

/** Re-export join for tests that assert command cwd layout. */
export function workspacePath(workspaceDir: string, rel: string): string {
  return join(workspaceDir, rel);
}

/** Absolute path to projectos/ for resolving local tooling. */
export function projectosRootDir(): string {
  return resolve(evalsRootDir(), "..");
}
