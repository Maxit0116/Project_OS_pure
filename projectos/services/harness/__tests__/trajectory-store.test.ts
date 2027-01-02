/**
 * Path C V15-3 — Trajectory Store unit coverage.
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

import {
  REDACTED_SECRET_PLACEHOLDER,
  TrajectoryStore,
  redactTrajectorySecrets,
  type CodingTrajectoryRecord,
} from "../trajectory-store.js";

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

function baseRecord(
  overrides: Partial<CodingTrajectoryRecord> = {},
): CodingTrajectoryRecord {
  return {
    trajectoryId: "traj-001",
    timestamp: "2026-12-31T00:00:00.000Z",
    taskId: "feature-multifile-api",
    suite: "core",
    runner: "deepseek",
    model: "deepseek-chat",
    passed: false,
    stopReason: "max_turns",
    turns: 8,
    durationMs: 12_000,
    tokens: {
      input: 4_000,
      output: 800,
      cachedInput: 1_200,
      subagentTokens: 300,
      effectiveTokens: 3_900,
    },
    toolCalls: [
      {
        turn: 1,
        name: "read_file",
        argsSummary: '{"path":"src/index.ts"}',
        ok: true,
        durationMs: 12,
        outputPreview: "export function main() {}",
      },
    ],
    changedPaths: [],
    failureClass: "incomplete_plan",
    errorSummary: "Stopped without writing files",
    ...overrides,
  };
}

describe("redactTrajectorySecrets (V15-3)", () => {
  it("redacts Bearer, sk-, key_, xai-, Authorization, env keys, AWS, and GitHub tokens", () => {
    const nested = {
      headers: {
        Authorization: "Bearer sk-test-fake-0000",
      },
      env: "DEEPSEEK_API_KEY=sk-test-fake-0000 GROK_BUILD_API_KEY=xai-test-fake-0000 CURSOR_API_KEY=key_test_fake_0000",
      aws: "AKIAIOSFODNN7EXAMPLE paired with AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      github: "gho_abcdefghijklmnopqrstuvwxyz0123456789AB github_pat_abcdefghijklmnopqrstuvwxyz0123456789ABCD",
      note: "Authorization: Bearer abcdefghijklmnop",
    };

    const redacted = redactTrajectorySecrets(nested);
    const serialized = JSON.stringify(redacted);

    expect(serialized).not.toContain("sk-test-fake-0000");
    expect(serialized).not.toContain("xai-test-fake-0000");
    expect(serialized).not.toContain("key_test_fake_0000");
    expect(serialized).not.toContain("Bearer sk-");
    expect(serialized).not.toContain("Bearer abcdefghijklmnop");
    expect(serialized).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(serialized).not.toContain("wJalrXUtnFEMI");
    expect(serialized).not.toContain("gho_abcdefghijklmnopqrstuvwxyz0123456789AB");
    expect(serialized).not.toContain("github_pat_abcdefghijklmnopqrstuvwxyz0123456789ABCD");
    expect(serialized).toContain(REDACTED_SECRET_PLACEHOLDER);
  });

  it("scrubs secrets inside nested tool args and output previews", () => {
    const record = baseRecord({
      toolCalls: [
        {
          turn: 2,
          name: "bash",
          argsSummary:
            'echo $DEEPSEEK_API_KEY; export CURSOR_API_KEY=key_test_fake_nested',
          ok: false,
          durationMs: 40,
          outputPreview:
            "Authorization: Bearer sk-test-fake-nested-output xai-test-fake-out",
        },
      ],
      errorSummary: "GROK_BUILD_API_KEY=xai-test-fake-error leaked",
    });

    const redacted = redactTrajectorySecrets(record);
    const blob = JSON.stringify(redacted);

    expect(blob).not.toMatch(/sk-test-fake/);
    expect(blob).not.toMatch(/key_test_fake/);
    expect(blob).not.toMatch(/xai-test-fake/);
    expect(blob).not.toContain("GROK_BUILD_API_KEY=xai-");
    expect(redacted.toolCalls[0]?.argsSummary).toContain(
      REDACTED_SECRET_PLACEHOLDER,
    );
    expect(redacted.toolCalls[0]?.outputPreview).toContain(
      REDACTED_SECRET_PLACEHOLDER,
    );
    expect(redacted.errorSummary).toContain(REDACTED_SECRET_PLACEHOLDER);
  });
});

describe("TrajectoryStore save/load (V15-3)", () => {
  it("round-trips through JSONL + per-run JSON with secrets scrubbed on disk", () => {
    const dir = tempDir("traj-store-");
    const store = new TrajectoryStore({ dir });
    const saved = store.save(
      baseRecord({
        trajectoryId: "traj-roundtrip",
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: "Authorization: Bearer sk-test-fake-0000",
            ok: true,
            durationMs: 5,
            outputPreview: "DEEPSEEK_API_KEY=sk-test-fake-0000",
          },
        ],
        errorSummary: "CURSOR_API_KEY=key_test_fake_0000",
      }),
    );

    expect(saved.toolCalls[0]?.argsSummary).toContain(REDACTED_SECRET_PLACEHOLDER);
    expect(saved.errorSummary).toContain(REDACTED_SECRET_PLACEHOLDER);

    const jsonl = readFileSync(store.jsonlPath(), "utf8");
    const runJson = readFileSync(store.runJsonPath("traj-roundtrip"), "utf8");
    expect(jsonl).not.toContain("sk-test-fake-0000");
    expect(jsonl).not.toContain("key_test_fake_0000");
    expect(runJson).not.toContain("sk-test-fake-0000");
    expect(runJson).not.toContain("key_test_fake_0000");

    const loaded = TrajectoryStore.loadAll(dir);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.trajectoryId).toBe("traj-roundtrip");
    expect(loaded[0]?.tokens.cachedInput).toBe(1_200);
    expect(loaded[0]?.toolCalls[0]?.name).toBe("bash");
    expect(JSON.stringify(loaded[0])).not.toContain("sk-test-fake-0000");
  });

  it("V26: round-trips rollbackBackend with deadEndRollbacks", () => {
    const dir = tempDir("traj-store-v26-");
    const store = new TrajectoryStore({ dir });
    store.save(
      baseRecord({
        trajectoryId: "traj-rollback-backend",
        deadEndRollbacks: 1,
        rollbackBackend: "git",
      }),
    );
    const loaded = TrajectoryStore.loadAll(dir);
    expect(loaded[0]?.deadEndRollbacks).toBe(1);
    expect(loaded[0]?.rollbackBackend).toBe("git");
    const jsonl = readFileSync(store.jsonlPath(), "utf8");
    expect(jsonl).toContain('"rollbackBackend":"git"');
  });

  it("V29: round-trips rollbackDiagnosisUsed + diagnostic surface counts", () => {
    const dir = tempDir("traj-store-v29-");
    const store = new TrajectoryStore({ dir });
    store.save(
      baseRecord({
        trajectoryId: "traj-v29-diagnostics",
        rollbackDiagnosisUsed: true,
        crossFileDiagnosticsSurfaced: 4,
        importCycleDiagnosticsSurfaced: 2,
      }),
    );
    const loaded = TrajectoryStore.loadAll(dir);
    expect(loaded[0]?.rollbackDiagnosisUsed).toBe(true);
    expect(loaded[0]?.crossFileDiagnosticsSurfaced).toBe(4);
    expect(loaded[0]?.importCycleDiagnosticsSurfaced).toBe(2);
    const jsonl = readFileSync(store.jsonlPath(), "utf8");
    expect(jsonl).toContain('"rollbackDiagnosisUsed":true');
    expect(jsonl).toContain('"crossFileDiagnosticsSurfaced":4');
    expect(jsonl).toContain('"importCycleDiagnosticsSurfaced":2');
  });
});

describe("TrajectoryStore.analyzeFailures (V15-3)", () => {
  it("clusters by failureClass × stopReason and reports zero-diff / budget rates", () => {
    const store = new TrajectoryStore({ dir: tempDir("traj-analyze-") });
    const records: CodingTrajectoryRecord[] = [
      baseRecord({
        trajectoryId: "a",
        taskId: "t1",
        passed: false,
        stopReason: "max_turns",
        failureClass: "incomplete_plan",
        changedPaths: [],
      }),
      baseRecord({
        trajectoryId: "b",
        taskId: "t2",
        passed: false,
        stopReason: "max_turns",
        failureClass: "incomplete_plan",
        changedPaths: ["src/a.ts"],
      }),
      baseRecord({
        trajectoryId: "c",
        taskId: "t3",
        passed: false,
        stopReason: "token_budget",
        failureClass: "context_overflow",
        changedPaths: [],
      }),
      baseRecord({
        trajectoryId: "d",
        taskId: "t4",
        passed: false,
        stopReason: "wall_clock",
        failureClass: "timeout_or_hang",
        changedPaths: ["src/b.ts"],
      }),
      baseRecord({
        trajectoryId: "e",
        taskId: "t5",
        passed: true,
        stopReason: "completed",
        failureClass: undefined,
        changedPaths: ["src/ok.ts"],
        errorSummary: undefined,
      }),
    ];

    const analysis = store.analyzeFailures(records);
    expect(analysis.totalRecords).toBe(5);
    expect(analysis.passedCount).toBe(1);
    expect(analysis.failedCount).toBe(4);
    expect(analysis.clusters[0]?.failureClass).toBe("incomplete_plan");
    expect(analysis.clusters[0]?.stopReason).toBe("max_turns");
    expect(analysis.clusters[0]?.count).toBe(2);
    expect(analysis.topHotspots[0]?.key).toBe("incomplete_plan×max_turns");
    expect(analysis.topHotspots[0]?.share).toBeCloseTo(0.5);

    // 2 of 4 failed have zero changed paths
    expect(analysis.zeroDiffRate).toBeCloseTo(0.5);
    // max_turns + token_budget + wall_clock = 4/4
    expect(analysis.budgetExhaustionRate).toBeCloseTo(1);
    expect(analysis.markdownReport).toContain("Trajectory self-improvement report");
    expect(analysis.markdownReport).toContain("incomplete_plan×max_turns");
    expect(analysis.markdownReport).toContain("Zero-diff rate");
  });
});

describe("TrajectoryStore.exportRegressionFixtures (V15-3)", () => {
  it("exports regression-case.json only for failed records", () => {
    const store = new TrajectoryStore({ dir: tempDir("traj-export-store-") });
    const outDir = tempDir("traj-export-out-");
    const records: CodingTrajectoryRecord[] = [
      baseRecord({
        trajectoryId: "fail-1",
        taskId: "bug-zero-diff",
        passed: false,
        stopReason: "completed",
        failureClass: "edit_mismatch",
        changedPaths: [],
        errorSummary: "verifier saw Authorization: Bearer sk-test-fake-0000",
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: "echo Bearer sk-test-fake-0000",
            ok: true,
            durationMs: 3,
            outputPreview: "ok",
          },
        ],
      }),
      baseRecord({
        trajectoryId: "pass-1",
        taskId: "feature-ok",
        passed: true,
        stopReason: "completed",
        changedPaths: ["src/ok.ts"],
        failureClass: undefined,
      }),
    ];

    const exported = store.exportRegressionFixtures(records, outDir);
    expect(exported).toHaveLength(1);
    expect(exported[0]?.sourceTrajectoryId).toBe("fail-1");
    expect(exported[0]?.failureSignature.zeroDiff).toBe(true);
    expect(exported[0]?.expectedInvariant).toContain("must_produce_workspace_diff");
    expect(exported[0]?.sanitizedTraceSummary.toolCallNames).toEqual(["bash"]);

    const folders = readdirSync(outDir).filter((name) =>
      existsSync(join(outDir, name, "regression-case.json")),
    );
    expect(folders).toHaveLength(1);
    const caseJson = readFileSync(
      join(outDir, folders[0]!, "regression-case.json"),
      "utf8",
    );
    expect(caseJson).not.toContain("sk-test-fake-0000");
    expect(caseJson).toContain(REDACTED_SECRET_PLACEHOLDER);
    expect(caseJson).toContain('"schemaVersion": 1');
    expect(folders.some((name) => name.includes("pass-1"))).toBe(false);
  });
});
