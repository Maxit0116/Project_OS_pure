/**
 * X8-A Fix 1 — Schema-malformed tool-call self-repair + transient stuck_loop clearing.
 *
 * Regression: 4 empty `{}` bash calls (`command` missing) followed by a green
 * `node --test` must NOT terminate as `stuck_loop`.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  SCHEMA_VALIDATION_ERROR_MARKER,
  isSchemaValidationToolFailure,
  validateToolCallArguments,
} from "../tool-schema-validate.js";
import { AgentToolRegistry } from "../tool-registry.js";
import { bashTool } from "../tools/bash.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x8a-schema-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, ".projectos"), { recursive: true });
  writeFileSync(
    join(root, ".projectos/permissions.json"),
    JSON.stringify(
      {
        rules: [{ effect: "allow", tool: "shell" }],
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(
    join(root, "src/ok.js"),
    "export const ok = true;\n",
    "utf8",
  );
  writeFileSync(
    join(root, "test.js"),
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ok } from './src/ok.js';",
      "test('ok', () => { assert.equal(ok, true); });",
      "",
    ].join("\n"),
    "utf8",
  );
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x8a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x8a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src", "test.js"],
    }),
    allowedReadPaths: ["src", ".", "test.js"],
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

describe("X8-A schema validation self-repair", () => {
  it("names the missing field and supplies a minimal valid JSON example", () => {
    const result = validateToolCallArguments({
      toolName: "bash",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string" },
        },
        required: ["command"],
      },
      args: {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.field).toBe("command");
    expect(result.content).toContain(SCHEMA_VALIDATION_ERROR_MARKER);
    expect(result.content).toContain("`command`");
    expect(result.content).toContain(JSON.stringify(result.example));
    expect(result.example).toEqual({ command: "node --test" });
  });

  it("registry rejects empty {} before tool body with structured hint", async () => {
    const registry = new AgentToolRegistry();
    registry.register(bashTool);
    const out = await registry.execute(
      "bash",
      {},
      {
        workspaceRoot: tempWorkspace(),
        projectId: "p",
        runId: "r",
        nodeId: "n",
        projectOSRoot: process.cwd(),
        policy: policyForSrc(),
        permissionRules: [],
      },
    );
    expect(out.ok).toBe(false);
    expect(out.isError).toBe(true);
    expect(out.content).toContain(SCHEMA_VALIDATION_ERROR_MARKER);
    expect(out.data?.schemaValidationError).toBe(true);
    expect(out.data?.missingFields).toEqual(["command"]);
  });
});

describe("X8-A live loop: empty {} bash then green test is NOT stuck_loop", () => {
  it("recovers after 4 schema-malformed bash calls + green node --test", async () => {
    const root = tempWorkspace();
    const emptyBash = (id: string): AgentModelTurnResponse => ({
      output: "retry",
      toolCalls: [{ id, name: "bash", arguments: {} }],
    });
    const model = new ScriptedModel([
      emptyBash("b1"),
      emptyBash("b2"),
      emptyBash("b3"),
      emptyBash("b4"),
      {
        output: "run tests",
        toolCalls: [
          {
            id: "b5",
            name: "bash",
            arguments: { command: "node --test test.js" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x8a_schema",
      userPrompt: "Fix protocol framing",
      model,
      policy: policyForSrc(),
      permissionRules: [{ effect: "allow", tool: "shell" }],
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: false,
      editOscillationBreaker: false,
      capabilityBridge: false,
      postEditVerifier: false,
      cleanContextMidRunCritic: false,
      // Low threshold so a naive identical-failure streak would halt quickly
      // unless schema framing is excluded + cleared on green success.
      stuckLoop: {
        enabled: true,
        consecutiveFailureThreshold: 2,
        escalationBudget: 0,
      },
      budget: { maxTurns: 12 },
      systemPrompt: "X8A_SCHEMA_FROZEN",
    });

    expect(result.stopReason).not.toBe("stuck_loop");
    expect(result.status).not.toBe("failed");

    const allBash = result.turns.flatMap((t) =>
      t.toolCalls.filter((c) => c.toolName === "bash"),
    );
    const schemaHints = allBash.filter(
      (c) =>
        typeof c.content === "string" &&
        c.content.includes(SCHEMA_VALIDATION_ERROR_MARKER),
    );
    expect(schemaHints.length).toBeGreaterThanOrEqual(4);

    // Final bash after self-repair must have been the real test command
    // (executed — not schema-rejected) and must not have halted the run.
    const executedBash = allBash.filter(
      (c) =>
        !isSchemaValidationToolFailure({
          content: c.content,
          data: c.data ?? null,
        }),
    );
    expect(executedBash.length).toBeGreaterThanOrEqual(1);
    expect(executedBash.some((c) => c.ok === true)).toBe(true);
  });
});
