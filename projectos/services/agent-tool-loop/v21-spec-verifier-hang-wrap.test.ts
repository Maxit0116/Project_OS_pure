/**
 * Path C V21 — hang-diagnostics bash -c wrap + Independent Clean-Context
 * SPEC/Contract Verifier + structured breaker/verifier telemetry.
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  looksLikeForegroundLongLivedServer,
  withForegroundServerTimeout,
} from "../harness/hang-diagnostics.js";
import { emptyTaxonomyCounts } from "../../evals/grader.js";
import { telemetryFromToolLoopResult } from "../../evals/telemetry.js";
import { evalTaskToCodingTrajectory } from "../../evals/trajectory-persist.js";
import type { EvalReport, EvalTaskReport } from "../../evals/types.js";
import { runAgentToolLoop } from "./loop-engine.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "./types.js";
import type { VerificationReport } from "./verifier/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(prefix = "pos-v21-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  return root;
}

class ScriptedModel implements AgentToolLoopModel {
  private readonly responses: AgentModelTurnResponse[];
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];

  constructor(responses: AgentModelTurnResponse[]) {
    this.responses = responses;
  }

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    const next = this.responses[this.index];
    this.index += 1;
    if (!next) return { output: "done", finishReason: "stop" };
    return next;
  }
}

function policyForRoot() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src", "."],
    }),
    allowedReadPaths: ["src", "."],
  };
}

describe("V21 hang-diagnostics foreground timeout wrap", () => {
  it("does not wrap cd && node --check server.mjs", () => {
    const cmd = "cd /tmp && node --check server.mjs";
    expect(looksLikeForegroundLongLivedServer(cmd)).toBe(false);
    expect(withForegroundServerTimeout(cmd)).toBe(cmd);
  });

  it("wraps cd && node server.mjs with timeout bash -c", () => {
    const cmd = "cd /tmp && node server.mjs";
    expect(looksLikeForegroundLongLivedServer(cmd)).toBe(true);
    expect(withForegroundServerTimeout(cmd, 8)).toBe(
      "timeout 8s bash -c 'cd /tmp && node server.mjs'",
    );
  });
});

describe("V21 SPEC/contract verifier in the tool loop", () => {
  it("catches nextCursor off-by-one, injects 1-shot repair, never loops >1×", async () => {
    const root = tempWorkspace();
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src/server.mjs"),
      "export const nextCursor = 'item-04';\n",
      "utf8",
    );

    let specCalls = 0;
    const testlessReport = (): VerificationReport => ({
      passed: true,
      testsSkipped: true,
      typecheckErrors: [],
      testFailures: [],
      diffSummary: {
        changedFiles: ["src/server.mjs"],
        unifiedDiff:
          "+const nextCursor = items.at(-1)?.id === 'item-03' ? 'item-04' : items.at(-1)?.id;\n",
        truncated: false,
        source: "workspace_fallback",
      },
      durationMs: 5,
      notes: ["js syntax check: node --check"],
    });

    const model = new ScriptedModel([
      {
        output: "edit cursor",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/server.mjs",
              contents: "export const nextCursor = 'item-04';\n",
            },
          },
        ],
      },
      // First finish → DiffVerifier green (testless) → SPEC FAIL → repair.
      { output: "done (wrong cursor)", finishReason: "stop" },
      // After SPEC repair: fix + finish. SPEC must NOT run again.
      {
        output: "fix cursor",
        toolCalls: [
          {
            id: "e2",
            name: "write_file",
            arguments: {
              path: "src/server.mjs",
              contents: "export const nextCursor = 'item-03';\n",
            },
          },
        ],
      },
      { output: "fixed and verified", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v21-spec",
      userPrompt:
        'Fix pagination: nextCursor for the first page (limit=3) must be "item-03" (last item id), not "item-04".',
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 8, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        runTests: false,
        cleanContextCritic: false,
        specVerifier: true,
        runVerification: async () => testlessReport(),
        specReviewer: async () => {
          specCalls += 1;
          return {
            verdict: "fail",
            violations: [
              'page-1 — key "nextCursor": expected "item-03", got "item-04"',
            ],
            durationMs: 1,
          };
        },
      },
    });

    expect(result.status).toBe("completed");
    // At most one SPEC review even though the agent finished twice.
    expect(specCalls).toBe(1);
    expect(result.specVerifier).toEqual({
      checks: 1,
      catches: 1,
      repairs: 1,
    });

    const repairMsg = model.requests.find((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          /SPEC\/contract verifier FAIL/i.test(m.content) &&
          /nextCursor.*item-03.*item-04/i.test(m.content),
      ),
    );
    expect(repairMsg).toBeDefined();

    // Telemetry propagates into EvalRunTrace shape.
    const tel = telemetryFromToolLoopResult(result);
    expect(tel.specVerifier).toEqual({
      checks: 1,
      catches: 1,
      repairs: 1,
    });

    const taskReport: EvalTaskReport = {
      taskId: "hard-eng-fullstack-sse-drain",
      name: "sse",
      prompt: "fix nextCursor",
      category: "bugfix",
      passed: true,
      failureTaxonomy: null,
      reasons: [],
      turns: result.turns.length,
      durationMs: result.durationMs,
      changedPaths: ["src/server.mjs"],
      stopReason: result.stopReason,
      telemetry: tel,
    };
    const report: EvalReport = {
      schemaVersion: 2,
      generatedAt: new Date().toISOString(),
      runnerId: "v21-test",
      total: 1,
      passed: 1,
      failed: 0,
      passAt1: 1,
      passAtK: 1,
      passAtKValue: 1,
      totalTurns: taskReport.turns,
      totalDurationMs: taskReport.durationMs,
      avgTurns: taskReport.turns,
      avgDurationMs: taskReport.durationMs,
      failureTaxonomyCounts: emptyTaxonomyCounts(),
      tasks: [taskReport],
    };
    const traj = evalTaskToCodingTrajectory({
      report,
      task: taskReport,
      suite: "hard-engineering",
      model: "test",
      index: 0,
    });
    expect(traj.specVerifier).toEqual({
      checks: 1,
      catches: 1,
      repairs: 1,
    });
    expect(traj.verifierSummary).toMatch(/specVerifier/);
  });

  it("skips SPEC verifier when DiffVerifier already ran unit tests", async () => {
    const root = tempWorkspace();
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    let specCalls = 0;
    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/a.ts",
              contents: "export const a = 2;\n",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v21-skip-tests",
      userPrompt: "Bump a.",
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 6, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        specVerifier: true,
        runVerification: async () => ({
          passed: true,
          testsSkipped: false, // unit tests ran
          typecheckErrors: [],
          testFailures: [],
          diffSummary: {
            changedFiles: ["src/a.ts"],
            unifiedDiff: "+export const a = 2;\n",
            truncated: false,
            source: "workspace_fallback",
          },
          durationMs: 8,
        }),
        specReviewer: async () => {
          specCalls += 1;
          return { verdict: "fail", violations: ["should not run"], durationMs: 1 };
        },
      },
    });

    expect(result.status).toBe("completed");
    expect(specCalls).toBe(0);
    expect(result.specVerifier?.checks ?? 0).toBe(0);
  });

  it("records deadEndBreakerTriggers / behavioralNudges telemetry fields", async () => {
    const root = tempWorkspace();
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src/server.mjs"),
      "import http from 'node:http';\nhttp.createServer().listen(0);\n",
      "utf8",
    );

    const model = new ScriptedModel([
      {
        output: "edit server",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/server.mjs",
              contents:
                "import http from 'node:http';\n" +
                "http.createServer((req,res)=>{res.end('ok')}).listen(0);\n",
            },
          },
        ],
      },
      { output: "done after syntax", finishReason: "stop" },
      {
        output: "runtime probe",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: {
              command:
                "node -e \"fetch('http://127.0.0.1:9/api/events').catch(()=>{})\"",
            },
          },
        ],
      },
      { output: "verified", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v21-telemetry",
      userPrompt: "Fix SSE server",
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      // Isolate behavioral-nudge telemetry from X6/X7 RuntimeVerifier boot.
      capabilityBridge: false,
      cleanContextMidRunCritic: false,
      budget: { maxTurns: 8, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        runTests: false,
        // Disable SPEC so this test isolates behavioral nudge telemetry.
        specVerifier: false,
        runVerification: async () => ({
          passed: true,
          behavioralIncomplete: true,
          testsSkipped: true,
          typecheckErrors: [],
          testFailures: [],
          diffSummary: {
            changedFiles: ["src/server.mjs"],
            unifiedDiff: "+sse\n",
            truncated: false,
            source: "workspace_fallback",
          },
          durationMs: 4,
          notes: ["behavioral verification incomplete"],
        }),
      },
    });

    expect(result.status).toBe("completed");
    expect(result.behavioralNudges).toBe(1);
    expect(result.deadEndBreakerTriggers).toBeDefined();

    const tel = telemetryFromToolLoopResult(result);
    expect(tel.behavioralNudges).toBe(1);
    expect(tel.deadEndBreakerTriggers).toBeDefined();
  });
});
