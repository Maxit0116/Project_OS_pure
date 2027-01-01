/**
 * X10-A — Parallel Read-Only Tool Batching.
 *
 * Covers: bounded concurrency, deterministic call-id order, dedupe of
 * identical reads within a batch, and a strict sequential barrier for
 * mutating tools (edit_file / write_file / bash).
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

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  PARALLEL_READ_CONCURRENCY,
  clampParallelReadConcurrency,
  createParallelReadTelemetry,
  executeParallelReadOnlyBatch,
  executeToolCallsWithParallelReads,
  fingerprintReadOnlyCall,
  mapPool,
} from "../parallel-readonly-batch.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolCallRequest,
  AgentToolCallResult,
  AgentToolLoopModel,
} from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x10a-par-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  writeFileSync(join(root, "src/b.ts"), "export const b = 2;\n", "utf8");
  writeFileSync(join(root, "src/c.ts"), "export const c = 3;\n", "utf8");
  return root;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("X10-A clampParallelReadConcurrency", () => {
  it("defaults to 5 and clamps into 4–6", () => {
    expect(clampParallelReadConcurrency(undefined)).toBe(
      PARALLEL_READ_CONCURRENCY,
    );
    expect(clampParallelReadConcurrency(1)).toBe(4);
    expect(clampParallelReadConcurrency(4)).toBe(4);
    expect(clampParallelReadConcurrency(6)).toBe(6);
    expect(clampParallelReadConcurrency(99)).toBe(6);
  });
});

describe("X10-A fingerprintReadOnlyCall", () => {
  it("is stable across key order and distinguishes different args", () => {
    const a = fingerprintReadOnlyCall({
      id: "1",
      name: "read_file",
      arguments: { path: "src/a.ts", offset: 1 },
    });
    const b = fingerprintReadOnlyCall({
      id: "2",
      name: "read_file",
      arguments: { offset: 1, path: "src/a.ts" },
    });
    const c = fingerprintReadOnlyCall({
      id: "3",
      name: "read_file",
      arguments: { path: "src/b.ts", offset: 1 },
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("X10-A mapPool", () => {
  it("respects concurrency and preserves result order", async () => {
    const active: number[] = [];
    let peak = 0;
    const results = await mapPool([10, 20, 30, 40, 50, 60], 3, async (n, i) => {
      active.push(1);
      peak = Math.max(peak, active.length);
      await sleep(20);
      active.pop();
      return n + i;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(results).toEqual([10, 21, 32, 43, 54, 65]);
  });
});

describe("X10-A executeParallelReadOnlyBatch", () => {
  it("runs concurrently, preserves call-id order, and dedupes identical reads", async () => {
    const started: string[] = [];
    const telemetry = createParallelReadTelemetry();
    let executions = 0;

    const calls: AgentToolCallRequest[] = [
      { id: "r1", name: "read_file", arguments: { path: "src/a.ts" } },
      { id: "r2", name: "read_file", arguments: { path: "src/b.ts" } },
      // Duplicate of r1 — should share the leader result.
      { id: "r3", name: "read_file", arguments: { path: "src/a.ts" } },
      { id: "r4", name: "grep", arguments: { pattern: "export", path: "src" } },
    ];

    const results = await executeParallelReadOnlyBatch({
      calls,
      concurrency: 4,
      telemetry,
      executeOne: async (call) => {
        executions += 1;
        started.push(call.id);
        await sleep(30);
        return {
          callId: call.id,
          toolName: call.name,
          ok: true,
          content: `ok:${call.id}:${JSON.stringify(call.arguments)}`,
          durationMs: 30,
        };
      },
    });

    expect(results.map((r) => r.callId)).toEqual(["r1", "r2", "r3", "r4"]);
    // r3 deduped against r1 → only 3 real executions.
    expect(executions).toBe(3);
    expect(telemetry.parallelReadBatches).toBe(1);
    expect(telemetry.parallelReadCalls).toBe(4);
    expect(telemetry.parallelReadDeduped).toBe(1);
    // Deduped follower gets leader content but its own callId.
    expect(results[2]!.callId).toBe("r3");
    expect(results[2]!.content).toBe(results[0]!.content);
    expect(results[0]!.ok).toBe(true);
    expect(results[1]!.ok).toBe(true);
    expect(results[3]!.ok).toBe(true);
  });
});

describe("X10-A executeToolCallsWithParallelReads sequential barrier", () => {
  it("keeps mutating tools strictly sequential after the read batch", async () => {
    const log: string[] = [];
    const toolCalls: AgentToolCallRequest[] = [
      { id: "r1", name: "read_file", arguments: { path: "src/a.ts" } },
      { id: "r2", name: "glob", arguments: { pattern: "src/**" } },
      { id: "e1", name: "edit_file", arguments: { path: "src/a.ts" } },
      { id: "b1", name: "bash", arguments: { command: "true" } },
      { id: "w1", name: "write_file", arguments: { path: "src/x.ts" } },
    ];

    const mutatingNames = new Set(["edit_file", "write_file", "bash"]);
    let mutateGate = Promise.resolve();

    const results = await executeToolCallsWithParallelReads({
      toolCalls,
      isReadOnly: (name) => !mutatingNames.has(name),
      concurrency: 4,
      executeOne: async (call) => {
        if (mutatingNames.has(call.name)) {
          const prev = mutateGate;
          let release!: () => void;
          mutateGate = new Promise<void>((r) => {
            release = r;
          });
          await prev;
          log.push(`start:${call.id}`);
          await sleep(15);
          log.push(`end:${call.id}`);
          release();
        } else {
          log.push(`read:${call.id}`);
          await sleep(10);
        }
        return {
          callId: call.id,
          toolName: call.name,
          ok: true,
          content: call.id,
          durationMs: 10,
        } satisfies AgentToolCallResult;
      },
    });

    expect(results.map((r) => r.callId)).toEqual([
      "r1",
      "r2",
      "e1",
      "b1",
      "w1",
    ]);
    // Mutating calls must not overlap: end of one before start of next.
    const mutateLog = log.filter((l) => l.startsWith("start:") || l.startsWith("end:"));
    expect(mutateLog).toEqual([
      "start:e1",
      "end:e1",
      "start:b1",
      "end:b1",
      "start:w1",
      "end:w1",
    ]);
  });
});

describe("X10-A parallel reads loop integration", () => {
  it("records parallelReadBatches/Calls telemetry on a multi-read turn", async () => {
    const root = tempWorkspace();

    class ScriptedModel implements AgentToolLoopModel {
      private index = 0;
      async completeTurn(
        _request: AgentModelTurnRequest,
      ): Promise<AgentModelTurnResponse> {
        const responses: AgentModelTurnResponse[] = [
          {
            output: "batch reads",
            toolCalls: [
              {
                id: "r1",
                name: "read_file",
                arguments: { path: "src/a.ts" },
              },
              {
                id: "r2",
                name: "read_file",
                arguments: { path: "src/b.ts" },
              },
              {
                id: "r3",
                name: "read_file",
                arguments: { path: "src/a.ts" }, // dedupe
              },
              {
                id: "r4",
                name: "glob",
                arguments: { pattern: "src/*.ts" },
              },
            ],
          },
          { output: "done", finishReason: "stop" },
        ];
        return responses[Math.min(this.index++, responses.length - 1)]!;
      }
    }

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x10a_par",
      runId: "run_x10a_par",
      userPrompt: "Inspect src/a.ts and src/b.ts",
      model: new ScriptedModel(),
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "grep_workspace" }],
      budget: { maxTurns: 4 },
    });

    expect(result.status).toBe("completed");
    expect(result.parallelReadBatches ?? 0).toBeGreaterThanOrEqual(1);
    expect(result.parallelReadCalls ?? 0).toBeGreaterThanOrEqual(4);
    const firstTurn = result.turns[0]!;
    expect(firstTurn.toolCalls.map((c) => c.callId)).toEqual([
      "r1",
      "r2",
      "r3",
      "r4",
    ]);
    expect(firstTurn.toolCalls.every((c) => c.ok)).toBe(true);
  });
});
