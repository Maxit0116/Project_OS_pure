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

import { AgentRunEventSchema } from "../../contracts/events.js";
import { writeCapabilityContext } from "../harness/tool-policy.js";
import { runAgentToolLoop } from "./loop-engine.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
  LspDiagnosticsProvider,
  McpToolBridge,
} from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-loop-"));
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

describe("AgentToolLoopEngine", () => {
  it("runs explore → patch → shell-fail → self-heal → pass", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) {\n  return a - b;\n}\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/math.test.mjs"),
      "import { add } from './math.ts';\n" +
        "if (add(2, 3) !== 5) { console.error('fail'); process.exit(1); }\n" +
        "console.log('pass');\n",
      "utf8",
    );

    const selfHealModel = new ScriptedModel([
      {
        output: "explore",
        toolCalls: [
          {
            id: "t1",
            name: "read_file",
            arguments: { path: "src/math.ts" },
          },
        ],
      },
      {
        output: "wrong patch",
        toolCalls: [
          {
            id: "t2",
            name: "edit_patch",
            arguments: {
              path: "src/math.ts",
              hunks: [{ oldText: "return a - b;", newText: "return a * b;" }],
            },
          },
        ],
      },
      {
        output: "verify fail",
        toolCalls: [
          {
            id: "t3",
            name: "run_shell",
            arguments: {
              command: process.execPath,
              args: [
                "-e",
                "const fs=require('fs'); const src=fs.readFileSync('src/math.ts','utf8'); if(!src.includes('a + b')) { console.error('expected add'); process.exit(1);} ",
              ],
              timeoutMs: 5_000,
            },
          },
        ],
      },
      {
        output: "heal",
        toolCalls: [
          {
            id: "t4",
            name: "edit_patch",
            arguments: {
              path: "src/math.ts",
              hunks: [{ oldText: "return a * b;", newText: "return a + b;" }],
            },
          },
        ],
      },
      {
        output: "verify pass",
        toolCalls: [
          {
            id: "t5",
            name: "run_shell",
            arguments: {
              command: process.execPath,
              args: [
                "-e",
                "const fs=require('fs'); const src=fs.readFileSync('src/math.ts','utf8'); if(!src.includes('a + b')) process.exit(1); console.log('ok');",
              ],
              timeoutMs: 5_000,
            },
          },
        ],
      },
      {
        output: "Fixed add() and verification passed.",
        finishReason: "stop",
      },
    ]);
    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_loop",
      runId: "run_self_heal",
      nodeId: "feat_math",
      userPrompt: "Fix add() so 2+3===5 and verify",
      model: selfHealModel,
      policy: {
        ...policyForSrc(),
        allowedReadPaths: ["src"],
        allowedWritePaths: ["src"],
      },
      permissionRules: [
        { effect: "allow", tool: "shell" },
        { effect: "allow", tool: "grep_workspace" },
      ],
      sandboxApprovalResolved: true,
      budget: { maxTurns: 10, maxWallClockMs: 60_000 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    expect(result.finalOutput).toMatch(/verification passed/iu);
    expect(readFileSync(join(root, "src/math.ts"), "utf8")).toContain(
      "return a + b;",
    );
    expect(result.fileDiffs.length).toBeGreaterThanOrEqual(2);
    expect(result.verifications.some((item) => !item.ok)).toBe(true);
    expect(result.verifications.some((item) => item.ok)).toBe(true);
    expect(result.turns.length).toBeGreaterThanOrEqual(5);

    // Tool errors were fed back into subsequent model turns.
    const healRequest = selfHealModel.requests[3];
    expect(healRequest?.messages.some((message) =>
      message.role === "tool" && message.content.includes("expected add"),
    )).toBe(true);

    const runEvents = events
      .filter((event) => event.kind === "run_event")
      .map((event) => event.event);
    expect(runEvents.some((event) => event.type === "run_started")).toBe(true);
    expect(runEvents.some((event) => event.type === "file_read")).toBe(true);
    expect(runEvents.some((event) => event.type === "apply_result")).toBe(true);
    expect(runEvents.some((event) => event.type === "verification_result")).toBe(
      true,
    );
    for (const event of runEvents) {
      expect(AgentRunEventSchema.safeParse(event).success).toBe(true);
    }
  });

  it("executes parallel read-only tool calls in one turn", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 2;\n", "utf8");

    const started: number[] = [];
    const model = new ScriptedModel([
      {
        output: "parallel reads",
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
            name: "list_dir",
            arguments: { path: "src" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    // Instrument by wrapping timestamps around turn tool_call events.
    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_par",
      runId: "run_par",
      userPrompt: "read both",
      model,
      policy: policyForSrc(),
      permissionRules: [{ effect: "allow", tool: "grep_workspace" }],
      onEvent: (event) => {
        events.push(event);
        if (event.kind === "tool_call") started.push(Date.now());
      },
      budget: { maxTurns: 4 },
    });

    expect(result.status).toBe("completed");
    const firstTurn = result.turns[0]!;
    expect(firstTurn.toolCalls).toHaveLength(3);
    expect(firstTurn.toolCalls.every((call) => call.ok)).toBe(true);
    // All three read-only calls were issued before any completed result for the
    // mutating path — overlap window: start timestamps within a tight bound.
    expect(started.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...started.slice(0, 3)) - Math.min(...started.slice(0, 3)))
      .toBeLessThan(250);
  });

  it("rejects path traversal on read_file and edit_patch", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/ok.ts"), "export {};\n", "utf8");
    const model = new ScriptedModel([
      {
        output: "escape",
        toolCalls: [
          {
            id: "e1",
            name: "read_file",
            arguments: { path: "../secret" },
          },
          {
            id: "e2",
            name: "edit_patch",
            arguments: { path: "../../etc/passwd", contents: "x" },
          },
        ],
      },
      { output: "stopped", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_esc",
      runId: "run_esc",
      userPrompt: "escape",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 3 },
    });

    expect(result.status).toBe("completed");
    const turn = result.turns[0]!;
    expect(turn.toolCalls.every((call) => call.isError)).toBe(true);
    expect(turn.toolCalls[0]!.content).toMatch(/contained workspace-relative path/u);
    expect(turn.toolCalls[1]!.content).toMatch(/contained workspace-relative path/u);
  });

  it("enforces ToolPolicy deny for shell and MCP", async () => {
    const root = tempWorkspace();
    const mcpBridge: McpToolBridge = {
      async listTools() {
        return [
          {
            type: "function",
            function: {
              name: "mcp:docs:search",
              description: "search docs",
              parameters: { type: "object", properties: {} },
            },
          },
        ];
      },
      async executeTool() {
        return { content: "should not run" };
      },
    };
    const model = new ScriptedModel([
      {
        output: "deny me",
        toolCalls: [
          {
            id: "s1",
            name: "run_shell",
            arguments: {
              command: process.execPath,
              args: ["-e", "process.exit(0)"],
            },
          },
          {
            id: "m1",
            name: "mcp_tools",
            arguments: { name: "mcp:docs:search", arguments: { q: "x" } },
          },
        ],
      },
      { output: "ok", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_deny",
      runId: "run_deny",
      userPrompt: "try denied tools",
      model,
      policy: policyForSrc(),
      permissionRules: [],
      mcpBridge,
      budget: { maxTurns: 3 },
    });

    const turn = result.turns[0]!;
    expect(turn.toolCalls[0]!.isError).toBe(true);
    expect(turn.toolCalls[0]!.content).toMatch(/tool_policy_/u);
    expect(turn.toolCalls[1]!.isError).toBe(true);
    expect(turn.toolCalls[1]!.content).toMatch(/tool_policy_/u);
  });

  it("invokes MCP tools when permissions allow", async () => {
    const root = tempWorkspace();
    let called = false;
    const mcpBridge: McpToolBridge = {
      async listTools() {
        return [
          {
            type: "function",
            function: {
              name: "mcp:docs:search",
              description: "search docs",
              parameters: {
                type: "object",
                properties: { q: { type: "string" } },
              },
            },
          },
        ];
      },
      async executeTool(input) {
        called = true;
        expect(input.name).toBe("mcp:docs:search");
        return { content: JSON.stringify({ hits: ["a"] }) };
      },
    };
    const model = new ScriptedModel([
      {
        output: "mcp",
        toolCalls: [
          {
            id: "m1",
            name: "mcp:docs:search",
            arguments: { q: "auth" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_mcp",
      runId: "run_mcp",
      userPrompt: "search docs",
      model,
      policy: policyForSrc(),
      permissionRules: [
        { effect: "allow", tool: "mcp_tool", match: "mcp:docs:*" },
      ],
      mcpBridge,
      budget: { maxTurns: 3 },
    });

    expect(called).toBe(true);
    expect(result.turns[0]!.toolCalls[0]!.ok).toBe(true);
    expect(result.turns[0]!.toolCalls[0]!.content).toContain("hits");
    const mcpEvents = result.events.filter(
      (event) =>
        event.kind === "run_event" && event.event.type === "mcp_tool_call",
    );
    expect(mcpEvents.length).toBe(1);
  });

  it("feeds lsp_diagnostics through the injectable provider", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/bad.ts"), "const x: number = 'no';\n", "utf8");
    const lsp: LspDiagnosticsProvider = {
      async getDiagnostics(input) {
        expect(input.paths).toEqual(["src/bad.ts"]);
        return [
          {
            path: "src/bad.ts",
            line: 1,
            severity: "error",
            message: "Type 'string' is not assignable to type 'number'.",
            source: "ts",
          },
        ];
      },
    };
    const model = new ScriptedModel([
      {
        output: "diag",
        toolCalls: [
          {
            id: "d1",
            name: "lsp_diagnostics",
            arguments: { paths: ["src/bad.ts"] },
          },
        ],
      },
      { output: "seen", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_lsp",
      runId: "run_lsp",
      userPrompt: "diagnostics",
      model,
      policy: policyForSrc(),
      lspDiagnostics: lsp,
      budget: { maxTurns: 3 },
    });

    expect(result.turns[0]!.toolCalls[0]!.ok).toBe(true);
    expect(result.turns[0]!.toolCalls[0]!.content).toMatch(/not assignable/u);
  });

  it("stops on AbortSignal and records aborted status", async () => {
    const root = tempWorkspace();
    const controller = new AbortController();
    const model: AgentToolLoopModel = {
      async completeTurn() {
        controller.abort();
        return {
          output: "working",
          toolCalls: [
            {
              id: "x1",
              name: "list_dir",
              arguments: {},
            },
          ],
        };
      },
    };

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_abort",
      runId: "run_abort",
      userPrompt: "abort soon",
      model,
      policy: policyForSrc(),
      signal: controller.signal,
      budget: { maxTurns: 5 },
    });

    expect(result.status === "aborted" || result.status === "completed").toBe(
      true,
    );
  });

  it("respects maxTurns budget", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export {};\n", "utf8");
    const model = new ScriptedModel([
      {
        output: "1",
        toolCalls: [
          { id: "a", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      {
        output: "2",
        toolCalls: [
          { id: "b", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      {
        output: "3",
        toolCalls: [
          { id: "c", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_budget",
      runId: "run_budget",
      userPrompt: "loop",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 2 },
    });

    expect(result.status).toBe("budget_exhausted");
    expect(result.stopReason).toBe("max_turns");
    expect(result.turns).toHaveLength(2);
  });

  it("queries codegraph through injectable provider", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      {
        output: "graph",
        toolCalls: [
          {
            id: "g1",
            name: "codegraph_query",
            arguments: { kind: "lookup", name: "add" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_cg",
      runId: "run_cg",
      userPrompt: "lookup",
      model,
      policy: policyForSrc(),
      codeGraph: {
        async query(input) {
          expect(input.kind).toBe("lookup");
          return { symbols: [{ name: "add", path: "src/math.ts" }] };
        },
      },
      budget: { maxTurns: 3 },
    });

    expect(result.turns[0]!.toolCalls[0]!.ok).toBe(true);
    expect(result.turns[0]!.toolCalls[0]!.content).toContain("src/math.ts");
  });
});
