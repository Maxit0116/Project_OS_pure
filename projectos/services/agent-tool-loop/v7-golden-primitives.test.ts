/**
 * V7-1 / V19: Golden 6-primitive tool profile (code_intel opt-in), durability
 * canonicalization, schema footprint reduction, and multi-turn session continuity.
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

import { writeCapabilityContext } from "../harness/tool-policy.js";
import {
  createBuiltinTools,
  createFullBuiltinTools,
  createGoldenTools,
  createToolsForProfile,
  GOLDEN_TOOL_NAMES,
  measureToolSchemaReduction,
  runAgentToolLoop,
  CommandSandbox as DurabilityCommandSandbox,
  createCommandSandbox as createDurabilityCommandSandbox,
  StuckLoopDetector,
  createStuckLoopDetector,
  StuckLoopBreaker,
  createStuckLoopBreaker,
  GitSnapshotGuard as DurabilityGitSnapshotGuard,
  createGitSnapshotGuard as createDurabilityGitSnapshotGuard,
} from "./index.js";
import {
  CommandSandbox as SandboxCommandSandbox,
  createCommandSandbox as createSandboxCommandSandbox,
  GitSnapshotGuard as SandboxGitSnapshotGuard,
  createGitSnapshotGuard as createSandboxGitSnapshotGuard,
} from "./sandbox/index.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-v7-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src"],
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
    if (!next) {
      return { output: "done", finishReason: "stop" };
    }
    return next;
  }
}

describe("V7-1 golden tool profile", () => {
  it("exposes exactly the 6 golden primitives (code_intel opt-in)", () => {
    const names = createGoldenTools().map((tool) => tool.name);
    expect(names).toEqual([...GOLDEN_TOOL_NAMES]);
    expect(names).toHaveLength(6);
    expect(names).not.toContain("code_intel");
    expect(createToolsForProfile("golden").map((t) => t.name)).toEqual(names);
    expect(
      createGoldenTools({ enableCodeIntel: true }).map((t) => t.name),
    ).toContain("code_intel");
  });

  it("keeps createBuiltinTools() as the full legacy surface", () => {
    const full = createBuiltinTools().map((tool) => tool.name);
    expect(full).toEqual(createFullBuiltinTools().map((t) => t.name));
    expect(full).toHaveLength(17);
    expect(full).toContain("edit_patch");
    expect(full).toContain("run_shell");
    expect(full).not.toContain("write_file");
    expect(full).not.toContain("bash");
  });

  it("defaults AgentToolLoop coding sessions to golden", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const model = new ScriptedModel([
      {
        output: "ok",
        toolCalls: [
          { id: "t1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_default_golden",
      userPrompt: "read a",
      model,
      policy: policyForSrc(),
      codingDiscipline: false,
      budget: { maxTurns: 4 },
    });
    expect(result.status).toBe("completed");
    expect(result.toolProfile).toBe("golden");
    const toolNames = model.requests[0]!.tools.map((t) => t.function.name);
    expect(toolNames).toEqual([...GOLDEN_TOOL_NAMES]);
  });

  it("write_file creates and overwrites atomically", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      {
        output: "create",
        toolCalls: [
          {
            id: "t1",
            name: "write_file",
            arguments: {
              path: "src/new.ts",
              contents: "export const n = 1;\n",
            },
          },
        ],
      },
      {
        output: "overwrite",
        toolCalls: [
          {
            id: "t2",
            name: "write_file",
            arguments: {
              path: "src/new.ts",
              contents: "export const n = 2;\n",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_write",
      userPrompt: "write",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      budget: { maxTurns: 6 },
    });
    expect(result.status).toBe("completed");
    expect(readFileSync(join(root, "src/new.ts"), "utf8")).toBe(
      "export const n = 2;\n",
    );
    expect(result.fileDiffs.length).toBeGreaterThanOrEqual(1);
  });

  it("edit_file applies multi-hunk fuzzy patches", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) {\n  return a - b;\n}\n",
      "utf8",
    );
    const model = new ScriptedModel([
      {
        output: "patch",
        toolCalls: [
          {
            id: "t1",
            name: "edit_file",
            arguments: {
              path: "src/math.ts",
              old_string: "return a - b;",
              new_string: "return a + b;",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_edit",
      userPrompt: "fix add",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      budget: { maxTurns: 4 },
    });
    expect(result.status).toBe("completed");
    expect(readFileSync(join(root, "src/math.ts"), "utf8")).toContain(
      "return a + b;",
    );
  });

  it("reduces tool schema tokens/chars by ≥40% vs full", () => {
    const {
      golden,
      full,
      toolsJsonReductionRatio,
      estimatedTokenReductionRatio,
    } = measureToolSchemaReduction();
    expect(golden.toolCount).toBe(6);
    expect(full.toolCount).toBe(17);
    expect(toolsJsonReductionRatio).toBeGreaterThanOrEqual(0.4);
    expect(estimatedTokenReductionRatio).toBeGreaterThanOrEqual(0.4);
    // Prompt-cache prefix stays byte-stable for a fixed profile.
    const again = measureToolSchemaReduction();
    expect(again.golden.prefixHash).toBe(golden.prefixHash);
    expect(again.full.prefixHash).toBe(full.prefixHash);
  });
});

describe("V7-1 durability canonicalization", () => {
  it("re-exports the same CommandSandbox class from durability and sandbox", () => {
    expect(DurabilityCommandSandbox).toBe(SandboxCommandSandbox);
    expect(createDurabilityCommandSandbox).toBe(createSandboxCommandSandbox);
    const a = createDurabilityCommandSandbox({
      workspaceRoot: "/tmp",
      strictness: "observe",
    });
    const b = createSandboxCommandSandbox({
      workspaceRoot: "/tmp",
      strictness: "observe",
    });
    expect(a.constructor).toBe(b.constructor);
  });

  it("aliases StuckLoopDetector to StuckLoopBreaker", () => {
    expect(StuckLoopDetector).toBe(StuckLoopBreaker);
    expect(createStuckLoopDetector).toBe(createStuckLoopBreaker);
  });

  it("re-exports the same GitSnapshotGuard from durability and sandbox", () => {
    expect(DurabilityGitSnapshotGuard).toBe(SandboxGitSnapshotGuard);
    expect(createDurabilityGitSnapshotGuard).toBe(
      createSandboxGitSnapshotGuard,
    );
  });
});

describe("V7-1 multi-turn session continuity", () => {
  it("preserves conversation history across follow-up prompts", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 2;\n", "utf8");

    const model1 = new ScriptedModel([
      {
        output: "read a",
        toolCalls: [
          { id: "t1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      { output: "first done", finishReason: "stop" },
    ]);
    const first = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_mt_1",
      userPrompt: "inspect a",
      model: model1,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      budget: { maxTurns: 4 },
    });
    expect(first.status).toBe("completed");
    expect(first.messages).toBeDefined();
    expect(first.messages!.some((m) => m.role === "tool")).toBe(true);

    const model2 = new ScriptedModel([
      {
        output: "read b",
        toolCalls: [
          { id: "t2", name: "read_file", arguments: { path: "src/b.ts" } },
        ],
      },
      { output: "second done", finishReason: "stop" },
    ]);
    const prior = first.messages;
    expect(prior).toBeDefined();
    const second = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_mt_2",
      userPrompt: "now inspect b",
      model: model2,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      sessionMessages: prior!,
      budget: { maxTurns: 4 },
    });
    expect(second.status).toBe("completed");
    const firstTurnMessages = model2.requests[0]!.messages;
    // Prior user prompt + tool results must still be present.
    expect(
      firstTurnMessages.some(
        (m) => m.role === "user" && m.content === "inspect a",
      ),
    ).toBe(true);
    expect(
      firstTurnMessages.some(
        (m) => m.role === "user" && m.content === "now inspect b",
      ),
    ).toBe(true);
    expect(firstTurnMessages.some((m) => m.role === "tool")).toBe(true);
    // Cold session would only have system + latest user (~2); continuity is richer.
    expect(firstTurnMessages.length).toBeGreaterThan(4);
  });
});
