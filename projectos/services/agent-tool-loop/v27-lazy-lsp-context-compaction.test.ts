/**
 * V27 Track A — code_intel LSP actions + long-horizon contextCompaction
 * loop integration.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { disposeAllTsLanguageServices } from "../harness/ts-language-service.js";
import { runAgentToolLoop } from "./loop-engine.js";
import { codeIntelTool } from "./tools/code-intel.js";
import type {
  AgentLoopMessage,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolExecutionContext,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "./types.js";

const roots: string[] = [];

afterEach(() => {
  disposeAllTsLanguageServices();
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-v27-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ["src/**/*.ts"],
    }),
    "utf8",
  );
  writeFileSync(
    join(root, "src/math.ts"),
    [
      "/** Multiply. */",
      "export function mul(a: number, b: number): number {",
      "  return a * b;",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/app.ts"),
    [
      'import { mul } from "./math.js";',
      "",
      "export function square(n: number): number {",
      "  return mul(n, n);",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_v27",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      allowedReadPaths: ["src"],
    },
    permissionRules: [],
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

describe("V27 code_intel LSP actions", () => {
  it("go_to_definition / find_references / hover_signature / workspace_symbols", async () => {
    const root = tempWorkspace();
    const ctx = ctxFor(root);
    const mulCol = "  return mul(n, n);".indexOf("mul") + 1;

    const def = await codeIntelTool.execute(
      {
        action: "go_to_definition",
        path: "src/app.ts",
        line: 4,
        column: mulCol,
      },
      ctx,
    );
    expect(def.ok).toBe(true);
    expect(def.content).toContain("src/math.ts");
    expect(def.content).toContain("mul");

    const refs = await codeIntelTool.execute(
      {
        action: "find_references",
        path: "src/math.ts",
        line: 2,
        column: "export function mul(a: number, b: number): number {".indexOf("mul") + 1,
        maxResults: 10,
      },
      ctx,
    );
    expect(refs.ok).toBe(true);
    expect(refs.content).toMatch(/src\/(?:math|app)\.ts/);

    const hover = await codeIntelTool.execute(
      {
        action: "hover_signature",
        path: "src/math.ts",
        line: 2,
        column: "export function mul(a: number, b: number): number {".indexOf("mul") + 1,
      },
      ctx,
    );
    expect(hover.ok).toBe(true);
    expect(hover.content.toLowerCase()).toMatch(/mul|function|number/);
    expect(hover.content).toMatch(/Multiply/i);

    const symbols = await codeIntelTool.execute(
      {
        action: "workspace_symbols",
        query: "mul",
        maxResults: 5,
      },
      ctx,
    );
    expect(symbols.ok).toBe(true);
    expect(symbols.content).toContain("mul");
  });
});

describe("V27 contextCompaction loop integration", () => {
  it("compacts stale read outputs, preserves prefix, reports telemetry", async () => {
    const root = tempWorkspace();
    // Seed a long prior transcript so turn/token thresholds trip on turn 1.
    const bulky = Array.from(
      { length: 100 },
      (_, i) => `${i + 1}| const v${i} = ${i};`,
    ).join("\n");
    const prior: AgentLoopMessage[] = [
      { role: "system", content: "SYS_PREFIX_BYTE_STABLE" },
      { role: "user", content: "USER_TASK_BYTE_STABLE" },
    ];
    for (let t = 1; t <= 14; t += 1) {
      const id = `seed_${t}`;
      prior.push({
        role: "assistant",
        content: `seed ${t}`,
        toolCalls: [
          {
            id,
            name: t === 4 ? "edit_file" : "read_file",
            arguments: { path: `src/seed${t}.ts` },
          },
        ],
      });
      prior.push({
        role: "tool",
        toolCallId: id,
        content:
          t === 4
            ? "diff --git a/src/seed4.ts b/src/seed4.ts\n@@ -1 +1,2 @@\n+export const x = 1;\n"
            : bulky,
      });
    }

    const systemBefore = prior[0]!.content;
    const userBefore = prior[1]!.content;
    const editBodyBefore = prior.find(
      (m) =>
        m.role === "tool" &&
        typeof m.content === "string" &&
        m.content.includes("diff --git"),
    )!.content;

    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      { output: "done after compaction", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_v27_compact",
      userPrompt: "continue",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src"],
      },
      sessionMessages: prior,
      // Disable watermark micro-compactor so we isolate V27 long-horizon.
      contextCompactor: false,
      contextCompaction: {
        enabled: true,
        turnThreshold: 4,
        keepRecentTurns: 6,
        tokenThreshold: 1,
        minCharsToCompact: 50,
      },
      includeBuiltins: true,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 2, maxWallClockMs: 30_000 },
    });

    expect(result.status).toBe("completed");
    expect(result.compactedToolOutputs).toBeGreaterThan(0);
    expect(result.compactedCharsSaved).toBeGreaterThan(0);

    const req = model.requests[0]!;
    expect(req.messages[0]!.content).toBe(systemBefore);
    expect(req.messages[1]!.content).toBe(userBefore);

    // Edit diff preserved somewhere in the transcript.
    const editStillPresent = req.messages.some(
      (m) => m.role === "tool" && m.content.includes("diff --git"),
    );
    expect(editStillPresent).toBe(true);
    const editMsg = req.messages.find(
      (m) => m.role === "tool" && m.content.includes("diff --git"),
    )!;
    expect(editMsg.content).toBe(editBodyBefore);

    // At least one stale read was stubbed.
    expect(
      req.messages.some(
        (m) => m.role === "tool" && m.content.startsWith("[compacted read_file"),
      ),
    ).toBe(true);

    expect(
      events.some(
        (e) =>
          e.kind === "compaction" &&
          e.compacted === true &&
          e.reason.includes("V27 long-horizon"),
      ),
    ).toBe(true);
  });

  it("opt-out via contextCompaction: false leaves bulky reads intact", async () => {
    const root = tempWorkspace();
    const bulky = "LINE\n".repeat(80);
    const prior: AgentLoopMessage[] = [
      { role: "system", content: "SYS" },
      { role: "user", content: "TASK" },
    ];
    for (let t = 1; t <= 14; t += 1) {
      const id = `n_${t}`;
      prior.push({
        role: "assistant",
        content: `t${t}`,
        toolCalls: [
          { id, name: "read_file", arguments: { path: `src/n${t}.ts` } },
        ],
      });
      prior.push({ role: "tool", toolCallId: id, content: bulky });
    }

    const model = new ScriptedModel([
      { output: "done", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_v27_off",
      userPrompt: "continue",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src"],
      },
      sessionMessages: prior,
      contextCompactor: false,
      contextCompaction: false,
      includeBuiltins: true,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      budget: { maxTurns: 2, maxWallClockMs: 30_000 },
    });

    expect(result.compactedToolOutputs ?? 0).toBe(0);
    const req = model.requests[0]!;
    expect(
      req.messages.some(
        (m) => m.role === "tool" && m.content.startsWith("[compacted "),
      ),
    ).toBe(false);
  });
});
