/**
 * Path C V13-3 — Isolated Read-Only Explore Subagent tests.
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

import { writeCapabilityContext } from "../tool-policy.js";
import {
  EXPLORE_CODEBASE_PROMPT_HINT,
  EXPLORE_CODEBASE_TOOL_NAME,
  EXPLORE_READONLY_TOOL_NAMES,
  EXPLORE_REPORT_MAX_CHARS,
  DEFAULT_EXPLORE_MAX_TOKENS,
  DEFAULT_EXPLORE_MAX_TURNS,
  assertExploreToolsAreReadOnly,
  buildExploreReportText,
  createExploreCodebaseTool,
  createExploreReadOnlyTools,
  emptyExploreReport,
  guardExploreReadOnlyTools,
  isExploreWriteToolName,
  parseExploreReport,
  refuseExploreWriteAttempt,
  resolveEnableExploreSubagent,
  resolveExploreBudget,
  runExploreSubagent,
} from "../explore-subagent.js";
import {
  GOLDEN_TOOL_NAMES,
  OPTIONAL_EXPLORE_TOOL_NAME,
  runAgentToolLoop,
  writeFileTool,
  editFileTool,
  bashTool,
} from "../../agent-tool-loop/index.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolDefinition,
  AgentToolLoopModel,
} from "../../agent-tool-loop/types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-explore-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src", "auth.ts"),
    [
      "export function checkTenant(userId: string, tenantId: string): boolean {",
      "  // BUG: missing tenant fence",
      "  return userId.length > 0;",
      "}",
      "",
      "export function loadUser(id: string) {",
      "  return { id, tenantId: 't-1' };",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src", "auth.test.ts"),
    [
      "import { checkTenant } from './auth.ts';",
      "import { describe, it } from 'node:test';",
      "describe('checkTenant', () => {",
      "  it('isolates tenants', () => {",
      "    void checkTenant('u1', 't1');",
      "  });",
      "});",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "explore-fixture", type: "module" }),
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
    if (!next) {
      return { output: "done", finishReason: "stop" };
    }
    return next;
  }
}

function exploreReportXml(report: {
  relevantFiles: Array<{ path: string; lineRange?: string; role: string }>;
  keySymbols: string[];
  rootCauseHypothesis: string;
  suggestedTestCommand: string;
}): string {
  return `<explore_report>\n${JSON.stringify(report)}\n</explore_report>`;
}

describe("V13-3 explore read-only toolset", () => {
  it("exposes ZERO write/edit/bash tools", () => {
    const tools = createExploreReadOnlyTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual([...EXPLORE_READONLY_TOOL_NAMES]);
    expect(names).not.toContain("edit_file");
    expect(names).not.toContain("write_file");
    expect(names).not.toContain("bash");
    expect(names).not.toContain("run_shell");
    expect(names).not.toContain("delegate_subtask");
    assertExploreToolsAreReadOnly(tools);
    expect(tools.every((t) => t.readOnly)).toBe(true);
  });

  it("refuses any write attempt via guard + refuse helper", async () => {
    const refusal = refuseExploreWriteAttempt("write_file");
    expect(refusal.ok).toBe(false);
    expect(refusal.isError).toBe(true);
    expect(refusal.content).toMatch(/read-only/i);

    const sneaky: AgentToolDefinition = {
      ...writeFileTool,
      name: "write_file",
    };
    const guarded = guardExploreReadOnlyTools([sneaky, editFileTool, bashTool]);
    const ctx = {
      workspaceRoot: tempWorkspace(),
      projectId: "p",
      runId: "r",
      nodeId: "n",
      projectOSRoot: "/tmp",
      policy: policyForSrc(),
      permissionRules: [],
    };
    for (const tool of guarded) {
      expect(isExploreWriteToolName(tool.name)).toBe(true);
      const out = await tool.execute(
        { path: "src/x.ts", contents: "hack" },
        ctx,
      );
      expect(out.ok).toBe(false);
      expect(out.content).toMatch(/read-only|refusing/i);
    }
  });

  it("resolveExploreBudget enforces hard caps", () => {
    expect(resolveExploreBudget()).toMatchObject({
      maxTurns: DEFAULT_EXPLORE_MAX_TURNS,
      maxTokens: DEFAULT_EXPLORE_MAX_TOKENS,
    });
    expect(resolveExploreBudget({ maxTurns: 2, maxTokens: 1_000 })).toMatchObject({
      maxTurns: 2,
      maxTokens: 1_000,
    });
    // Hard ceiling — cannot exceed defaults.
    expect(
      resolveExploreBudget({ maxTurns: 99, maxTokens: 999_999 }).maxTurns,
    ).toBe(DEFAULT_EXPLORE_MAX_TURNS);
    expect(
      resolveExploreBudget({ maxTurns: 99, maxTokens: 999_999 }).maxTokens,
    ).toBe(DEFAULT_EXPLORE_MAX_TOKENS);
  });

  it("keeps explore opt-in so golden profile stays default", () => {
    expect(resolveEnableExploreSubagent(undefined)).toBe(false);
    expect(resolveEnableExploreSubagent(false)).toBe(false);
    expect(resolveEnableExploreSubagent(true)).toBe(true);
    expect(OPTIONAL_EXPLORE_TOOL_NAME).toBe(EXPLORE_CODEBASE_TOOL_NAME);
  });
});

describe("V13-3 explore_report compact format", () => {
  it("caps report text at <= 1,800 chars", () => {
    const bloated = {
      relevantFiles: Array.from({ length: 40 }, (_, i) => ({
        path: `src/very/long/path/to/module-${i}/index.ts`,
        lineRange: `${i + 1}-${i + 80}`,
        role: "suspected-root-cause-definition-site",
      })),
      keySymbols: Array.from({ length: 40 }, (_, i) =>
        `ExportedSymbol${i} @ src/path/file${i}.ts:${i} — ${"x".repeat(80)}`,
      ),
      rootCauseHypothesis: "hypothesis ".repeat(200),
      suggestedTestCommand: "npm test -- ".repeat(40),
    };
    const built = buildExploreReportText(bloated);
    expect(built.text.length).toBeLessThanOrEqual(EXPLORE_REPORT_MAX_CHARS);
    expect(built.truncated).toBe(true);
    expect(built.text).toContain("<explore_report>");
    expect(built.text).toContain("</explore_report>");
    const parsed = parseExploreReport(built.text);
    expect(parsed).not.toBeNull();
  });

  it("round-trips a well-formed report", () => {
    const report = {
      relevantFiles: [
        { path: "src/auth.ts", lineRange: "1-4", role: "definition" },
      ],
      keySymbols: ["checkTenant (export function) @ src/auth.ts:1"],
      rootCauseHypothesis:
        "checkTenant ignores tenantId. Isolation leaks across tenants.",
      suggestedTestCommand: "node --test src/auth.test.ts",
    };
    const text = exploreReportXml(report);
    expect(text.length).toBeLessThanOrEqual(EXPLORE_REPORT_MAX_CHARS);
    expect(parseExploreReport(text)).toMatchObject(report);
    expect(emptyExploreReport().relevantFiles).toEqual([]);
  });
});

describe("V13-3 isolated explore child loop", () => {
  it("respects maxTurns and always returns compact explore_report", async () => {
    const root = tempWorkspace();
    const child = new ScriptedModel([
      {
        output: "search",
        toolCalls: [
          { id: "c1", name: "grep", arguments: { pattern: "checkTenant" } },
        ],
        usage: { inputTokens: 100, outputTokens: 20 },
      },
      {
        output: "read",
        toolCalls: [
          {
            id: "c2",
            name: "read_file",
            arguments: { path: "src/auth.ts", offset: 1, limit: 20 },
          },
        ],
        usage: { inputTokens: 120, outputTokens: 30 },
      },
      {
        output: "read more",
        toolCalls: [
          {
            id: "c3",
            name: "read_file",
            arguments: { path: "src/auth.test.ts" },
          },
        ],
        usage: { inputTokens: 140, outputTokens: 25 },
      },
      // Would continue forever without maxTurns — budget must stop or final report.
      {
        output: exploreReportXml({
          relevantFiles: [
            { path: "src/auth.ts", lineRange: "1-4", role: "definition" },
            { path: "src/auth.test.ts", lineRange: "1-8", role: "test" },
          ],
          keySymbols: ["checkTenant @ src/auth.ts:1"],
          rootCauseHypothesis:
            "checkTenant returns true without comparing tenantId.",
          suggestedTestCommand: "node --test src/auth.test.ts",
        }),
        finishReason: "stop",
        usage: { inputTokens: 80, outputTokens: 60 },
      },
      // Extra turns that must not run if maxTurns=4.
      {
        output: "should-not-run",
        toolCalls: [
          { id: "c9", name: "read_file", arguments: { path: "src/auth.ts" } },
        ],
      },
    ]);

    const result = await runExploreSubagent({
      workspaceRoot: root,
      projectId: "proj_explore",
      parentRunId: "run_parent",
      question: "Where is tenant isolation broken?",
      focusDir: "src",
      model: child,
      policy: policyForSrc(),
      budget: { maxTurns: 4 },
      runChild: (opts) => runAgentToolLoop(opts),
    });

    expect(result.reportText.length).toBeLessThanOrEqual(EXPLORE_REPORT_MAX_CHARS);
    expect(result.reportText).toContain("<explore_report>");
    expect(result.report.relevantFiles.some((f) => f.path.includes("auth"))).toBe(
      true,
    );
    expect(result.usage.turns).toBeLessThanOrEqual(DEFAULT_EXPLORE_MAX_TURNS);
    expect(result.usage.turns).toBeLessThanOrEqual(4);
    expect(result.usage.inputTokens).toBeGreaterThan(0);
    expect(child.requests.length).toBeLessThanOrEqual(4);
    // Child never saw write tools.
    for (const req of child.requests) {
      const names = req.tools.map((t) => t.function.name);
      expect(names.sort()).toEqual([...EXPLORE_READONLY_TOOL_NAMES].sort());
      expect(names).not.toContain("bash");
      expect(names).not.toContain("write_file");
    }
  });

  it("parent AgentToolLoop history stays tiny while receiving child findings", async () => {
    const root = tempWorkspace();

    const exploreChild = new ScriptedModel([
      {
        output: "bulk explore noise",
        toolCalls: [
          { id: "e1", name: "grep", arguments: { pattern: "tenant" } },
          { id: "e2", name: "glob", arguments: { pattern: "src/**/*.ts" } },
        ],
        usage: { inputTokens: 500, outputTokens: 40 },
      },
      {
        output: "more noise",
        toolCalls: [
          {
            id: "e3",
            name: "read_file",
            arguments: { path: "src/auth.ts" },
          },
          {
            id: "e4",
            name: "read_file",
            arguments: { path: "src/auth.test.ts" },
          },
        ],
        usage: { inputTokens: 800, outputTokens: 50 },
      },
      {
        output: exploreReportXml({
          relevantFiles: [
            { path: "src/auth.ts", lineRange: "1-4", role: "root-cause" },
          ],
          keySymbols: ["checkTenant @ src/auth.ts:1"],
          rootCauseHypothesis:
            "Missing tenantId comparison in checkTenant allows cross-tenant reads.",
          suggestedTestCommand: "node --test src/auth.test.ts",
        }),
        finishReason: "stop",
        usage: { inputTokens: 200, outputTokens: 80 },
      },
    ]);

    const parent = new ScriptedModel([
      {
        output: "delegate explore",
        toolCalls: [
          {
            id: "p1",
            name: "explore_codebase",
            arguments: {
              question: "Find tenant isolation leak",
              focusDir: "src",
            },
          },
        ],
        usage: { inputTokens: 50, outputTokens: 10 },
      },
      {
        output: "Found checkTenant leak in src/auth.ts; will patch next.",
        finishReason: "stop",
        usage: { inputTokens: 60, outputTokens: 20 },
      },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj_parent",
      runId: "run_parent_clean",
      userPrompt: "Fix the tenant isolation leak",
      model: parent,
      policy: policyForSrc(),
      enableExploreSubagent: true,
      resolveExploreModel: () => exploreChild,
      codingDiscipline: false,
      contextCompactor: false,
      budget: { maxTurns: 6 },
    });

    expect(result.status).toBe("completed");
    expect(result.toolProfile).toBe("golden");

    // Parent tools = golden (≤7) + explore_codebase.
    const parentToolNames = parent.requests[0]!.tools.map((t) => t.function.name);
    expect(parentToolNames).toContain(EXPLORE_CODEBASE_TOOL_NAME);
    for (const name of GOLDEN_TOOL_NAMES) {
      expect(parentToolNames).toContain(name);
    }

    // Prompt hint present and stable across parent turns (KV-cache prefix).
    expect(parent.requests[0]!.systemPrompt).toContain(EXPLORE_CODEBASE_PROMPT_HINT);
    expect(parent.requests[1]!.systemPrompt).toBe(parent.requests[0]!.systemPrompt);

    const exploreCall = result.turns[0]?.toolCalls.find(
      (c) => c.toolName === "explore_codebase",
    );
    expect(exploreCall?.ok).toBe(true);
    expect(exploreCall!.content.length).toBeLessThanOrEqual(EXPLORE_REPORT_MAX_CHARS);
    expect(exploreCall!.content).toContain("<explore_report>");
    expect(exploreCall!.content).toContain("checkTenant");
    expect(exploreCall!.content).toContain("src/auth.ts");

    // Parent transcript must NOT contain the child's bulk read payloads.
    const parentTranscript = JSON.stringify(result.messages ?? []);
    expect(parentTranscript).not.toContain("BUG: missing tenant fence");
    // Child did read the file — verify workspace still has the bug text.
    expect(readFileSync(join(root, "src/auth.ts"), "utf8")).toContain(
      "BUG: missing tenant fence",
    );

    // Parent message count stays tiny (system + user + assistant/tool pairs + final).
    expect((result.messages ?? []).length).toBeLessThan(12);

    // Child burned far more tokens than parent; telemetry is transparent.
    expect(result.subagentUsage).toBeDefined();
    expect(result.subagentUsage!.exploreCalls).toBe(1);
    expect(result.subagentUsage!.inputTokens).toBeGreaterThan(
      result.usage.inputTokens,
    );
    expect(result.subagentUsage!.toolCalls).toBeGreaterThanOrEqual(4);

    // Child had its own clean loop — never inherited parent user prompt as history noise.
    expect(exploreChild.requests[0]!.messages.length).toBeLessThanOrEqual(4);
    expect(exploreChild.requests[0]!.systemPrompt).toMatch(/read-only explore/i);
  });

  it("does not register explore_codebase when disabled (golden stays ≤7)", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_no_explore",
      userPrompt: "noop",
      model,
      policy: policyForSrc(),
      codingDiscipline: false,
      budget: { maxTurns: 2 },
    });
    expect(result.status).toBe("completed");
    const names = model.requests[0]!.tools.map((t) => t.function.name);
    expect(names).toEqual([...GOLDEN_TOOL_NAMES]);
    expect(names).not.toContain("explore_codebase");
    expect(result.subagentUsage).toBeUndefined();
  });

  it("createExploreCodebaseTool returns structured data + usage", async () => {
    const root = tempWorkspace();
    const child = new ScriptedModel([
      {
        output: exploreReportXml({
          relevantFiles: [{ path: "src/auth.ts", role: "definition" }],
          keySymbols: ["checkTenant"],
          rootCauseHypothesis: "tenantId unused",
          suggestedTestCommand: "node --test src/auth.test.ts",
        }),
        finishReason: "stop",
        usage: { inputTokens: 11, outputTokens: 9 },
      },
    ]);
    const sink: Array<{ inputTokens: number }> = [];
    const tool = createExploreCodebaseTool({
      workspaceRoot: root,
      projectId: "p",
      runId: "r",
      model: child,
      policy: policyForSrc(),
      runChild: (opts) => runAgentToolLoop(opts),
      usageSink: sink as never,
    });
    expect(tool.name).toBe("explore_codebase");
    expect(tool.readOnly).toBe(true);
    const out = await tool.execute(
      { question: "find auth leak" },
      {
        workspaceRoot: root,
        projectId: "p",
        runId: "r",
        nodeId: "n",
        projectOSRoot: join(root, ".projectos"),
        policy: policyForSrc(),
        permissionRules: [],
      },
    );
    expect(out.ok).toBe(true);
    expect(out.content.length).toBeLessThanOrEqual(EXPLORE_REPORT_MAX_CHARS);
    expect(out.data?.subagentUsage).toBeDefined();
    expect(sink.length).toBe(1);
  });
});
