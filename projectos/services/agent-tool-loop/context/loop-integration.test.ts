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

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-loop-hooks-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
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
    if (!next) {
      return { output: "done", finishReason: "stop" };
    }
    return next;
  }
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

function bulky(seed: string, chars: number): string {
  const unit = `${seed}-payload-`;
  return unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);
}

describe("AgentToolLoop live planning + compaction hooks", () => {
  it("keeps hooks off by default (no plan/compaction/repo_map events)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      { output: "all done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_default",
      userPrompt: "noop",
      model,
      policy: policyForSrc(),
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 2 },
    });

    expect(result.status).toBe("completed");
    expect(events.some((e) => e.kind === "plan_updated")).toBe(false);
    expect(events.some((e) => e.kind === "compaction")).toBe(false);
    expect(events.some((e) => e.kind === "repo_map")).toBe(false);
    expect(
      model.requests[0]?.tools.some((t) => t.function.name === "create_plan"),
    ).toBe(false);
  });

  it("injects repo map and registers code-graph context tools when enabled", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) { return a + b; }\n",
      "utf8",
    );
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      {
        output: "inspect refs",
        toolCalls: [
          {
            id: "t1",
            name: "get_symbol_references",
            arguments: { symbol: "add", path: "src/math.ts" },
          },
        ],
      },
      { output: "done with map", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_map",
      userPrompt: "Use repo map and symbol refs",
      model,
      policy: policyForSrc(),
      repoMap: { enabled: true, maxTokens: 400, focusPaths: ["src"] },
      codeGraphTools: true,
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 4 },
    });

    expect(result.status).toBe("completed");
    const repoMapEvent = events.find((e) => e.kind === "repo_map");
    expect(repoMapEvent?.kind).toBe("repo_map");
    if (repoMapEvent?.kind === "repo_map") {
      expect(repoMapEvent.estimatedTokens).toBeLessThanOrEqual(400);
      expect(repoMapEvent.fileCount).toBeGreaterThan(0);
    }
    expect(model.requests[0]?.systemPrompt).toContain("## Repo Map");
    expect(
      model.requests[0]?.tools.some(
        (t) => t.function.name === "get_symbol_references",
      ),
    ).toBe(true);
    expect(
      model.requests[0]?.tools.some(
        (t) => t.function.name === "get_impact_subgraph",
      ),
    ).toBe(true);
  });

  it("runs multi-step planning and mid-run compaction without losing goal or modified files", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/feature.ts"),
      "export function feature() {\n  return 'old';\n}\n",
      "utf8",
    );

    const events: AgentToolLoopEvent[] = [];
    const goal =
      "Ship feature.ts rename to next while preserving public API and tests";

    const model = new ScriptedModel([
      {
        output: "create plan",
        toolCalls: [
          {
            id: "p1",
            name: "create_plan",
            arguments: {
              goal,
              constraints: ["preserve public API"],
              subtasks: [
                { id: "explore", title: "Read feature module" },
                {
                  id: "edit",
                  title: "Rename return value",
                  dependsOn: ["explore"],
                },
                {
                  id: "verify",
                  title: "Confirm file content",
                  dependsOn: ["edit"],
                },
              ],
            },
          },
        ],
        usage: { inputTokens: 2_000, outputTokens: 200 },
      },
      {
        output: "I decided to mark explore complete then edit",
        toolCalls: [
          {
            id: "p2",
            name: "update_plan_step",
            arguments: {
              subtaskId: "explore",
              status: "completed",
              note: "located feature.ts",
            },
          },
          {
            id: "e1",
            name: "edit_patch",
            arguments: {
              path: "src/feature.ts",
              hunks: [
                {
                  oldText: "return 'old';",
                  newText: "return 'next';",
                },
              ],
            },
          },
        ],
        usage: { inputTokens: 2_500, outputTokens: 300 },
      },
      {
        output: bulky("READ_CONTEXT", 3_200),
        toolCalls: [
          {
            id: "r1",
            name: "read_file",
            arguments: { path: "src/feature.ts" },
          },
        ],
        usage: { inputTokens: 3_000, outputTokens: 400 },
      },
      {
        output: bulky("MORE_CONTEXT", 3_200),
        toolCalls: [
          {
            id: "r2",
            name: "read_file",
            arguments: { path: "src/feature.ts" },
          },
        ],
        usage: { inputTokens: 3_000, outputTokens: 400 },
      },
      {
        output: bulky("STILL_MORE", 3_200),
        toolCalls: [
          {
            id: "p3",
            name: "update_plan_step",
            arguments: {
              subtaskId: "edit",
              status: "completed",
              note: "patched return",
            },
          },
        ],
        usage: { inputTokens: 3_000, outputTokens: 400 },
      },
      {
        output: "finish verify",
        toolCalls: [
          {
            id: "p4",
            name: "update_plan_step",
            arguments: {
              subtaskId: "verify",
              status: "completed",
              note: "content ok",
            },
          },
        ],
        usage: { inputTokens: 500, outputTokens: 100 },
      },
      {
        output: `Completed goal: ${goal}`,
        finishReason: "stop",
        usage: { inputTokens: 200, outputTokens: 80 },
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_plan_compact",
      userPrompt: goal,
      model,
      policy: policyForSrc(),
      planning: true,
      compaction: {
        enabled: true,
        offline: true,
        budget: {
          contextWindowTokens: 2_500,
          thresholdRatio: 0.7,
          keepRecentTurns: 2,
          maxSummaryTokens: 1_200,
        },
      },
      repoMap: { enabled: true, maxTokens: 300 },
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 12, maxToolCalls: 32 },
    });

    expect(result.status).toBe("completed");
    expect(readFileSync(join(root, "src/feature.ts"), "utf8")).toContain(
      "return 'next';",
    );

    const planEvents = events.filter((e) => e.kind === "plan_updated");
    expect(planEvents.length).toBeGreaterThan(0);
    expect(
      planEvents.some(
        (e) =>
          e.kind === "plan_updated" && e.planEvent.kind === "plan_created",
      ),
    ).toBe(true);
    expect(
      planEvents.some(
        (e) =>
          e.kind === "plan_updated" && e.planEvent.kind === "plan_step_updated",
      ),
    ).toBe(true);

    const compactionEvents = events.filter((e) => e.kind === "compaction");
    expect(
      compactionEvents.some((e) => e.kind === "compaction" && e.compacted),
    ).toBe(true);

    const compacted = compactionEvents.find(
      (e) => e.kind === "compaction" && e.compacted,
    );
    expect(compacted?.kind).toBe("compaction");
    if (compacted?.kind === "compaction") {
      expect(compacted.goal).toBe(goal);
      expect(compacted.modifiedFiles).toEqual(
        expect.arrayContaining(["src/feature.ts"]),
      );
    }

    // After compaction, a later model request must still carry the goal and
    // compacted summary mentioning the modified file.
    const postCompactRequest = model.requests.find((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes("## Compacted session summary"),
      ),
    );
    expect(postCompactRequest).toBeTruthy();
    expect(
      postCompactRequest?.messages.some(
        (m) => m.role === "user" && m.content === goal,
      ),
    ).toBe(true);
    expect(
      postCompactRequest?.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes("src/feature.ts"),
      ),
    ).toBe(true);

    expect(result.fileDiffs.some((d) => d.path === "src/feature.ts")).toBe(
      true,
    );
  });
});
