/**
 * Path C V23 — live RouteSignalState escalation + pre-exhaustion SPEC rescue.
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
  createHeterogeneousTieredProvider,
  createRouteSignalState,
  createTieredModelRouter,
} from "../harness/model-router.js";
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

function tempWorkspace(prefix = "pos-v23-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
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

class ScriptedModel implements AgentToolLoopModel {
  private readonly responses: AgentModelTurnResponse[];
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];
  readonly label: string;

  constructor(label: string, responses: AgentModelTurnResponse[]) {
    this.label = label;
    this.responses = responses;
  }

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    const next = this.responses[this.index];
    this.index += 1;
    if (!next) return { output: `${this.label}:done`, finishReason: "stop" };
    return next;
  }
}

function testlessReport(
  overrides: Partial<VerificationReport> = {},
): VerificationReport {
  return {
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
    durationMs: 4,
    notes: ["js syntax check: node --check"],
    ...overrides,
  };
}

describe("V23 live RouteSignalState ↔ heterogeneous router", () => {
  it("clean task stays 100% on fast (flagship.calls === 0)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.js"), "export const a = 1;\n", "utf8");

    const fast = new ScriptedModel("fast", [
      {
        output: "edit",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/a.js",
              contents: "export const a = 2;\n",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);
    const flagship = new ScriptedModel("flagship", []);
    const signals = createRouteSignalState();
    const router = createTieredModelRouter({
      fastModel: "fast",
      flagshipModel: "flagship",
    });
    const provider = createHeterogeneousTieredProvider({
      router,
      fast,
      flagship,
      resolveContext: () => ({
        deadEndBreakerTriggers: signals.deadEndBreakerTriggers,
        ...(signals.specVerifierCatch ? { specVerifierCatch: true } : {}),
        ...(signals.diffVerifierFailures > 0
          ? { diffVerifierFailures: signals.diffVerifierFailures }
          : {}),
      }),
    });

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v23-clean",
      userPrompt: "Bump a to 2.",
      model: provider,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      routeSignals: signals,
      budget: { maxTurns: 6, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        runTests: false,
        cleanContextCritic: false,
        specVerifier: false,
        runVerification: async () =>
          testlessReport({
            diffSummary: {
              changedFiles: ["src/a.js"],
              unifiedDiff: "+export const a = 2;\n",
              truncated: false,
              source: "workspace_fallback",
            },
          }),
      },
    });

    expect(result.status).toBe("completed");
    expect(router.getTierUsage().flagship.calls).toBe(0);
    expect(router.getTierUsage().fast.calls).toBeGreaterThan(0);
    expect(flagship.requests).toHaveLength(0);
  });

  it("DiffVerifier failure escalates the NEXT LLM call to flagship", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const fast = new ScriptedModel("fast", [
      {
        output: "edit",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/a.ts",
              contents: "export const a: number = 'nope';\n",
            },
          },
        ],
      },
      // After DiffVerifier FAIL repair → this response would be on flagship
      // if escalation works. Provide a stop so the loop can finish.
      { output: "repaired", finishReason: "stop" },
    ]);
    const flagship = new ScriptedModel("flagship", [
      { output: "flagship repair", finishReason: "stop" },
    ]);
    const signals = createRouteSignalState();
    const router = createTieredModelRouter({
      fastModel: "fast",
      flagshipModel: "flagship",
      maxFlagshipTurnsPerTask: 4,
    });
    const provider = createHeterogeneousTieredProvider({
      router,
      fast,
      flagship,
      resolveContext: () => ({
        deadEndBreakerTriggers: signals.deadEndBreakerTriggers,
        ...(signals.specVerifierCatch ? { specVerifierCatch: true } : {}),
        ...(signals.diffVerifierFailures > 0
          ? { diffVerifierFailures: signals.diffVerifierFailures }
          : {}),
        ...(signals.errorsOrRetries > 0 ? { hasErrorsOrRetries: true } : {}),
      }),
    });

    let verifyCalls = 0;
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v23-diff-esc",
      userPrompt: "Fix a.ts types.",
      model: provider,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      routeSignals: signals,
      budget: { maxTurns: 6, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 1,
        runTests: false,
        cleanContextCritic: false,
        specVerifier: false,
        runVerification: async () => {
          verifyCalls += 1;
          if (verifyCalls === 1) {
            return {
              passed: false,
              testsSkipped: true,
              typecheckErrors: [
                {
                  path: "src/a.ts",
                  line: 1,
                  column: 1,
                  code: "TS2322",
                  severity: "error" as const,
                  message: "Type 'string' is not assignable to type 'number'",
                },
              ],
              testFailures: [],
              diffSummary: {
                changedFiles: ["src/a.ts"],
                unifiedDiff: "+export const a: number = 'nope';\n",
                truncated: false,
                source: "workspace_fallback",
              },
              durationMs: 3,
            };
          }
          return testlessReport({
            diffSummary: {
              changedFiles: ["src/a.ts"],
              unifiedDiff: "+export const a = 1;\n",
              truncated: false,
              source: "workspace_fallback",
            },
          });
        },
      },
    });

    expect(result.status).toBe("completed");
    expect(signals.diffVerifierFailures).toBeGreaterThanOrEqual(1);
    // After DiffVerifier failure, the next model turn must hit flagship.
    expect(flagship.requests.length).toBeGreaterThanOrEqual(1);
    expect(router.getTierUsage().flagship.calls).toBeGreaterThanOrEqual(1);
  });
});

describe("V23 pre-exhaustion / post-breaker SPEC rescue", () => {
  it("fires SPEC once near max_turns while still tooling, never double-fires on completed", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/server.mjs"),
      "export const nextCursor = 'item-04';\n",
      "utf8",
    );

    let specCalls = 0;
    // maxTurns=6 → remaining ≤ 4 starting at turn 2.
    // Script: edit → keep tooling past pre-exhaustion → eventually stop.
    const model = new ScriptedModel("coder", [
      {
        output: "edit",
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
      // Turn 2: remaining=4 → early rescue may fire; keep tooling.
      {
        output: "probe",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: { command: "echo still-working" },
          },
        ],
      },
      // After SPEC repair injection (if FAIL), fix + stop.
      {
        output: "fix",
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
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v23-preexhaust",
      userPrompt:
        'Fix pagination: nextCursor for the first page (limit=3) must be "item-03".',
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 6, maxWallClockMs: 30_000 },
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
          /SPEC\/contract verifier FAIL/i.test(m.content),
      ),
    );
    expect(repairMsg).toBeDefined();
    // Repair is a trailing user message — KV-cache prefix (system) untouched.
    expect(repairMsg?.messages[0]?.role).toBe("system");
  });

  it("fires SPEC once after dead-end breaker mid-loop", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/server.mjs"),
      "export const nextCursor = 'item-04';\n",
      "utf8",
    );

    let specCalls = 0;
    const softFailOut =
      "ECONNREFUSED connect failed\nok: false\nAssertionError: nextCursor";

    const model = new ScriptedModel("coder", [
      {
        output: "edit",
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
      // Three identical soft-fail probes → dead-end breaker pivot (threshold 3).
      {
        output: "probe1",
        toolCalls: [
          {
            id: "p1",
            name: "bash",
            arguments: { command: "node -e \"console.log('probe')\"" },
          },
        ],
      },
      {
        output: "probe2",
        toolCalls: [
          {
            id: "p2",
            name: "bash",
            arguments: { command: "node -e \"console.log('probe')\"" },
          },
        ],
      },
      {
        output: "probe3",
        toolCalls: [
          {
            id: "p3",
            name: "bash",
            arguments: { command: "node -e \"console.log('probe')\"" },
          },
        ],
      },
      // After breaker + SPEC rescue, stop.
      { output: "done after rescue", finishReason: "stop" },
    ]);

    // Intercept bash to return soft-fail content without real network.
    // The golden bash tool will actually run the command — use a command that
    // prints soft-fail signals via the scripted arguments... Real bash will
    // succeed with empty soft-fail. Instead inject via a custom tool override
    // is hard; lower the breaker threshold and use runVerification-driven path.
    // Prefer the pre-exhaustion path already tested; here force breaker via
    // deadEndCircuitBreaker with a custom observe by using failing bash that
    // exits non-zero.
    void softFailOut;

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v23-breaker-spec",
      userPrompt:
        'Fix pagination: nextCursor must be "item-03" (last item id).',
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      deadEndCircuitBreaker: {
        repetitiveBashThreshold: 2,
        noEditBashHardBlockThreshold: 4,
      },
      budget: { maxTurns: 12, maxWallClockMs: 30_000 },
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
            violations: ['nextCursor expected "item-03", got "item-04"'],
            durationMs: 1,
          };
        },
      },
      tools: [
        {
          name: "bash",
          description: "bash that soft-fails for breaker test",
          readOnly: false,
          parameters: {
            type: "object",
            properties: {
              command: { type: "string" },
            },
            required: ["command"],
          },
          execute: async () => ({
            ok: true,
            content: softFailOut,
            data: { exitCode: 0, stdout: softFailOut, stderr: "" },
          }),
        },
      ],
    });

    // Breaker should trip; SPEC rescue should fire exactly once.
    expect(result.deadEndBreakerTriggers ?? 0).toBeGreaterThanOrEqual(1);
    expect(specCalls).toBe(1);
    expect(result.specVerifier?.checks).toBe(1);
    // Later completed stop must not re-fire SPEC.
    expect(result.specVerifier?.checks).toBe(1);
  });

  it("skips SPEC entirely when unit tests already ran (large-repo)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    let specCalls = 0;
    const model = new ScriptedModel("coder", [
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
      {
        output: "keep going",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: { command: "echo x" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v23-skip-tests",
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
          testsSkipped: false,
          typecheckErrors: [],
          testFailures: [],
          diffSummary: {
            changedFiles: ["src/a.ts"],
            unifiedDiff: "+export const a = 2;\n",
            truncated: false,
            source: "workspace_fallback",
          },
          durationMs: 5,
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
});
