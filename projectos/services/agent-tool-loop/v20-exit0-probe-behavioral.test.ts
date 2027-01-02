/**
 * Path C V20 — exit-0 repetitive no-edit bash circuit breaker + JS/runtime
 * DiffVerifier behavioral verification gate (beyond `node --check`).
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

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { DEFAULT_CODING_SYSTEM_PROMPT } from "./coding-discipline/system-prompt.js";
import { runAgentToolLoop } from "./loop-engine.js";
import { assertPrefixCacheSafe } from "./model-tiering/prefix-stability.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "./types.js";
import type { VerificationReport } from "./verifier/types.js";
import {
  createDeadEndCircuitBreaker,
  fingerprintBashProbe,
  hasSoftFailureSignal,
  normalizeProbeOutput,
} from "./watchdog/dead-end-circuit-breaker.js";
import {
  looksLikeHttpSseServerSource,
  runWorkspaceVerification,
  autoDetectTestCommand,
} from "./verifier/workspace-verification.js";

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

const roots: string[] = [];

function tempWorkspace(prefix = "pos-v20-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("V20 exit-0 repetitive no-edit bash circuit breaker", () => {
  it("pivots after 3× exit-0 ECONNREFUSED probes with no source edits (KV prefix untouched)", () => {
    const breaker = createDeadEndCircuitBreaker({
      repetitiveBashThreshold: 3,
      noEditBashHardBlockThreshold: 5,
    });
    const args = {
      command:
        "node -e \"fetch('http://127.0.0.1:9/api/events').catch(e=>console.log('keepalive during drain'))\"",
    };
    const pivots = [];
    for (let i = 0; i < 3; i += 1) {
      pivots.push(
        breaker.observeBashResult({
          toolName: "bash",
          arguments: args,
          ok: true,
          content: `keepalive during drain: Error: connect ECONNREFUSED 127.0.0.1:9\n`,
          turn: i + 1,
        }),
      );
    }
    expect(pivots[0]).toBeNull();
    expect(pivots[1]).toBeNull();
    expect(pivots[2]?.kind).toBe("pivot");
    expect(pivots[2]?.userMessage).toMatch(/ZERO source edits/i);
    expect(pivots[2]?.userMessage).toMatch(/official workspace tests/i);
    expect(pivots[2]?.userMessage).not.toMatch(/^system:/i);
    expect(breaker.getNoEditProbePivotCount()).toBe(1);
  });

  it("pivots after 3× exit-0 `{ ok: false }` soft-fail probes", () => {
    const breaker = createDeadEndCircuitBreaker({
      repetitiveBashThreshold: 3,
    });
    const args = { command: "node scripts/probe-idempotency.mjs" };
    let last = null;
    for (let i = 0; i < 3; i += 1) {
      last = breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: true,
        content: `g/h { ok: false, error: 'sync' }\n`,
        turn: i + 1,
      });
    }
    expect(last?.kind).toBe("pivot");
    expect(last?.userMessage).toMatch(/Stop re-running the same probe/i);
  });

  it("hard-blocks duplicate spin at ≥5 no-edit repetitive probes after prior pivot", () => {
    const breaker = createDeadEndCircuitBreaker({
      repetitiveBashThreshold: 3,
      noEditBashHardBlockThreshold: 5,
    });
    const args = {
      command: "curl -s http://127.0.0.1:9/health || true",
    };
    const content = "keepalive during drain: ECONNREFUSED\n";

    for (let i = 0; i < 3; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: true,
        content,
        turn: i + 1,
      });
    }
    expect(breaker.getNoEditProbePivotCount()).toBe(1);

    // 4th probe still allowed (observe continues streak).
    expect(
      breaker.maybeBlockBash({ toolName: "bash", arguments: args }),
    ).toBeNull();
    breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: true,
      content,
      turn: 4,
    });

    // 5th probe hard-blocked before execution.
    const blocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: args,
    });
    expect(blocked).not.toBeNull();
    expect(blocked!.blocked).toBe(true);
    expect(blocked!.reason).toBe("repetitive_no_edit_probe");
    expect(blocked!.content).toMatch(/hard-blocked/i);
    expect(blocked!.content).toMatch(/ZERO source edits|Stop re-running/i);
  });

  it("resets no-edit probe streak after intervening edit_file", () => {
    const breaker = createDeadEndCircuitBreaker({
      repetitiveBashThreshold: 3,
      noEditBashHardBlockThreshold: 5,
    });
    const args = { command: "node --test test.mjs" };
    const content = "ok: false ECONNREFUSED\n";
    for (let i = 0; i < 2; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: true,
        content,
        turn: i + 1,
      });
    }
    expect(breaker.getNoEditProbeStreak()).toBe(2);

    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "server.mjs", old_string: "a", new_string: "b" },
      ok: true,
      content: "ok",
    });
    expect(breaker.getNoEditProbeStreak()).toBe(0);
    expect(breaker.getNoEditProbePivotCount()).toBe(0);

    const third = breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: true,
      content,
      turn: 3,
    });
    expect(third).toBeNull();
    expect(breaker.getNoEditProbeStreak()).toBe(1);
    expect(
      breaker.maybeBlockBash({ toolName: "bash", arguments: args }),
    ).toBeNull();
  });

  it("normalizes ports/PIDs so exit-0 probe fingerprints match across runs", () => {
    const a = normalizeProbeOutput(
      "keepalive during drain: connect ECONNREFUSED 127.0.0.1:54321 pid=9981",
    );
    const b = normalizeProbeOutput(
      "keepalive during drain: connect ECONNREFUSED 127.0.0.1:12345 pid=10002",
    );
    expect(a).toBe(b);
    expect(hasSoftFailureSignal("g/h { ok: false, error: 'sync' }")).toBe(true);
    expect(
      fingerprintBashProbe({
        toolName: "bash",
        arguments: { command: "curl http://127.0.0.1:9/health" },
        content: "ECONNREFUSED 127.0.0.1:9",
      }),
    ).toBe(
      fingerprintBashProbe({
        toolName: "bash",
        arguments: { command: "curl http://127.0.0.1:9/health" },
        content: "ECONNREFUSED 127.0.0.1:9",
      }),
    );
  });
});

describe("V20 JS/runtime DiffVerifier behavioral gate", () => {
  it("does NOT treat node --check alone as full behavioral verification for SSE server", async () => {
    const root = tempWorkspace("pos-v20-sse-");
    writeFileSync(
      join(root, "server.mjs"),
      [
        "import http from 'node:http';",
        "const server = http.createServer((req, res) => {",
        "  if (req.url === '/api/events') {",
        "    res.writeHead(200, { 'content-type': 'text/event-stream' });",
        "    res.write('data: ok\\n\\n');",
        "    return;",
        "  }",
        "  res.end('ok');",
        "});",
        "server.listen(0);",
        "",
      ].join("\n"),
      "utf8",
    );

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      fallbackDiffs: [
        {
          path: "server.mjs",
          diff: "+export\n",
        },
      ],
      typecheck: true,
      runTests: true,
      verificationCache: false,
      runner: async ({ command, args }) => {
        if (command === process.execPath && args[0] === "--check") {
          return {
            exitCode: 0,
            stdout: "",
            stderr: "",
            durationMs: 2,
          };
        }
        return {
          exitCode: 0,
          stdout: "ok",
          stderr: "",
          durationMs: 2,
        };
      },
    });

    expect(report.passed).toBe(true);
    expect(report.behavioralIncomplete).toBe(true);
    expect(report.testsSkipped).toBe(true);
    expect(
      report.notes?.some((n) => /behavioral verification incomplete/i.test(n)),
    ).toBe(true);
    expect(
      report.notes?.some((n) => /http\/sse server source detected/i.test(n)),
    ).toBe(true);
    expect(looksLikeHttpSseServerSource(
      "res.writeHead(200, { 'content-type': 'text/event-stream' })",
    )).toBe(true);
  });

  it("runs workspace *.test.mjs and clears behavioralIncomplete when tests pass", async () => {
    const root = tempWorkspace("pos-v20-tests-");
    writeFileSync(
      join(root, "server.mjs"),
      "export function ok() { return 1 }\n",
      "utf8",
    );
    writeFileSync(
      join(root, "server.test.mjs"),
      [
        "import test from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import { ok } from './server.mjs';",
        "test('ok', () => { assert.equal(ok(), 1); });",
        "",
      ].join("\n"),
      "utf8",
    );

    const detected = autoDetectTestCommand(root);
    expect(detected).not.toBeNull();
    expect(detected).toContain("server.test.mjs");

    const spawned: string[] = [];
    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      fallbackDiffs: [
        {
          path: "server.mjs",
          diff: "-return 0\n+return 1\n",
        },
      ],
      typecheck: true,
      runTests: true,
      verificationCache: false,
      runner: async ({ command, args }) => {
        spawned.push([command, ...args].join(" "));
        if (command === process.execPath && args[0] === "--check") {
          return { exitCode: 0, stdout: "", stderr: "", durationMs: 1 };
        }
        if (args.includes("--test") || args.includes("server.test.mjs")) {
          return {
            exitCode: 0,
            stdout: "ok 1 - ok\n",
            stderr: "",
            durationMs: 5,
          };
        }
        return { exitCode: 0, stdout: "", stderr: "", durationMs: 1 };
      },
    });

    expect(report.passed).toBe(true);
    expect(report.behavioralIncomplete).toBeUndefined();
    expect(report.testsSkipped).toBeUndefined();
    expect(spawned.some((s) => s.includes("--test"))).toBe(true);
  });

  it("keeps V20 system prompt cache-safe and mentions HTTP/SSE runtime guidance", () => {
    expect(() => assertPrefixCacheSafe(DEFAULT_CODING_SYSTEM_PROMPT)).not.toThrow();
    expect(DEFAULT_CODING_SYSTEM_PROMPT).toMatch(/HTTP\/SSE/i);
    expect(DEFAULT_CODING_SYSTEM_PROMPT).toMatch(/AbortController/i);
    expect(DEFAULT_CODING_SYSTEM_PROMPT).toMatch(/official tests pass/i);
  });

  it("loop injects one bounded behavioral nudge after syntax-only DiffVerifier, then completes after runtime probe", async () => {
    const root = tempWorkspace("pos-v20-loop-");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src/server.mjs"),
      "import http from 'node:http';\nhttp.createServer().listen(0);\n",
      "utf8",
    );

    let verifyCalls = 0;
    const syntaxOnlyReport = (): VerificationReport => ({
      passed: true,
      behavioralIncomplete: true,
      typecheckErrors: [],
      testFailures: [],
      testsSkipped: true,
      diffSummary: {
        changedFiles: ["src/server.mjs"],
        unifiedDiff: "+sse\n",
        truncated: false,
        source: "workspace_fallback",
      },
      durationMs: 5,
      notes: [
        "js syntax check: node --check on 1 changed runtime file(s)",
        "behavioral verification incomplete",
      ],
    });

    const model = new ScriptedModel([
      {
        output: "edit server",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/server.mjs",
              contents:
                "import http from 'node:http';\n" +
                "http.createServer((req,res)=>{\n" +
                "  res.writeHead(200,{'content-type':'text/event-stream'});\n" +
                "  res.end();\n" +
                "}).listen(0);\n",
            },
          },
        ],
      },
      // First finish attempt → DiffVerifier syntax-only → behavioral nudge.
      { output: "done after syntax", finishReason: "stop" },
      // After nudge: run a real HTTP/SSE behavioral probe.
      {
        output: "runtime probe",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: {
              command:
                "node -e \"fetch('http://127.0.0.1:9/api/events').catch(()=>{})\"",
            },
          },
        ],
      },
      { output: "verified e2e", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v20-behavioral",
      userPrompt: "Fix SSE drain on server.mjs",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", "."],
      },
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      // Isolate DiffVerifier behavioral nudge from X6/X7 RuntimeVerifier boot.
      capabilityBridge: false,
      cleanContextMidRunCritic: false,
      budget: { maxTurns: 8, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        runTests: false,
        cleanContextCritic: false,
        runVerification: async () => {
          verifyCalls += 1;
          return syntaxOnlyReport();
        },
      },
    });

    expect(result.status).toBe("completed");
    expect(verifyCalls).toBeGreaterThanOrEqual(1);
    const allUserSnippets = model.requests.flatMap((req, idx) =>
      req.messages
        .filter((m) => m.role === "user")
        .map((m) => `[${idx}] ${String(m.content).slice(0, 240)}`),
    );
    const nudgeRequest = model.requests.find((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          /behavioral verification|node --check|HTTP \+ SSE|consolidated/i.test(
            m.content,
          ),
      ),
    );
    expect(
      nudgeRequest,
      `verifyCalls=${verifyCalls} status=${result.status} stop=${result.stopReason} users=${JSON.stringify(allUserSnippets)}`,
    ).toBeDefined();
    // System prefix never mutated mid-run with the nudge.
    const systemMessages = model.requests.flatMap((req) =>
      req.messages.filter((m) => m.role === "system"),
    );
    for (const msg of systemMessages) {
      expect(String(msg.content)).not.toMatch(/behavioral verification:/i);
    }
  });
});
