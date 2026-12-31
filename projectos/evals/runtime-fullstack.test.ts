/**
 * V14-3 / V16 Path C — runtime full-stack verifier suite regression.
 *
 * Unpatched fixtures must fail live runRuntimeVerification 6/6;
 * gold/mock overlays must pass 6/6 with zero leaked server processes.
 */
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyExpectedOverlay,
  createMockReferenceRunner,
  gradeTask,
  materializeFixture,
  runEvalSuite,
  RUNTIME_FULLSTACK_EVAL_TASKS,
} from "./index.js";
import {
  buildRuntimeFullstackSpec,
  type RuntimeFullstackTaskId,
} from "./suites/runtime-fullstack/index.js";
import {
  formatRuntimeVerificationDiagnostic,
  runRuntimeVerification,
} from "../services/harness/runtime-verifier.js";

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function trackMaterialize(fixtureId: string): string {
  const { workspaceDir, dispose } = materializeFixture(fixtureId);
  disposers.push(dispose);
  return workspaceDir;
}

async function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(true));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(false));
    });
  });
}

const TRACE = {
  turns: 1,
  durationMs: 1,
  toolCalls: [{ name: "edit_patch", ok: true }],
  filesWritten: ["server.mjs"] as string[],
};

describe("V14-3/V16 runtime-fullstack live HTTP suite", () => {
  it("catalog has exactly 6 runtime-fullstack tasks", () => {
    expect(RUNTIME_FULLSTACK_EVAL_TASKS).toHaveLength(6);
  });

  it("unpatched fixtures fail live runRuntimeVerification 6/6", async () => {
    const ports: number[] = [];
    for (const task of RUNTIME_FULLSTACK_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      const spec = buildRuntimeFullstackSpec(
        task.id as RuntimeFullstackTaskId,
        workspaceDir,
      );
      const result = await runRuntimeVerification(spec);
      expect(
        result.passed,
        `${task.id} should fail unpatched\n${formatRuntimeVerificationDiagnostic(result)}`,
      ).toBe(false);
      if (result.port) ports.push(result.port);
    }
    await new Promise((r) => setTimeout(r, 700));
    for (const port of ports) {
      expect(await portInUse(port), `leaked listener on ${port}`).toBe(false);
    }
  }, 90_000);

  it("gold overlays pass live runRuntimeVerification 6/6 with cleanup", async () => {
    const ports: number[] = [];
    for (const task of RUNTIME_FULLSTACK_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      applyExpectedOverlay(workspaceDir, task.expectedId ?? task.id);
      const spec = buildRuntimeFullstackSpec(
        task.id as RuntimeFullstackTaskId,
        workspaceDir,
      );
      const result = await runRuntimeVerification(spec);
      expect(
        result.passed,
        `${task.id} gold should pass\n${formatRuntimeVerificationDiagnostic(result)}`,
      ).toBe(true);
      if (result.port) ports.push(result.port);
    }
    await new Promise((r) => setTimeout(r, 700));
    for (const port of ports) {
      expect(await portInUse(port), `leaked listener on ${port}`).toBe(false);
    }
  }, 90_000);

  it("grader: unpatched fail and gold pass via verify-cli command", () => {
    for (const task of RUNTIME_FULLSTACK_EVAL_TASKS) {
      const workspaceDir = trackMaterialize(task.fixtureId ?? task.id);
      const failGrade = gradeTask({
        task,
        workspaceDir,
        trace: { ...TRACE, taskId: task.id },
      });
      expect(failGrade.passed, `${task.id} unpatched grade`).toBe(false);

      applyExpectedOverlay(workspaceDir, task.expectedId ?? task.id);
      const passGrade = gradeTask({
        task,
        workspaceDir,
        trace: { ...TRACE, taskId: task.id },
      });
      expect(
        passGrade.passed,
        `${task.id} gold grade: ${passGrade.reasons.join("; ")}`,
      ).toBe(true);
    }
  }, 120_000);

  it("passes all 6 tasks with mock-reference runner", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: RUNTIME_FULLSTACK_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 180_000);
});
