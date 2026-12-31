import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { materializeFixture } from "../fixtures.js";
import { getEvalTask } from "../tasks/index.js";
import {
  createRuntimeAdapterEvalRunner,
  preflightRuntimeAdapter,
  runRuntimeAdapterEvalTask,
} from "./runtime-adapter-runner.js";
import {
  ClaudeCodeAdapter,
  type RuntimeAdapter,
  type RuntimeProbeResult,
  type RuntimeRunInput,
  type RuntimeRunResult,
} from "../../services/harness/runtime-adapters/index.js";

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

/** Deterministic mock `claude` that speaks stream-json and applies a fixture edit. */
function writeMockClaudeScript(dir: string): string {
  const scriptPath = join(dir, "mock-claude");
  writeFileSync(
    scriptPath,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const resumeIdx = args.indexOf("--resume");
const sessionId = resumeIdx >= 0 ? args[resumeIdx + 1] : "sess_mock_eval_1";
const cwd = process.cwd();
const target = path.join(cwd, "src", "greet.js");
if (fs.existsSync(target)) {
  let text = fs.readFileSync(target, "utf8");
  // bugfix-typo-constant fixture: GREETNG → GREETING
  text = text.replaceAll("GREETNG", "GREETING");
  fs.writeFileSync(target, text);
}
const lines = [
  JSON.stringify({ type: "system", subtype: "init", session_id: sessionId }),
  JSON.stringify({
    type: "assistant",
    message: {
      content: [
        { type: "text", text: "fixing typo" },
        {
          type: "tool_use",
          id: "toolu_edit",
          name: "Edit",
          input: { path: "src/greet.js" },
        },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_edit",
          content: "patched",
          is_error: false,
        },
      ],
    },
  }),
  JSON.stringify({
    type: "result",
    subtype: "success",
    result: "fixed",
    session_id: sessionId,
    usage: {
      input_tokens: 30,
      output_tokens: 8,
      cache_read_input_tokens: 10,
    },
    total_cost_usd: 0.0012,
  }),
];
process.stdout.write(lines.join("\\n") + "\\n");
process.exit(0);
`,
    "utf8",
  );
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}

describe("runtime-adapter-runner", () => {
  it("preflight fails fast with an actionable install hint", async () => {
    const missing: RuntimeAdapter = {
      id: "claude-code",
      label: "Claude Code CLI",
      command: "claude",
      buildArgv: ({ prompt }) => ["-p", prompt],
      async probe(): Promise<RuntimeProbeResult> {
        return {
          id: "claude-code",
          available: false,
          command: "claude",
          detail: "'claude' was not found on PATH",
        };
      },
      async run(): Promise<RuntimeRunResult> {
        throw new Error("should not run");
      },
    };
    const result = await preflightRuntimeAdapter("claude-code", missing);
    expect(result.ok).toBe(false);
    expect(result.hint).toMatch(/Install Claude Code CLI/);
    expect(result.hint).toMatch(/claude login/);
  });

  it("executes an eval task end-to-end against a deterministic mock CLI", async () => {
    const binDir = tempDir("pos-mock-cli-");
    const mockClaude = writeMockClaudeScript(binDir);
    const task = getEvalTask("bugfix-typo-constant");
    const fixture = materializeFixture(task.fixtureId ?? task.id);
    temps.push(fixture.workspaceDir);

    const runner = createRuntimeAdapterEvalRunner({
      profile: "claude-code",
      id: "claude-code",
      command: mockClaude,
      which: () => mockClaude,
      persistSessions: true,
      timeoutMs: 15_000,
    });

    const { trace, grade } = await runRuntimeAdapterEvalTask({
      runner,
      ctx: { task, workspaceDir: fixture.workspaceDir },
    });

    expect(trace.error).toBeUndefined();
    expect(trace.timedOut).toBeUndefined();
    expect(trace.toolCalls.some((c) => c.name === "Edit" || c.name === "write_file")).toBe(
      true,
    );
    expect(trace.telemetry?.inputTokens).toBe(30);
    expect(trace.telemetry?.promptCacheHitTokens).toBe(10);
    expect(trace.filesWritten).toContain("src/greet.js");
    expect(grade.passed).toBe(true);
    expect(grade.failureTaxonomy).toBeNull();
    fixture.dispose();
  });

  it("accepts an injected adapter for CI without external auth", async () => {
    const task = getEvalTask("bugfix-typo-constant");
    const fixture = materializeFixture(task.fixtureId ?? task.id);
    temps.push(fixture.workspaceDir);

    const fake: RuntimeAdapter = {
      id: "claude-code",
      label: "ACP JSON-RPC Agent",
      command: "acp-agent",
      buildArgv: () => [],
      async probe() {
        return { id: "claude-code", available: true, command: "/bin/acp-agent" };
      },
      async run(input: RuntimeRunInput): Promise<RuntimeRunResult> {
        const { applyExpectedOverlay } = await import("../fixtures.js");
        applyExpectedOverlay(input.cwd, "bugfix-typo-constant");
        const events = [
          {
            type: "tool_start" as const,
            toolCallId: "t1",
            name: "Edit",
            input: { path: "src/greet.js" },
          },
          {
            type: "tool_end" as const,
            toolCallId: "t1",
            name: "Edit",
            output: "ok",
          },
          {
            type: "file_diff" as const,
            path: "src/greet.js",
            kind: "update" as const,
          },
          {
            type: "usage" as const,
            usage: {
              inputTokens: 5,
              outputTokens: 2,
              promptCacheHitTokens: 1,
            },
          },
          { type: "done" as const, result: "fixed", sessionId: "acp_1" },
        ];
        for (const event of events) input.onEvent?.(event);
        return {
          ok: true,
          cancelled: false,
          timedOut: false,
          exitCode: 0,
          resultText: "fixed",
          sessionId: "acp_1",
          usage: {
            inputTokens: 5,
            outputTokens: 2,
            promptCacheHitTokens: 1,
          },
          events,
        };
      },
    };

    const runner = createRuntimeAdapterEvalRunner({
      profile: "acp",
      adapter: fake,
      id: "acp",
    });
    const { trace, grade } = await runRuntimeAdapterEvalTask({
      runner,
      ctx: { task, workspaceDir: fixture.workspaceDir },
    });
    expect(trace.telemetry?.promptCacheHitTokens).toBe(1);
    expect(grade.passed).toBe(true);
    fixture.dispose();
  });

  it("registers --runner aliases for claude-code, codex, acp, and grok-build", async () => {
    const { EVAL_RUNNER_ALIASES, canonicalRunnerId, normalizeRunnerAlias } =
      await import("./resolve-runner.js");
    expect(EVAL_RUNNER_ALIASES).toContain("claude-code");
    expect(EVAL_RUNNER_ALIASES).toContain("codex");
    expect(EVAL_RUNNER_ALIASES).toContain("acp");
    expect(EVAL_RUNNER_ALIASES).toContain("grok-build");
    expect(canonicalRunnerId(normalizeRunnerAlias("path-c-acp"))).toBe("acp");
    expect(canonicalRunnerId(normalizeRunnerAlias("path-b-codex"))).toBe("codex");
    expect(canonicalRunnerId(normalizeRunnerAlias("path-c-grok-build"))).toBe(
      "grok-build",
    );
  });
});

describe("ClaudeCodeAdapter via runtime-adapter-runner session resume", () => {
  it("uses durable session store across runner turns when followUps exist", async () => {
    const binDir = tempDir("pos-mock-cli-resume-");
    const mockClaude = writeMockClaudeScript(binDir);
    const workspaceDir = tempDir("pos-eval-ws-");
    mkdirSync(join(workspaceDir, "src"), { recursive: true });
    writeFileSync(
      join(workspaceDir, "src", "greet.js"),
      'export const GREETNG = "hello";\n',
      "utf8",
    );

    const adapter = new ClaudeCodeAdapter({
      command: mockClaude,
      which: () => mockClaude,
      persistSessions: true,
    });
    const runner = createRuntimeAdapterEvalRunner({
      profile: "claude-code",
      adapter,
      persistSessions: true,
    });

    const task = {
      ...getEvalTask("bugfix-typo-constant"),
      followUps: ["confirm the fix"],
      grading: {
        fileAssertions: [
          { path: "src/greet.js", contains: ["GREETING"], notContains: ["GREETNG"] },
        ],
      },
    };

    const first = await runner.runTask({ task, workspaceDir });
    expect(first.error).toBeUndefined();
    expect(first.turns).toBe(2);
  });
});
