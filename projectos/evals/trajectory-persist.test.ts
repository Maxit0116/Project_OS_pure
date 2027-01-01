/**
 * V15 consolidation — --save-trajectories bridge coverage.
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { buildReport, renderMarkdownReport } from "./report.js";
import {
  evalTaskToCodingTrajectory,
  saveEvalReportTrajectories,
} from "./trajectory-persist.js";
import type { EvalReport, EvalRunTrace, EvalTaskReport } from "./types.js";
import { telemetryFromToolLoopResult } from "./telemetry.js";
import type { AgentToolLoopResult } from "../services/agent-tool-loop/types.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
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

function taskReport(
  overrides: Partial<EvalTaskReport> = {},
): EvalTaskReport {
  return {
    taskId: "bugfix-typo-constant",
    name: "Fix typo",
    prompt: "Fix the typo",
    category: "bugfix",
    passed: false,
    failureTaxonomy: "incomplete_plan",
    reasons: ["No file changes"],
    turns: 3,
    durationMs: 1_200,
    changedPaths: [],
    stopReason: "max_turns",
    telemetry: {
      inputTokens: 1_000,
      outputTokens: 100,
      promptCacheHitTokens: 400,
      subagentTokens: 0,
      toolCalls: 2,
    },
    ...overrides,
  };
}

function reportOf(tasks: EvalTaskReport[]): EvalReport {
  return {
    schemaVersion: 2,
    generatedAt: "2026-12-31T00:00:00.000Z",
    runnerId: "deepseek",
    total: tasks.length,
    passed: tasks.filter((t) => t.passed).length,
    failed: tasks.filter((t) => !t.passed).length,
    passAt1: 0,
    passAtK: 0,
    passAtKValue: 1,
    totalTurns: tasks.reduce((s, t) => s + t.turns, 0),
    totalDurationMs: tasks.reduce((s, t) => s + t.durationMs, 0),
    avgTurns: 0,
    avgDurationMs: 0,
    failureTaxonomyCounts: {
      provider_quota_error: 0,
      context_overflow: 0,
      edit_mismatch: 0,
      stuck_loop: 0,
      test_regression: 0,
      permission_denied: 0,
      timeout_or_hang: 0,
      incomplete_plan: 1,
      unknown: 0,
    },
    tasks,
  };
}

describe("trajectory-persist (V15/V17 --save-trajectories)", () => {
  it("maps eval task + trace into a CodingTrajectoryRecord", () => {
    const task = taskReport();
    const trace: EvalRunTrace = {
      taskId: task.taskId,
      turns: 3,
      durationMs: 1_200,
      model: "deepseek-chat",
      toolCalls: [
        {
          name: "read_file",
          ok: true,
          path: "src/index.js",
          args: { path: "src/index.js" },
          durationMs: 12,
          outputPreview: "export function main() {}",
        },
        {
          name: "bash",
          ok: false,
          error: "DEEPSEEK_API_KEY=sk-test-fake-0000 exploded",
          args: { command: "echo $DEEPSEEK_API_KEY" },
          durationMs: 88,
          outputPreview: "DEEPSEEK_API_KEY=sk-test-fake-0000 exploded",
        },
      ],
      filesWritten: [],
      stopReason: "max_turns",
    };

    const record = evalTaskToCodingTrajectory({
      report: reportOf([task]),
      task,
      trace,
      suite: "core",
      // CLI --model omitted on purpose: V17 must prefer trace.model.
      model: null,
      index: 0,
    });

    expect(record.taskId).toBe("bugfix-typo-constant");
    expect(record.runner).toBe("deepseek");
    expect(record.suite).toBe("core");
    expect(record.model).toBe("deepseek-chat");
    expect(record.model).not.toBe("unknown");
    expect(record.stopReason).toBe("max_turns");
    expect(record.failureClass).toBe("incomplete_plan");
    expect(record.tokens.cachedInput).toBe(400);
    // KV-aware: (1000-400) + round(400*0.1) + 100 = 600+40+100 = 740
    expect(record.tokens.effectiveTokens).toBe(740);
    expect(record.toolCalls).toHaveLength(2);
    expect(record.toolCalls[0]?.name).toBe("read_file");
    expect(record.toolCalls[0]?.durationMs).toBe(12);
    expect(record.toolCalls[0]?.durationMs).toBeGreaterThan(0);
    expect(record.toolCalls[0]?.outputPreview).toContain("export function main");
    expect(record.toolCalls[1]?.durationMs).toBe(88);
    expect(record.toolCalls[1]?.outputPreview).toContain("[REDACTED]");
    expect(record.toolCalls[1]?.outputPreview).not.toContain("sk-test-fake-0000");
  });

  it("saves sanitized trajectories + analysis when dir is provided", () => {
    const dir = tempDir("traj-persist-");
    const task = taskReport();
    const report = reportOf([task]);
    const traces: EvalRunTrace[] = [
      {
        taskId: task.taskId,
        turns: 3,
        durationMs: 1_200,
        toolCalls: [
          {
            name: "bash",
            ok: false,
            error: "Authorization: Bearer sk-test-fake-0000",
            args: { command: "curl -H 'Authorization: Bearer sk-test-fake-0000'" },
          },
        ],
        filesWritten: [],
        stopReason: "max_turns",
      },
    ];

    const result = saveEvalReportTrajectories({
      dir,
      report,
      traces,
      suite: "core",
      model: "deepseek-chat",
    });

    expect(result.saved).toBe(1);
    expect(existsSync(join(dir, "trajectories.jsonl"))).toBe(true);
    expect(existsSync(join(dir, "self-improvement-report.md"))).toBe(true);
    expect(result.fixturesExported).toBe(1);
    expect(readdirSync(join(dir, "regression-fixtures")).length).toBe(1);

    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8");
    expect(jsonl).not.toContain("sk-test-fake-0000");
    expect(jsonl).toContain("[REDACTED]");
  });

  it("V26: persists rollbackBackend into trajectory records + verifier summary", () => {
    const dir = tempDir("traj-persist-v26-");
    const task = taskReport({
      telemetry: {
        inputTokens: 500,
        outputTokens: 40,
        toolCalls: 3,
        deadEndRollbacks: 1,
        rollbackBackend: "snapshot",
      },
    });
    const record = evalTaskToCodingTrajectory({
      report: reportOf([task]),
      task,
      suite: "core",
      model: "deepseek-chat",
      index: 0,
    });
    expect(record.deadEndRollbacks).toBe(1);
    expect(record.rollbackBackend).toBe("snapshot");
    expect(record.verifierSummary).toContain("rollbackBackend=snapshot");
    expect(record.verifierSummary).toContain("deadEndRollbacks=1");

    const saved = saveEvalReportTrajectories({
      dir,
      report: reportOf([task]),
      suite: "core",
      model: "deepseek-chat",
    });
    expect(saved.saved).toBe(1);
    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8");
    expect(jsonl).toContain('"rollbackBackend":"snapshot"');
    expect(jsonl).toContain('"deadEndRollbacks":1');
  });

  it("V26: wires rollbackBackend into telemetry + eval JSON/MD reports", () => {
    const tel = telemetryFromToolLoopResult({
      usage: { inputTokens: 10, outputTokens: 2, toolCalls: 1 },
      deadEndRollbacks: 1,
      rollbackBackend: "git",
    } as AgentToolLoopResult);
    expect(tel.deadEndRollbacks).toBe(1);
    expect(tel.rollbackBackend).toBe("git");

    const task = taskReport({
      passed: true,
      failureTaxonomy: null,
      reasons: [],
      telemetry: tel,
    });
    const report = buildReport({
      runnerId: "deepseek",
      tasks: [
        {
          id: task.taskId,
          name: task.name,
          prompt: task.prompt,
          category: task.category,
        } as never,
      ],
      grades: [task],
    });
    expect(report.telemetryTotals?.deadEndRollbacks).toBe(1);
    expect(report.telemetryTotals?.rollbackBackend).toBe("git");
    const md = renderMarkdownReport(report);
    expect(md).toContain("rollbackBackend=git");
  });

  it("V27.1: persists compactedToolOutputs & compactedCharsSaved cleanly", () => {
    const tel = telemetryFromToolLoopResult({
      usage: { inputTokens: 20, outputTokens: 4, toolCalls: 2 },
      compactedToolOutputs: 6,
      compactedCharsSaved: 12_500,
    } as AgentToolLoopResult);
    expect(tel.compactedToolOutputs).toBe(6);
    expect(tel.compactedCharsSaved).toBe(12_500);

    const dir = tempDir("traj-persist-v27-1-");
    const task = taskReport({
      passed: true,
      failureTaxonomy: null,
      reasons: [],
      telemetry: tel,
    });
    const record = evalTaskToCodingTrajectory({
      report: reportOf([task]),
      task,
      suite: "tier3-engineering",
      model: "deepseek-chat",
      index: 0,
    });
    expect(record.compactedToolOutputs).toBe(6);
    expect(record.compactedCharsSaved).toBe(12_500);
    expect(record.verifierSummary).toContain("compactedToolOutputs=6");
    expect(record.verifierSummary).toContain("compactedCharsSaved=12500");

    const saved = saveEvalReportTrajectories({
      dir,
      report: reportOf([task]),
      suite: "tier3-engineering",
      model: "deepseek-chat",
    });
    expect(saved.saved).toBe(1);
    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8");
    expect(jsonl).toContain('"compactedToolOutputs":6');
    expect(jsonl).toContain('"compactedCharsSaved":12500');

    const report = buildReport({
      runnerId: "deepseek",
      tasks: [
        {
          id: task.taskId,
          name: task.name,
          prompt: task.prompt,
          category: task.category,
        } as never,
      ],
      grades: [task],
    });
    expect(report.telemetryTotals?.compactedToolOutputs).toBe(6);
    expect(report.telemetryTotals?.compactedCharsSaved).toBe(12_500);
    const md = renderMarkdownReport(report);
    expect(md).toContain("compactedToolOutputs=6");
    expect(md).toContain("compactedCharsSaved=12500");
  });

  it("V29: serializes rollbackDiagnosisUsed + diagnostic surface counts", () => {
    const tel = telemetryFromToolLoopResult(
      {
        usage: { inputTokens: 30, outputTokens: 6, toolCalls: 4 },
        rollbackDiagnosisUsed: true,
        events: [
          {
            kind: "tool_result",
            turn: 1,
            callId: "c1",
            toolName: "edit_file",
            ok: true,
            durationMs: 12,
            content: "[TS Diagnostics]\nsrc/b.ts:1:1 TS2345: x",
            timestamp: "2026-12-31T00:00:00.000Z",
            data: {
              crossFileDiagnosticsSurfaced: 2,
              importCycleDiagnosticsSurfaced: 1,
            },
          },
          {
            kind: "tool_result",
            turn: 2,
            callId: "c2",
            toolName: "edit_file",
            ok: true,
            durationMs: 8,
            content: "edit_file ok",
            timestamp: "2026-12-31T00:00:01.000Z",
            data: {
              crossFileDiagnosticsSurfaced: 1,
            },
          },
        ],
      } as unknown as AgentToolLoopResult,
    );
    expect(tel.rollbackDiagnosisUsed).toBe(true);
    expect(tel.crossFileDiagnosticsSurfaced).toBe(3);
    expect(tel.importCycleDiagnosticsSurfaced).toBe(1);

    const dir = tempDir("traj-persist-v29-");
    const task = taskReport({
      passed: true,
      failureTaxonomy: null,
      reasons: [],
      telemetry: tel,
    });
    const record = evalTaskToCodingTrajectory({
      report: reportOf([task]),
      task,
      suite: "tier3-engineering",
      model: "deepseek-chat",
      index: 0,
    });
    expect(record.rollbackDiagnosisUsed).toBe(true);
    expect(record.crossFileDiagnosticsSurfaced).toBe(3);
    expect(record.importCycleDiagnosticsSurfaced).toBe(1);
    expect(record.verifierSummary).toContain("rollbackDiagnosisUsed=true");
    expect(record.verifierSummary).toContain("crossFileDiagnosticsSurfaced=3");
    expect(record.verifierSummary).toContain(
      "importCycleDiagnosticsSurfaced=1",
    );

    const saved = saveEvalReportTrajectories({
      dir,
      report: reportOf([task]),
      suite: "tier3-engineering",
      model: "deepseek-chat",
    });
    expect(saved.saved).toBe(1);
    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8");
    expect(jsonl).toContain('"rollbackDiagnosisUsed":true');
    expect(jsonl).toContain('"crossFileDiagnosticsSurfaced":3');
    expect(jsonl).toContain('"importCycleDiagnosticsSurfaced":1');

    const report = buildReport({
      runnerId: "deepseek",
      tasks: [
        {
          id: task.taskId,
          name: task.name,
          prompt: task.prompt,
          category: task.category,
        } as never,
      ],
      grades: [task],
    });
    expect(report.telemetryTotals?.rollbackDiagnosisUsed).toBe(1);
    expect(report.telemetryTotals?.crossFileDiagnosticsSurfaced).toBe(3);
    expect(report.telemetryTotals?.importCycleDiagnosticsSurfaced).toBe(1);
    const md = renderMarkdownReport(report);
    expect(md).toContain("rollbackDiagnosisUsed=1");
    expect(md).toContain("crossFileDiagnosticsSurfaced=3");
    expect(md).toContain("importCycleDiagnosticsSurfaced=1");
  });
});
