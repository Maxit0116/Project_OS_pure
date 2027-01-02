/**
 * X6-A — Lazy `createCapabilityBridge` live wiring.
 *
 * Proves Turn-1 experience / SymbolGraph / RuntimeVerifier hooks fire without
 * crashing the loop or mutating the frozen system prefix.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { SymbolGraph } from "../../code-intel/index.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  appendSymbolGraphToPivot,
  collectSymbolGraphSiblingPaths,
  createLazyCapabilityBridgeRuntime,
  disposeLazyCapabilityBridge,
  lazyGetImpactedSymbolsContext,
  lazyGetTurnOneRepoExperience,
  lazyVerifyRuntimeIfApplicable,
} from "../x6-capability-bridge.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";
import type { RuntimeVerificationReport } from "../../runtime-verifier/index.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x6a-bridge-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/lock.ts"),
    "import { pool } from './pool.js';\nexport function lock() { return pool(); }\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/pool.ts"),
    "export function pool() { return 1; }\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/server.mjs"),
    "export default {};\n",
    "utf8",
  );
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src", "."],
  };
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

function failReport(): RuntimeVerificationReport {
  return {
    id: "x6a-runtime",
    passed: false,
    verdict: "fail",
    readyMs: 1,
    totalMs: 5,
    port: null,
    buildOk: null,
    endpoints: [],
    failingUrls: ["http://127.0.0.1/api/events"],
    errors: ["SSE drain hung"],
    logTail: { stdout: "", stderr: "timeout" },
    summary: "SSE drain hung on /api/events",
    summaryJson: "{\"passed\":false}",
  };
}

describe("X6-A lazy capability bridge helpers", () => {
  it("Turn-1 experience and SymbolGraph never throw; verify skips library paths", async () => {
    const root = tempWorkspace();
    const createSymbolGraph = vi.fn((workspaceRoot: string) => {
      return new SymbolGraph({ root: workspaceRoot });
    });
    const runtime = createLazyCapabilityBridgeRuntime({
      workspaceRoot: root,
      bridgeOptions: {
        lspResolveBinary: () => null,
        hooks: { createSymbolGraph },
      },
    });

    expect(createSymbolGraph).not.toHaveBeenCalled();
    const turnOne = lazyGetTurnOneRepoExperience({
      runtime,
      taskPrompt: "fix SSE drain near server.mjs and src/lock.ts",
      maxTokens: 120,
    });
    // Empty store → null or empty injection is fine; must not throw.
    expect(turnOne === null || typeof turnOne.injection === "string").toBe(
      true,
    );

    const impacted = lazyGetImpactedSymbolsContext({
      runtime,
      failingFile: "src/lock.ts",
      maxTokens: 150,
    });
    expect(createSymbolGraph).toHaveBeenCalled();
    expect(runtime.symbolGraphPivots).toBe(1);
    const siblings = collectSymbolGraphSiblingPaths(impacted, "src/lock.ts");
    expect(Array.isArray(siblings)).toBe(true);

    const skipped = await lazyVerifyRuntimeIfApplicable({
      runtime,
      changedPaths: ["src/lock.ts", "src/pool.ts"],
    });
    expect(skipped?.skipped === true || skipped === null).toBe(true);
    expect(runtime.runtimeVerifyTriggers).toBe(0);

    const pivot = appendSymbolGraphToPivot(
      "[MID_RUN_DIAGNOSTIC_PIVOT] step back",
      impacted,
    );
    expect(pivot).toContain("MID_RUN_DIAGNOSTIC_PIVOT");

    await disposeLazyCapabilityBridge(runtime);
  });
});

describe("X6-A live loop capability bridge wiring", () => {
  it("wires Turn-1 experience + pre-finish runtime verify without mutating system prefix", async () => {
    const root = tempWorkspace();
    const getTurnOneRepoExperience = vi.fn(() => ({
      lessons: [],
      scores: [],
      injection: "[REPO_EXPERIENCE] prior SSE drain fix: close AbortController",
      tokenEstimate: 20,
      staleFilteredIds: [],
    }));
    const runRuntimeSelfCheck = vi.fn(async () => failReport());

    const model = new ScriptedModel([
      {
        output: "touch server",
        toolCalls: [
          {
            id: "w1",
            name: "write_file",
            arguments: {
              path: "src/server.mjs",
              contents:
                "import http from 'node:http';\n" +
                "http.createServer((req,res)=>res.end('ok')).listen(0);\n",
            },
          },
        ],
      },
      { output: "trying finish", finishReason: "stop" },
      { output: "repaired finish", finishReason: "stop" },
    ]);

    const frozen = "X6A_BRIDGE_FROZEN_SYSTEM";
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x6a_bridge",
      userPrompt: "Fix SSE drain in src/server.mjs",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: false,
      editOscillationBreaker: false,
      capabilityBridge: {
        enabled: true,
        bridgeOptions: {
          lspResolveBinary: () => null,
          hooks: {
            getTurnOneRepoExperience,
            runRuntimeSelfCheck,
          },
        },
      },
      budget: { maxTurns: 6 },
      systemPrompt: frozen,
    });

    expect(result.status).toBe("completed");
    expect(getTurnOneRepoExperience).toHaveBeenCalled();
    // System prefix must stay frozen across every model call.
    for (const req of model.requests) {
      const sys = req.messages.find((m) => m.role === "system");
      expect(sys?.content ?? req.systemPrompt).toBe(frozen);
    }
    // Turn-1 injection lands in user context, never system.
    const turn1Users = model.requests[0]?.messages.filter((m) => m.role === "user") ?? [];
    expect(
      turn1Users.some((m) => m.content.includes("[REPO_EXPERIENCE]")),
    ).toBe(true);

    // Pre-finish runtime verify should fire for src/server.mjs and inject repair.
    expect(result.runtimeVerifyTriggers ?? 0).toBeGreaterThanOrEqual(1);
    expect(runRuntimeSelfCheck).toHaveBeenCalled();
    const repairSeen = model.requests.some((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes("[RUNTIME_VERIFY_FAILED]"),
      ),
    );
    expect(repairSeen).toBe(true);
  });

  it("bridge hook errors never crash the loop", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x6a_bridge_safe",
      userPrompt: "noop",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: false,
      editOscillationBreaker: false,
      capabilityBridge: {
        enabled: true,
        bridgeOptions: {
          hooks: {
            getTurnOneRepoExperience: () => {
              throw new Error("boom");
            },
          },
        },
      },
      budget: { maxTurns: 2 },
      systemPrompt: "SAFE",
    });
    expect(result.status).toBe("completed");
  });
});
