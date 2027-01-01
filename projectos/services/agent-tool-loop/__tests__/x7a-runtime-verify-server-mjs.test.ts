/**
 * X7-A Fix 1 — `server.mjs` / runtime entrypoint edits must always fire
 * `verifyRuntimeIfApplicable` and increment `runtimeVerifyTriggers` before
 * `completed`, injecting a repair diagnostic on failure.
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
import { afterEach, describe, expect, it, vi } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  buildDefaultRuntimeVerifyCheck,
  createLazyCapabilityBridgeRuntime,
  disposeLazyCapabilityBridge,
  isStrongRuntimeEntrypoint,
  lazyVerifyRuntimeIfApplicable,
  normalizeChangedPaths,
  pickRuntimeEntrypoint,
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

function tempWorkspace(withGit = true): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x7a-runtime-"));
  roots.push(root);
  writeFileSync(
    join(root, "server.mjs"),
    [
      "import http from 'node:http';",
      "const port = Number(process.env.PORT || 0);",
      "const server = http.createServer((req, res) => {",
      "  if (req.url === '/health') {",
      "    res.writeHead(200, { 'content-type': 'application/json' });",
      "    res.end(JSON.stringify({ ok: true }));",
      "    return;",
      "  }",
      "  if (req.url === '/api/events') {",
      "    // Intentionally NOT SSE — runtime verify must catch this.",
      "    res.writeHead(200, { 'content-type': 'application/json' });",
      "    res.end(JSON.stringify({ ok: true, events: ['ready'] }));",
      "    return;",
      "  }",
      "  res.writeHead(404); res.end('missing');",
      "});",
      "server.listen(port, '127.0.0.1', () => {",
      "  console.log('listening on ' + (server.address()?.port ?? port));",
      "});",
      "",
    ].join("\n"),
    "utf8",
  );
  if (withGit) {
    spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
    spawnSync("git", ["config", "user.email", "x7a@test"], {
      cwd: root,
      encoding: "utf8",
    });
    spawnSync("git", ["config", "user.name", "x7a"], {
      cwd: root,
      encoding: "utf8",
    });
    spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
    spawnSync("git", ["commit", "-m", "init"], {
      cwd: root,
      encoding: "utf8",
    });
  }
  return root;
}

function policyForRoot() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["server.mjs", "."],
    }),
    allowedReadPaths: ["server.mjs", ".", "src"],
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
    id: "x7a-runtime",
    passed: false,
    verdict: "fail",
    readyMs: 1,
    totalMs: 5,
    port: null,
    buildOk: null,
    endpoints: [],
    failingUrls: ["http://127.0.0.1/api/events"],
    errors: ["SSE drain hung / not event-stream"],
    logTail: { stdout: "", stderr: "timeout" },
    summary: "SSE drain hung on /api/events",
    summaryJson: '{"passed":false}',
  };
}

describe("X7-A runtime entrypoint helpers", () => {
  it("normalizes paths and prefers root server.* entrypoints", () => {
    expect(
      normalizeChangedPaths([
        "./server.mjs",
        "server.mjs",
        "src\\math.ts",
        "",
      ]),
    ).toEqual(["server.mjs", "src/math.ts"]);
    expect(
      pickRuntimeEntrypoint(["src/util.ts", "server.mjs", "app.ts"]),
    ).toBe("server.mjs");
    expect(isStrongRuntimeEntrypoint("server.mjs")).toBe(true);
    expect(isStrongRuntimeEntrypoint("src/server.ts")).toBe(true);
    expect(isStrongRuntimeEntrypoint("app.mjs")).toBe(true);
    expect(isStrongRuntimeEntrypoint("proxy.ts")).toBe(true);
    expect(isStrongRuntimeEntrypoint("src/index.ts")).toBe(false);
    expect(isStrongRuntimeEntrypoint("src/math.ts")).toBe(false);
    const check = buildDefaultRuntimeVerifyCheck({
      workspaceRoot: "/tmp",
      matchedPaths: ["server.mjs"],
    });
    expect(check.start?.command).toContain("server.mjs");
    expect(check.endpoints.some((e) => e.name === "sse-stream")).toBe(true);
  });

  it("increments runtimeVerifyTriggers for server.mjs even without a wired check/hook", async () => {
    const root = tempWorkspace(false);
    const runtime = createLazyCapabilityBridgeRuntime({
      workspaceRoot: root,
      bridgeOptions: {
        lspResolveBinary: () => null,
      },
    });

    // No runtimeVerifyCheck and no runRuntimeSelfCheck hook — X6 left this
    // path throwing → triggers stayed 0. X7-A must synthesize a default check
    // (or fail closed) and always count the applicable attempt.
    const result = await lazyVerifyRuntimeIfApplicable({
      runtime,
      changedPaths: ["server.mjs"],
      maxDiagnosticTokens: 200,
    });

    expect(result).not.toBeNull();
    expect(result?.applicable).toBe(true);
    expect(result?.skipped).toBe(false);
    expect(runtime.runtimeVerifyTriggers).toBeGreaterThan(0);
    // Default boot of the fixture server should catch non-SSE /api/events.
    expect(result?.report?.passed).toBe(false);
    expect((result?.diagnostic ?? "").length).toBeGreaterThan(0);
    expect(
      Math.ceil((result?.diagnostic ?? "").length / 4),
    ).toBeLessThanOrEqual(200);

    await disposeLazyCapabilityBridge(runtime);
  }, 30_000);

  it("still skips pure library paths with zero triggers", async () => {
    const root = tempWorkspace(false);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/math.ts"), "export const n = 1;\n", "utf8");
    const runtime = createLazyCapabilityBridgeRuntime({
      workspaceRoot: root,
      bridgeOptions: { lspResolveBinary: () => null },
    });
    const result = await lazyVerifyRuntimeIfApplicable({
      runtime,
      changedPaths: ["src/math.ts"],
    });
    expect(result?.applicable === false || result === null).toBe(true);
    expect(runtime.runtimeVerifyTriggers).toBe(0);
    await disposeLazyCapabilityBridge(runtime);
  });
});

describe("X7-A live loop: server.mjs pre-finish runtime verify", () => {
  it("fires verify + repair before completed when server.mjs is in git diff", async () => {
    const root = tempWorkspace(true);
    const runRuntimeSelfCheck = vi.fn(async () => failReport());

    const model = new ScriptedModel([
      {
        output: "edit server",
        toolCalls: [
          {
            id: "w1",
            name: "write_file",
            arguments: {
              path: "server.mjs",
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

    const frozen = "X7A_RUNTIME_FROZEN_SYSTEM";
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x7a_server_mjs",
      userPrompt: "Fix SSE drain in server.mjs",
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: false,
      editOscillationBreaker: false,
      // Default-on capability bridge; only inject the failing self-check hook.
      capabilityBridge: {
        enabled: true,
        bridgeOptions: {
          lspResolveBinary: () => null,
          hooks: { runRuntimeSelfCheck },
        },
      },
      budget: { maxTurns: 6 },
      systemPrompt: frozen,
    });

    expect(result.status).toBe("completed");
    expect(result.runtimeVerifyTriggers ?? 0).toBeGreaterThan(0);
    expect(runRuntimeSelfCheck).toHaveBeenCalled();
    for (const req of model.requests) {
      const sys = req.messages.find((m) => m.role === "system");
      expect(sys?.content ?? req.systemPrompt).toBe(frozen);
    }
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

  it("default capabilityBridge (no custom check) still increments triggers for server.mjs", async () => {
    const root = tempWorkspace(true);
    const model = new ScriptedModel([
      {
        output: "edit server",
        toolCalls: [
          {
            id: "w1",
            name: "write_file",
            arguments: {
              path: "server.mjs",
              contents: readBrokenServer(),
            },
          },
        ],
      },
      { output: "trying finish", finishReason: "stop" },
      { output: "repaired finish", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x7a_default_check",
      userPrompt: "Fix SSE drain in server.mjs",
      model,
      policy: policyForRoot(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: false,
      editOscillationBreaker: false,
      // capabilityBridge omitted → default ON, no runtimeVerifyCheck.
      budget: { maxTurns: 6 },
      systemPrompt: "X7A_DEFAULT_CHECK",
    });

    expect(result.runtimeVerifyTriggers ?? 0).toBeGreaterThan(0);
    const repairSeen = model.requests.some((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes("[RUNTIME_VERIFY_FAILED]"),
      ),
    );
    expect(repairSeen).toBe(true);
  }, 45_000);
});

function readBrokenServer(): string {
  return [
    "import http from 'node:http';",
    "const port = Number(process.env.PORT || 0);",
    "const server = http.createServer((req, res) => {",
    "  if (req.url === '/health') {",
    "    res.writeHead(200, {'content-type':'application/json'});",
    "    res.end(JSON.stringify({ ok: true }));",
    "    return;",
    "  }",
    "  if (req.url === '/api/events') {",
    "    res.writeHead(200, {'content-type':'application/json'});",
    "    res.end(JSON.stringify({ ok: true, events: ['ready'] }));",
    "    return;",
    "  }",
    "  res.writeHead(404); res.end('x');",
    "});",
    "server.listen(port, '127.0.0.1');",
    "",
  ].join("\n");
}
