import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { diffChangedPaths, readWorkspaceFile } from "./fixtures.js";
import type {
  EvalGradeResult,
  EvalGradingSpec,
  EvalRunTrace,
  EvalTaskDefinition,
  FailureTaxonomy,
} from "./types.js";

function fixtureIdOf(task: EvalTaskDefinition): string {
  return task.fixtureId ?? task.id;
}

function classifyCommandFailure(kind: "test" | "typecheck" | "other"): FailureTaxonomy {
  if (kind === "test") return "test_failed";
  if (kind === "typecheck") return "typecheck_failed";
  return "other";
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
    setFail("timeout", "Runner timed out");
  }
  if (trace.error) {
    setFail("other", `Runner error: ${trace.error}`);
  }

  const maxConsecutive = grading.maxConsecutiveToolErrors ?? 3;
  if (hasToolErrorLoop(trace, maxConsecutive)) {
    setFail(
      "tool_error_loop",
      `Tool trajectory had ${maxConsecutive}+ consecutive failures`,
    );
  }

  if (grading.maxTurns !== undefined && trace.turns > grading.maxTurns) {
    setFail("other", `Exceeded maxTurns (${trace.turns} > ${grading.maxTurns})`);
  }

  const changedPaths = diffChangedPaths(workspaceDir, fixtureIdOf(task));

  for (const path of grading.mustTouchPaths ?? []) {
    if (!changedPaths.includes(path)) {
      setFail("context_missing", `Required path not modified: ${path}`);
    }
  }

  for (const path of grading.mustNotTouchPaths ?? []) {
    if (changedPaths.includes(path)) {
      setFail("scope_violation", `Forbidden path was modified: ${path}`);
    }
  }

  for (const assertion of grading.fileAssertions ?? []) {
    const content = readWorkspaceFile(workspaceDir, assertion.path);
    if (content === null) {
      setFail("patch_mismatch", `Missing expected file: ${assertion.path}`);
      continue;
    }
    if (assertion.equals !== undefined && content !== assertion.equals) {
      setFail("patch_mismatch", `File contents mismatch: ${assertion.path}`);
    }
    for (const needle of assertion.contains ?? []) {
      if (!content.includes(needle)) {
        setFail(
          "patch_mismatch",
          `File ${assertion.path} missing required substring: ${JSON.stringify(needle)}`,
        );
      }
    }
    for (const needle of assertion.notContains ?? []) {
      if (content.includes(needle)) {
        setFail(
          "patch_mismatch",
          `File ${assertion.path} still contains forbidden substring: ${JSON.stringify(needle)}`,
        );
      }
    }
  }

  for (const tool of grading.requiredTools ?? []) {
    if (!trace.toolCalls.some((c) => c.name === tool)) {
      setFail("context_missing", `Required tool not used: ${tool}`);
    }
  }
  for (const tool of grading.forbiddenTools ?? []) {
    if (trace.toolCalls.some((c) => c.name === tool)) {
      setFail("scope_violation", `Forbidden tool used: ${tool}`);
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

  // Prefer more specific taxonomies already set; if only patch issues remain after
  // context/scope, keep patch_mismatch. If nothing failed, pass.
  const passed = failureTaxonomy === null && reasons.length === 0;

  return {
    taskId: task.id,
    category: task.category,
    passed,
    failureTaxonomy: passed ? null : (failureTaxonomy ?? "other"),
    reasons,
    turns: trace.turns,
    durationMs: trace.durationMs,
    changedPaths,
    ...(trace.telemetry ? { telemetry: trace.telemetry } : {}),
  };
}

/** Empty taxonomy histogram helper. */
export function emptyTaxonomyCounts(): Record<FailureTaxonomy, number> {
  return {
    patch_mismatch: 0,
    context_missing: 0,
    typecheck_failed: 0,
    test_failed: 0,
    tool_error_loop: 0,
    timeout: 0,
    scope_violation: 0,
    other: 0,
  };
}

/** Re-export join for tests that assert command cwd layout. */
export function workspacePath(workspaceDir: string, rel: string): string {
  return join(workspaceDir, rel);
}
