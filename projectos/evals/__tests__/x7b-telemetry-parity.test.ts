/**
 * X7-B — Telemetry & trajectory parity:
 * - failure-miner bashMutationEdits matches A/B scorecard source field
 * - multi-lang trajectories persist toolCalls summaries
 * - cleanContextCriticTriggers persists/renders with ?? 0 fallback
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { CodingTrajectoryRecord } from "../../services/harness/trajectory-store.js";
import {
  cleanContextCriticTriggersOf,
  compareAbReports,
  renderAbCompareMarkdown,
} from "../ab-compare.js";
import {
  commitReplayGradesToEvalTraces,
  summarizeCommitReplayToolCalls,
} from "../multi-lang-commit-replay/index.js";
import type { CommitReplayGradeResult } from "../multi-lang-commit-replay/types.js";
import {
  extractV30SignalsFromTrajectory,
  formatFailureMinerMarkdown,
  mineFailurePatterns,
} from "../failure-miner.js";
import { emptyTaxonomyCounts } from "../grader.js";
import { buildReport, renderMarkdownReport } from "../report.js";
import {
  evalTaskToCodingTrajectory,
  saveEvalReportTrajectories,
  summarizeToolCallArgs,
} from "../trajectory-persist.js";
import type {
  EvalReport,
  EvalTaskReport,
  EvalToolCallTrace,
} from "../types.js";
import { V30_TOOL_OUTPUT_MARKERS } from "../telemetry.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    try {
      disposers.pop()?.();
    } catch {
      // ignore
    }
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  disposers.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
}

function stubTask(
  overrides: Partial<EvalTaskReport> & Pick<EvalTaskReport, "taskId" | "passed">,
): EvalTaskReport {
  return {
    name: overrides.taskId,
    prompt: "fix",
    category: "bugfix",
    failureTaxonomy: overrides.passed ? null : "incomplete_plan",
    reasons: overrides.passed ? [] : ["failed"],
    turns: 1,
    durationMs: 10,
    changedPaths: overrides.changedPaths ?? ["src/a.ts"],
    stopReason: "completed",
    ...overrides,
  };
}

function stubReport(
  tasks: EvalTaskReport[],
  runnerId = "candidate",
): EvalReport {
  return buildReport({
    runnerId,
    tasks: tasks.map((t) => ({
      id: t.taskId,
      name: t.name,
      category: t.category,
      prompt: t.prompt,
      grading: {},
    })),
    grades: tasks,
    generatedAt: "2027-01-01T00:00:00.000Z",
  });
}

function trajectoryRecord(
  overrides: Partial<CodingTrajectoryRecord> &
    Pick<CodingTrajectoryRecord, "trajectoryId" | "taskId" | "passed">,
): CodingTrajectoryRecord {
  return {
    timestamp: "2027-01-01T00:00:00.000Z",
    suite: "core",
    runner: "deepseek",
    model: "deepseek-chat",
    stopReason: "completed",
    turns: 1,
    durationMs: 10,
    tokens: { input: 1, output: 1, cachedInput: 0, subagentTokens: 0, effectiveTokens: 2 },
    toolCalls: [],
    changedPaths: ["src/a.ts"],
    ...overrides,
  };
}

function writeJsonl(dir: string, records: CodingTrajectoryRecord[]): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "trajectories.jsonl"),
    `${records.map((r) => JSON.stringify(r)).join("\n")}\n`,
    "utf8",
  );
}

describe("X7-B bashMutationEdits scorecard ↔ failure-miner parity", () => {
  it("persists structured bashMutationEdits onto trajectories and miner matches scorecard", () => {
    const tasks = [
      stubTask({
        taskId: "t1",
        passed: false,
        telemetry: { bashMutationEdits: 11, testHangKills: 0 },
      }),
      stubTask({
        taskId: "t2",
        passed: true,
        telemetry: { bashMutationEdits: 7, testHangKills: 1 },
      }),
    ];
    const report = stubReport(tasks);
    expect(report.telemetryTotals?.bashMutationEdits).toBe(18);

    const dir = tempDir("x7b-bash-parity-");
    const saved = saveEvalReportTrajectories({
      dir,
      report,
      suite: "core",
      traces: tasks.map((t) => {
        const trace = {
          taskId: t.taskId,
          turns: 1,
          durationMs: 10,
          toolCalls: [
            {
              name: "bash",
              ok: true as const,
              args: { command: "sed -i s/a/b/ src/a.ts" },
              path: "src/a.ts",
              // Marker under-count trap: only one marker line despite structured edits.
              outputPreview: `${V30_TOOL_OUTPUT_MARKERS.bashMutation} src/a.ts`,
            },
          ],
          filesWritten: ["src/a.ts"],
        };
        return t.telemetry
          ? { ...trace, telemetry: t.telemetry }
          : trace;
      }),
    });
    expect(saved.saved).toBe(2);

    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(jsonl[0]?.bashMutationEdits).toBe(11);
    expect(jsonl[1]?.bashMutationEdits).toBe(7);

    const mined = mineFailurePatterns(dir);
    // Must match A/B scorecard total (18), not marker under-count (2).
    expect(mined.v30.bashMutationEdits).toBe(18);
    expect(formatFailureMinerMarkdown(mined)).toContain("bashMutationEdits=18");
  });

  it("reads nested telemetry.bashMutationEdits (same scorecard source field)", () => {
    const record = trajectoryRecord({
      trajectoryId: "nested",
      taskId: "t-nested",
      passed: false,
      toolCalls: [
        {
          turn: 1,
          name: "bash",
          argsSummary: "{}",
          ok: true,
          durationMs: 1,
          outputPreview: `${V30_TOOL_OUTPUT_MARKERS.bashMutation} once`,
        },
      ],
    });
    Object.assign(record, {
      telemetry: { bashMutationEdits: 18, testHangKills: 0 },
    });
    const signals = extractV30SignalsFromTrajectory(record);
    expect(signals.bashMutationEdits).toBe(18);
    expect(signals.cleanContextCriticTriggers).toBe(0);
  });
});

describe("X7-B multi-lang toolCalls trajectory persistence", () => {
  it("summarizes path/command safely and maps grades → traces with toolCalls", () => {
    const calls: EvalToolCallTrace[] = [
      {
        name: "bash",
        ok: true,
        args: {
          command: "python -c " + "print('x')\n".repeat(40),
        },
      },
      {
        name: "edit_file",
        ok: true,
        path: "src/main.py",
        args: { path: "src/main.py", content: "x".repeat(500) },
      },
    ];
    const summarized = summarizeCommitReplayToolCalls(calls);
    expect(summarized).toHaveLength(2);
    expect(summarized[0]?.name).toBe("bash");
    expect(summarized[0]?.args?.command).toBeTypeOf("string");
    expect(String(summarized[0]?.args?.command).length).toBeLessThanOrEqual(160);
    expect(summarized[1]?.path).toBe("src/main.py");
    expect(summarized[1]?.args).not.toHaveProperty("content");

    const argsSummary = summarizeToolCallArgs(summarized[0]!);
    expect(argsSummary).toContain("command");
    expect(argsSummary.length).toBeLessThanOrEqual(240);

    const grade = {
      fixtureId: "typescript-invoice-total",
      language: "typescript",
      passed: true,
      skipped: false,
      reasons: [],
      verify: {
        ok: true,
        skipped: false,
        exitCode: 0,
        stdout: "",
        stderr: "",
        durationMs: 5,
        command: "npm",
        args: ["test"],
      },
      baselineFailed: true,
      trace: {
        fixtureId: "typescript-invoice-total",
        durationMs: 20,
        filesWritten: ["src/invoice.ts"],
        turns: 2,
        toolCalls: calls,
        telemetry: { inputTokens: 10, outputTokens: 4, bashMutationEdits: 2 },
      },
    } satisfies CommitReplayGradeResult;

    const traces = commitReplayGradesToEvalTraces([grade]);
    expect(traces[0]?.toolCalls.length).toBe(2);
    expect(traces[0]?.toolCalls[0]?.name).toBe("bash");
    expect(traces[0]?.taskId).toBe("typescript-invoice-total");

    const report = stubReport([
      stubTask({
        taskId: "typescript-invoice-total",
        passed: true,
        changedPaths: ["src/invoice.ts"],
        telemetry: { inputTokens: 10, outputTokens: 4, bashMutationEdits: 2 },
      }),
    ]);
    const dir = tempDir("x7b-multilang-toolcalls-");
    saveEvalReportTrajectories({
      dir,
      report,
      traces,
      suite: "multi-lang-commit-replay",
    });
    const row = JSON.parse(
      readFileSync(join(dir, "trajectories.jsonl"), "utf8").trim().split("\n")[0]!,
    ) as { toolCalls: unknown[]; bashMutationEdits?: number };
    expect(row.toolCalls).toHaveLength(2);
    expect(row.bashMutationEdits).toBe(2);
  });
});

describe("X7-B cleanContextCriticTriggers persist/render", () => {
  it("aggregates, persists, renders in scorecards + failure-miner with ?? 0", () => {
    const tasks = [
      stubTask({
        taskId: "c1",
        passed: true,
        telemetry: { cleanContextCriticTriggers: 3 },
      }),
      stubTask({
        taskId: "c2",
        passed: false,
        telemetry: { cleanContextCriticTriggers: 0 },
      }),
    ];
    const candidate = stubReport(tasks, "deepseek");
    const baseline = stubReport(
      [
        stubTask({ taskId: "c1", passed: true }),
        stubTask({ taskId: "c2", passed: false }),
      ],
      "deepseek-baseline",
    );

    expect(candidate.telemetryTotals?.cleanContextCriticTriggers).toBe(3);
    expect(cleanContextCriticTriggersOf(baseline)).toBe(0);
    expect(cleanContextCriticTriggersOf(candidate)).toBe(3);

    const md = renderMarkdownReport(candidate);
    expect(md).toContain("cleanContextCriticTriggers=3");

    const ab = compareAbReports(baseline, candidate);
    expect(ab.headline.cleanContextCriticTriggers.baseline).toBe(0);
    expect(ab.headline.cleanContextCriticTriggers.candidate).toBe(3);
    expect(ab.headline.cleanContextCriticTriggers.delta).toBe(3);
    expect(renderAbCompareMarkdown(ab)).toContain("cleanContextCriticTriggers");

    const traj = evalTaskToCodingTrajectory({
      report: candidate,
      task: tasks[0]!,
      suite: "core",
      index: 0,
    });
    expect(traj.cleanContextCriticTriggers).toBe(3);

    const dir = tempDir("x7b-critic-");
    writeJsonl(dir, [
      trajectoryRecord({
        trajectoryId: "crit",
        taskId: "c1",
        passed: true,
      }),
    ]);
    // Nested telemetry bag (scorecard source) + missing top-level.
    const raw = JSON.parse(
      readFileSync(join(dir, "trajectories.jsonl"), "utf8").trim(),
    ) as Record<string, unknown>;
    raw.telemetry = { cleanContextCriticTriggers: 5 };
    writeFileSync(join(dir, "trajectories.jsonl"), `${JSON.stringify(raw)}\n`);
    const mined = mineFailurePatterns(dir);
    expect(mined.v30.cleanContextCriticTriggers ?? 0).toBe(5);
    expect(formatFailureMinerMarkdown(mined)).toContain(
      "cleanContextCriticTriggers=5",
    );
  });

  it("defaults cleanContextCriticTriggers to 0 when absent (pre-X7-A)", () => {
    const record = trajectoryRecord({
      trajectoryId: "pre",
      taskId: "t",
      passed: false,
    });
    expect(extractV30SignalsFromTrajectory(record).cleanContextCriticTriggers).toBe(
      0,
    );
    const empty = stubReport([stubTask({ taskId: "t", passed: true })], "r");
    expect(empty.failureTaxonomyCounts).toEqual(emptyTaxonomyCounts());
    expect(cleanContextCriticTriggersOf(empty)).toBe(0);
  });
});
