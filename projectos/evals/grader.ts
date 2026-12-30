import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { emptyTrajectoryTaxonomyCounts } from "./classifier.js";
import { diffChangedPaths, readWorkspaceFile } from "./fixtures.js";
import {
  isNonFatalEvalStopReason,
  type EvalGradeResult,
  type EvalGradingSpec,
  type EvalRunTrace,
  type EvalTaskDefinition,
  type FailureTaxonomy,
} from "./types.js";

function fixtureIdOf(task: EvalTaskDefinition): string {
  return task.fixtureId ?? task.id;
}

function classifyCommandFailure(kind: "test" | "typecheck" | "other"): FailureTaxonomy {
  if (kind === "test" || kind === "typecheck") return "test_regression";
  return "unknown";
}

function hasToolErrorLoop(
  trace: EvalRunTrace,
  maxConsecutive: number,
): boolean {
  let streak = 0;
  for (const call of trace.toolCalls) {
    if (!call.ok) {
      streak += 1;
      if (streak >= maxConsecutive) return true;
    } else {
      streak = 0;
    }
  }
  return false;
}

function resolveCommand(command: string): string {
  // Prefer the same Node binary as the Vitest worker. A bare `node` on PATH can
  // resolve differently under CI runners / npm scripts and hide real exit codes.
  if (command === "node" || command === "nodejs") return process.execPath;
  return command;
}

function runCommand(
  workspaceDir: string,
  command: string,
  args: readonly string[],
  timeoutMs: number,
): { ok: boolean; detail: string } {
  const result = spawnSync(resolveCommand(command), [...args], {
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

  const setFail = (taxonomy: FailureTaxonomy, reason: string): void => {
    reasons.push(reason);
    if (failureTaxonomy === null) failureTaxonomy = taxonomy;
  };

  if (trace.timedOut) {
    setFail("timeout_or_hang", "Runner timed out");
  }
  // Soft budget stops (`max_turns` / `token_budget`) are structured metadata —
  // never fail Pass@1 solely because the loop exhausted a soft budget when the
  // workspace already satisfies grading assertions (V6-1). Fatal / hard errors
  // still get AG-14 taxonomy classification instead of collapsing to unknown (V6-4).
  if (trace.error && !isNonFatalEvalStopReason(trace.error)) {
    const err = trace.error;
    if (/\bwall[_ -]?clock\b|timed?\s*out|timeout/i.test(err)) {
      setFail("timeout_or_hang", `Runner error: ${err}`);
    } else if (/\btoken[_]?budget\b|\bcost[_]?budget\b|context\s*(overflow|window|limit)/i.test(err)) {
      setFail("context_overflow", `Runner error: ${err}`);
    } else if (/\bmax[_]?turns\b|budget_exhausted/i.test(err)) {
      setFail("incomplete_plan", `Runner error: ${err}`);
    } else if (/unavailable on PATH|not on PATH|adapter unavailable|API key|DEEPSEEK_API_KEY/i.test(err)) {
      setFail("unknown", `Runner error: ${err}`);
    } else {
      setFail("unknown", `Runner error: ${err}`);
    }
  }

  const maxConsecutive = grading.maxConsecutiveToolErrors ?? 3;
  if (hasToolErrorLoop(trace, maxConsecutive)) {
    setFail(
      "stuck_loop",
      `Tool trajectory had ${maxConsecutive}+ consecutive failures`,
    );
  }

  if (grading.maxTurns !== undefined && trace.turns > grading.maxTurns) {
    setFail("incomplete_plan", `Exceeded maxTurns (${trace.turns} > ${grading.maxTurns})`);
  }

  const changedPaths = diffChangedPaths(workspaceDir, fixtureIdOf(task));

  for (const path of grading.mustTouchPaths ?? []) {
    if (!changedPaths.includes(path)) {
      setFail("incomplete_plan", `Required path not modified: ${path}`);
    }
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
    if (!trace.toolCalls.some((c) => c.name === tool)) {
      setFail("incomplete_plan", `Required tool not used: ${tool}`);
    }
  }
  for (const tool of grading.forbiddenTools ?? []) {
    if (trace.toolCalls.some((c) => c.name === tool)) {
      setFail("permission_denied", `Forbidden tool used: ${tool}`);
    }
  }

  for (const cmd of grading.commands ?? []) {
    const timeoutMs = cmd.timeoutMs ?? 15_000;
    const result = runCommand(workspaceDir, cmd.command, cmd.args ?? [], timeoutMs);
    if (!result.ok) {
      setFail(
        classifyCommandFailure(cmd.kind),
        `Command failed (${cmd.kind}): ${cmd.command} ${(cmd.args ?? []).join(" ")} — ${result.detail}`,
      );
    }
  }

  const passed = failureTaxonomy === null && reasons.length === 0;

  return {
    taskId: task.id,
    category: task.category,
    passed,
    failureTaxonomy: passed ? null : (failureTaxonomy ?? "unknown"),
    reasons,
    turns: trace.turns,
    durationMs: trace.durationMs,
    changedPaths,
    ...(trace.telemetry ? { telemetry: trace.telemetry } : {}),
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
