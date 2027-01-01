/**
 * Milestone X3-C / X5-C — Unified Harness Capability Bridge unit tests.
 *
 * Deterministic coverage for lazy init, code-intel / runtime / MCP / ADR /
 * experience facades, telemetry, secret redaction, dispose teardown, and the
 * X5-C runtime/symbol/experience wiring.
 * Never hardcodes real API keys or secrets beyond synthetic placeholders.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
  IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS,
  TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS,
  VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS,
  createCapabilityBridge,
  type CapabilityBridge,
} from "../x3-capability-bridge.js";
import { estimateRepoLessonTokens } from "../experience-compounding-hook.js";
import { SymbolGraph } from "../../code-intel/index.js";
import type { LspPool } from "../../code-intel/index.js";
import type { RuntimeVerificationReport } from "../../runtime-verifier/index.js";
import type { AdrDecisionRecord } from "../../next-gen-bot/adr-memory-sync.js";
import { estimatePreferenceTokens } from "../../next-gen-bot/adr-memory-sync.js";

const roots: string[] = [];
const bridges: CapabilityBridge[] = [];

afterEach(async () => {
  while (bridges.length > 0) {
    const bridge = bridges.pop();
    if (!bridge) continue;
    try {
      await bridge.dispose();
    } catch {
      // ignore double-dispose / already disposed
    }
  }
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x3c-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function write(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function track(bridge: CapabilityBridge): CapabilityBridge {
  bridges.push(bridge);
  return bridge;
}

function seedCodeRepo(root: string): void {
  write(
    root,
    "src/math.ts",
    [
      "/** Multiply two numbers. */",
      "export function mul(a: number, b: number): number {",
      "  return a * b;",
      "}",
      "",
      "export function square(n: number): number {",
      "  return mul(n, n);",
      "}",
      "",
    ].join("\n"),
  );
  write(
    root,
    "src/app.ts",
    [
      'import { mul, square } from "./math.js";',
      "",
      "export function run(n: number): number {",
      "  return square(mul(n, 2));",
      "}",
      "",
    ].join("\n"),
  );
  write(root, "README.md", "# Demo\n\nCapability bridge fixture.\n");
}

function sampleAdr(partial?: Partial<AdrDecisionRecord>): AdrDecisionRecord {
  return {
    id: "adr_demo_1",
    title: "Keep auth session helper stable",
    why: "Session tokens are a shared contract",
    invariant: "Preserve createSessionToken signature",
    boundPaths: ["src/auth/session.ts"],
    boundSymbols: ["createSessionToken"],
    commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    stale: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

function passReport(
  overrides: Partial<RuntimeVerificationReport> = {},
): RuntimeVerificationReport {
  return {
    id: "test",
    passed: true,
    verdict: "pass",
    totalMs: 12,
    readyMs: 3,
    port: 3456,
    buildOk: null,
    endpoints: [],
    failingUrls: [],
    errors: [],
    logTail: { stdout: "", stderr: "" },
    summary: "PASS runtime-self-check",
    summaryJson: '{"verdict":"pass"}',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Construction / lazy init
// ---------------------------------------------------------------------------

describe("createCapabilityBridge — lazy init", () => {
  it("constructs with zero subsystem initialization", () => {
    const root = tempRoot();
    const createSymbolGraph = vi.fn(() => {
      throw new Error("should not construct graph at create time");
    });
    const createMcpHotplugRegistry = vi.fn(() => {
      throw new Error("should not construct mcp registry at create time");
    });

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: { createSymbolGraph, createMcpHotplugRegistry },
      }),
    );

    const telemetry = bridge.getBridgeTelemetry();
    expect(telemetry.disposed).toBe(false);
    expect(telemetry.initialized.codeIntel).toBe(false);
    expect(telemetry.initialized.mcp).toBe(false);
    expect(telemetry.initialized.adr).toBe(false);
    expect(telemetry.initialized.experience).toBe(false);
    expect(telemetry.initialized.incrementalSymbolCache).toBe(false);
    expect(telemetry.invocations.queryCodeIntel).toBe(0);
    expect(telemetry.invocations.selectImpactConeTests).toBe(0);
    expect(telemetry.invocations.verifyRuntimeIfApplicable).toBe(0);
    expect(createSymbolGraph).not.toHaveBeenCalled();
    expect(createMcpHotplugRegistry).not.toHaveBeenCalled();
  });

  it("rejects an empty workspaceRoot", () => {
    expect(() => createCapabilityBridge({ workspaceRoot: "  " })).toThrow(
      /workspaceRoot/i,
    );
  });
});

// ---------------------------------------------------------------------------
// code-intel
// ---------------------------------------------------------------------------

describe("queryCodeIntel", () => {
  it("indexes on first call and returns budget-respecting RAG hits", async () => {
    const root = tempRoot();
    seedCodeRepo(root);

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        // Force SymbolGraph fallback path (no real language servers in CI).
        lspResolveBinary: () => null,
      }),
    );

    expect(bridge.getBridgeTelemetry().initialized.codeIntel).toBe(false);

    const result = await bridge.queryCodeIntel("mul", 400);
    expect(result.query).toBe("mul");
    expect(result.maxTokenBudget).toBe(400);
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.tokenEstimate).toBeLessThanOrEqual(400);
    expect(result.symbols.some((symbol) => symbol.name === "mul")).toBe(true);
    expect(result.graphStats.indexed).toBeGreaterThan(0);
    expect(result.ragStats.symbols).toBeGreaterThan(0);
    expect(result.lspFallbackUsed).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    const telemetry = bridge.getBridgeTelemetry();
    expect(telemetry.initialized.codeIntel).toBe(true);
    expect(telemetry.invocations.queryCodeIntel).toBe(1);
    expect(telemetry.fallbacks.codeIntelLsp).toBeGreaterThanOrEqual(1);
    expect(telemetry.tokenBudgets.lastCodeIntelBudget).toBe(400);
    expect(telemetry.tokenBudgets.lastCodeIntelTokenEstimate).toBe(
      result.tokenEstimate,
    );
    expect(telemetry.latency.lastQueryCodeIntelMs).toBe(result.latencyMs);
  });

  it("reuses initialized code-intel on subsequent queries", async () => {
    const root = tempRoot();
    seedCodeRepo(root);
    let graphCreates = 0;

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        lspResolveBinary: () => null,
        hooks: {
          createSymbolGraph: (workspaceRoot) => {
            graphCreates += 1;
            return new SymbolGraph({ root: workspaceRoot });
          },
        },
      }),
    );

    await bridge.queryCodeIntel("square", 500);
    await bridge.queryCodeIntel("run", 500);
    expect(graphCreates).toBe(1);
    expect(bridge.getBridgeTelemetry().invocations.queryCodeIntel).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// runtime-verifier
// ---------------------------------------------------------------------------

describe("verifyRuntime", () => {
  it("delegates to runtime self-check and records latency telemetry", async () => {
    const root = tempRoot();
    const runRuntimeSelfCheck = vi.fn(async () => passReport({ id: "x3c" }));

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: { runRuntimeSelfCheck },
      }),
    );

    const report = await bridge.verifyRuntime({
      id: "x3c",
      endpoints: [
        {
          name: "health",
          url: "http://127.0.0.1:9/health",
          httpAssertions: { expectStatus: 200 },
        },
      ],
      fallbackMode: "http",
    });

    expect(report.verdict).toBe("pass");
    expect(report.summary.length).toBeLessThanOrEqual(
      CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
    );
    expect(runRuntimeSelfCheck).toHaveBeenCalledTimes(1);

    const telemetry = bridge.getBridgeTelemetry();
    expect(telemetry.invocations.verifyRuntime).toBe(1);
    expect(telemetry.latency.lastVerifyRuntimeMs).not.toBeNull();
    expect(telemetry.latency.verifyRuntimeTotalMs).toBeGreaterThanOrEqual(0);
  });

  it("clamps oversized diagnostic summaries to ≤2500 chars", async () => {
    const root = tempRoot();
    const huge = "x".repeat(4000);
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: {
          runRuntimeSelfCheck: async () =>
            passReport({
              summary: huge,
              summaryJson: `{"pad":"${"y".repeat(3500)}"}`,
            }),
        },
      }),
    );

    const report = await bridge.verifyRuntime({
      endpoints: [{ name: "x", url: "http://127.0.0.1:9/" }],
    });
    expect(report.summary.length).toBe(CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS);
    expect(report.summaryJson.length).toBe(
      CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
    );
    expect(bridge.getBridgeTelemetry().fallbacks.runtimeTruncated).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// X5-C — verifyRuntimeIfApplicable / SymbolGraph / experience
// ---------------------------------------------------------------------------

describe("verifyRuntimeIfApplicable", () => {
  it("skips with zero orchestrator overhead on pure library changes", async () => {
    const root = tempRoot();
    const runRuntimeSelfCheck = vi.fn(async () => passReport());
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: { runRuntimeSelfCheck },
      }),
    );

    const result = await bridge.verifyRuntimeIfApplicable([
      "src/math.ts",
      "lib/format.ts",
    ]);

    expect(result.skipped).toBe(true);
    expect(result.applicable).toBe(false);
    expect(result.report).toBeNull();
    expect(result.diagnostic).toBe("");
    expect(runRuntimeSelfCheck).not.toHaveBeenCalled();
    expect(bridge.getBridgeTelemetry().fallbacks.runtimeSkipped).toBe(1);
    expect(
      bridge.getBridgeTelemetry().invocations.verifyRuntimeIfApplicable,
    ).toBe(1);
  });

  it("runs the orchestrator for server/SSE entrypoints and caps diagnostics", async () => {
    const root = tempRoot();
    const fail = passReport({
      id: "x5c",
      passed: false,
      verdict: "fail",
      errors: ["sse-stream: body looks like JSON, not text/event-stream frames"],
      failingUrls: ["http://127.0.0.1:9/api/events"],
      endpoints: [
        {
          name: "sse-stream",
          passed: false,
          result: {
            passed: false,
            mode: "http",
            url: "http://127.0.0.1:9/api/events",
            responseTimeMs: 12,
            consoleErrors: [],
            pageErrors: [],
            networkFailures: [],
            assertionErrors: [
              "sse-stream: body looks like JSON, not text/event-stream frames",
            ],
          },
        },
      ],
      summary: "FAIL",
      summaryJson: '{"verdict":"fail"}',
    });
    const runRuntimeSelfCheck = vi.fn(async () => fail);
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: { runRuntimeSelfCheck },
      }),
    );

    const result = await bridge.verifyRuntimeIfApplicable(
      ["server.mjs", "src/math.ts"],
      root,
      {
        check: {
          id: "x5c",
          endpoints: [
            {
              name: "sse-stream",
              url: "http://127.0.0.1:9/api/events",
              httpAssertions: {
                expectEventStream: true,
                expectSseEvents: ["ready"],
              },
            },
          ],
          fallbackMode: "http",
        },
        maxDiagnosticTokens: VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS,
      },
    );

    expect(result.skipped).toBe(false);
    expect(result.applicable).toBe(true);
    expect(result.matchedPaths).toContain("server.mjs");
    expect(result.report?.passed).toBe(false);
    expect(result.diagnostic).toMatch(/FAIL|sse-stream/i);
    expect(result.diagnosticTokens).toBeLessThanOrEqual(
      VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS,
    );
    expect(estimateRepoLessonTokens(result.diagnostic)).toBeLessThanOrEqual(
      VERIFY_RUNTIME_DIAGNOSTIC_MAX_TOKENS,
    );
    expect(runRuntimeSelfCheck).toHaveBeenCalledTimes(1);
  });

  it("live-boots an SSE fixture through the bridge and tears down cleanly", async () => {
    const root = tempRoot();
    write(
      root,
      "server.mjs",
      `
import http from "node:http";
const port = Number(process.env.PORT || 0);
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.url === "/api/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
    });
    res.write("event: ready\\ndata: {\\"ok\\":true}\\n\\n");
    res.write("event: done\\ndata: {\\"ok\\":true}\\n\\n");
    setTimeout(() => res.end(), 120);
    return;
  }
  res.writeHead(404); res.end("missing");
});
server.listen(port, "127.0.0.1", () => {
  console.log("listening on " + (server.address()?.port ?? port));
});
`.trim(),
    );

    const bridge = track(createCapabilityBridge({ workspaceRoot: root }));
    const result = await bridge.verifyRuntimeIfApplicable(["server.mjs"], root, {
      totalTimeoutMs: 20_000,
      check: {
        id: "bridge-sse",
        fallbackMode: "http",
        start: {
          command: "node server.mjs",
          port: 0,
          ready: {
            kind: "http",
            url: "http://127.0.0.1:${port}/health",
          },
          readyTimeoutMs: 8_000,
        },
        endpoints: [
          {
            name: "health",
            url: "http://127.0.0.1:${port}/health",
            httpAssertions: { expectStatus: 200, expectJsonSubset: { ok: true } },
          },
          {
            name: "sse-stream",
            url: "http://127.0.0.1:${port}/api/events",
            timeoutMs: 5_000,
            httpAssertions: {
              expectStatus: 200,
              expectEventStream: true,
              expectHeaders: {
                "content-type": "text/event-stream; charset=utf-8",
              },
              expectSseEvents: ["ready", "done"],
            },
          },
        ],
      },
    });

    expect(result.skipped).toBe(false);
    expect(result.report?.passed).toBe(true);
    expect(result.diagnostic).toBe("");
    const port = result.report?.port;
    expect(port).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 700));
    const stillListening = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(true));
      probe.listen(port!, "127.0.0.1", () => {
        probe.close(() => resolve(false));
      });
    });
    expect(stillListening).toBe(false);
  }, 25_000);
});

describe("getImpactedSymbolsContext", () => {
  it("returns ≤150-token callers/callees without scanning overhead on construct", () => {
    const root = tempRoot();
    seedCodeRepo(root);
    const createSymbolGraph = vi.fn((workspaceRoot: string) => {
      return new SymbolGraph({ root: workspaceRoot });
    });
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        lspResolveBinary: () => null,
        hooks: { createSymbolGraph },
      }),
    );

    expect(createSymbolGraph).not.toHaveBeenCalled();
    const bySymbol = bridge.getImpactedSymbolsContext("mul", root, {
      maxTokens: IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS,
    });
    expect(createSymbolGraph).toHaveBeenCalledTimes(1);
    expect(bySymbol.definitions.some((symbol) => symbol.name === "mul")).toBe(
      true,
    );
    expect(bySymbol.references.length).toBeGreaterThan(0);
    expect(bySymbol.context).toMatch(/Impacted|def|callers/i);
    expect(bySymbol.tokenEstimate).toBeLessThanOrEqual(
      IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS,
    );
    expect(estimateRepoLessonTokens(bySymbol.context)).toBeLessThanOrEqual(
      IMPACTED_SYMBOLS_CONTEXT_MAX_TOKENS,
    );

    const byFile = bridge.getImpactedSymbolsContext("src/math.ts", root, {
      maxTokens: 120,
    });
    expect(byFile.dependencies.length + byFile.importers.length).toBeGreaterThan(
      0,
    );
    expect(byFile.tokenEstimate).toBeLessThanOrEqual(120);
    // Graph is reused for the same workspace.
    expect(createSymbolGraph).toHaveBeenCalledTimes(1);
  });
});

describe("experience compounding bridge hooks", () => {
  it("injects Turn-1 repo experience within ≤120 tokens and records runs", () => {
    const root = tempRoot();
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        now: () => "2026-12-31T12:00:00.000Z",
      }),
    );

    expect(bridge.getBridgeTelemetry().initialized.experience).toBe(false);

    const recorded = bridge.recordRunExperience(root, {
      verified: true,
      passed: true,
      touchedPaths: ["server.mjs", "routes/api.ts"],
      boundSymbols: ["createSseStream"],
      failureGotchas: [
        "SSE endpoints must use text/event-stream and emit event frames",
      ],
      buildTestCommands: ["node --test"],
      commitSha: "deadbeefcafebabe",
      now: "2026-12-31T12:00:00.000Z",
    });
    expect(recorded.recorded.length).toBeGreaterThan(0);
    expect(recorded.persisted).toBe(true);
    expect(existsSync(recorded.storePath)).toBe(true);

    const turnOne = bridge.getTurnOneRepoExperience(root, "fix SSE drain on server.mjs", {
      maxTokens: TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS,
      changedFiles: ["README.md"],
    });
    expect(turnOne.injection).toContain("## Repo Lessons");
    expect(turnOne.tokenEstimate).toBeLessThanOrEqual(
      TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS,
    );
    expect(estimateRepoLessonTokens(turnOne.injection)).toBeLessThanOrEqual(
      TURN_ONE_REPO_EXPERIENCE_MAX_TOKENS,
    );
    expect(bridge.getBridgeTelemetry().initialized.experience).toBe(true);
    expect(bridge.getBridgeTelemetry().invocations.recordRunExperience).toBe(1);
    expect(
      bridge.getBridgeTelemetry().invocations.getTurnOneRepoExperience,
    ).toBe(1);
  });

  it("does not record failed/unverified runs", () => {
    const root = tempRoot();
    const bridge = track(createCapabilityBridge({ workspaceRoot: root }));
    const result = bridge.recordRunExperience(root, {
      verified: false,
      passed: true,
      failureGotchas: ["should not persist"],
    });
    expect(result.recorded).toEqual([]);
    expect(result.persisted).toBe(false);
    expect(result.skippedReason).toBe("not_verified_passing_run");
  });
});

// ---------------------------------------------------------------------------
// mcp-hotplug
// ---------------------------------------------------------------------------

describe("syncProjectMcpConfig", () => {
  it("hot-reloads project MCP config and redacts secrets from the summary", () => {
    const root = tempRoot();
    write(
      root,
      ".mcp.json",
      JSON.stringify(
        {
          mcpServers: {
            docs: {
              type: "stdio",
              command: "npx",
              args: ["-y", "demo-mcp"],
              env: {
                API_TOKEN: "super-secret-value",
                NORMAL: "ok",
              },
            },
            remote: {
              type: "streamable-http",
              url: "https://example.com/mcp?token=super-secret-value",
              headers: {
                Authorization: "Bearer super-secret-value",
              },
            },
          },
        },
        null,
        2,
      ),
    );

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        mcpEnv: {
          API_TOKEN: "super-secret-value",
        },
      }),
    );

    expect(bridge.getBridgeTelemetry().initialized.mcp).toBe(false);
    const first = bridge.syncProjectMcpConfig();
    expect(bridge.getBridgeTelemetry().initialized.mcp).toBe(true);
    expect(first.diff.added.map((item) => item.name).sort()).toEqual([
      "docs",
      "remote",
    ]);
    expect(first.redactedSummary).not.toContain("super-secret-value");
    expect(first.redactedSummary).toMatch(/REDACTED|api_token|API_TOKEN|docs/i);
    expect(Object.keys(first.snapshot.servers).sort()).toEqual([
      "docs",
      "remote",
    ]);

    // Unchanged re-sync should report unchanged entries.
    const second = bridge.syncProjectMcpConfig();
    expect(second.diff.added).toHaveLength(0);
    expect(second.diff.unchanged.length).toBeGreaterThanOrEqual(2);
    expect(bridge.getBridgeTelemetry().invocations.syncProjectMcpConfig).toBe(
      2,
    );
  });

  it("diffs updates when .mcp.json changes without process restart", () => {
    const root = tempRoot();
    write(
      root,
      ".mcp.json",
      JSON.stringify({
        mcpServers: {
          local: {
            type: "stdio",
            command: "npx",
            args: ["-y", "a"],
          },
        },
      }),
    );

    const bridge = track(createCapabilityBridge({ workspaceRoot: root }));
    const first = bridge.syncProjectMcpConfig();
    expect(first.diff.added.map((item) => item.name)).toEqual(["local"]);

    write(
      root,
      ".mcp.json",
      JSON.stringify({
        mcpServers: {
          local: {
            type: "stdio",
            command: "npx",
            args: ["-y", "b"],
          },
          extra: {
            type: "stdio",
            command: "npx",
            args: ["-y", "c"],
          },
        },
      }),
    );

    const second = bridge.syncProjectMcpConfig();
    expect(second.diff.added.map((item) => item.name)).toEqual(["extra"]);
    expect(second.diff.updated.map((item) => item.name)).toEqual(["local"]);
  });
});

// ---------------------------------------------------------------------------
// ADR / preference card
// ---------------------------------------------------------------------------

describe("ADR preference card + staleness", () => {
  it("returns a ≤300-token cache-friendly preference card", () => {
    const root = tempRoot();
    const prefs = [
      {
        id: "style.no-default-exports",
        text: "Prefer named exports over default exports",
        kind: "preference" as const,
      },
      {
        id: "security.no-secrets-in-logs",
        text: "Never log API keys, tokens, or passwords",
        kind: "red_line" as const,
      },
    ];

    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        preferences: prefs,
        preferenceCardMaxTokens: 300,
      }),
    );

    const card = bridge.getCompactPreferenceCard();
    expect(card).toContain("## Coding Preferences");
    expect(card).toContain("RED_LINE");
    expect(card.indexOf("RED_LINE")).toBeLessThan(card.indexOf("PREF"));
    expect(estimatePreferenceTokens(card)).toBeLessThanOrEqual(300);

    const telemetry = bridge.getBridgeTelemetry();
    expect(telemetry.initialized.adr).toBe(true);
    expect(telemetry.invocations.getCompactPreferenceCard).toBe(1);
    expect(telemetry.tokenBudgets.lastPreferenceCardMaxTokens).toBe(300);
    expect(telemetry.tokenBudgets.lastPreferenceCardTokens).toBe(
      estimatePreferenceTokens(card),
    );
  });

  it("marks ADR records stale when bound paths appear in changedFiles", () => {
    const root = tempRoot();
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        adrRecords: [sampleAdr()],
        now: () => "2026-06-01T12:00:00.000Z",
      }),
    );

    const fresh = bridge.reconcileStaleAdrs(["src/unrelated.ts"]);
    expect(fresh.newlyStaleIds).toEqual([]);
    expect(fresh.records[0]?.stale).toBe(false);

    const stale = bridge.reconcileStaleAdrs([
      "src/auth/session.ts",
      "README.md",
    ]);
    expect(stale.newlyStaleIds).toEqual(["adr_demo_1"]);
    expect(stale.records[0]?.stale).toBe(true);
    expect(stale.records[0]?.changedBoundPaths).toEqual([
      "src/auth/session.ts",
    ]);
    expect(stale.records[0]?.updatedAt).toBe("2026-06-01T12:00:00.000Z");
    expect(bridge.getBridgeTelemetry().invocations.reconcileStaleAdrs).toBe(2);
  });

  it("supports setPreferences / setAdrRecords mutators", () => {
    const root = tempRoot();
    const bridge = track(createCapabilityBridge({ workspaceRoot: root }));
    bridge.setPreferences([
      { id: "p1", text: "Use strict TypeScript", kind: "preference" },
    ]);
    expect(bridge.getCompactPreferenceCard()).toContain("p1");

    bridge.setAdrRecords([sampleAdr({ id: "adr_mut" })]);
    const result = bridge.reconcileStaleAdrs(["src/auth/session.ts"]);
    expect(result.newlyStaleIds).toEqual(["adr_mut"]);
  });
});

// ---------------------------------------------------------------------------
// dispose / error surface
// ---------------------------------------------------------------------------

describe("dispose", () => {
  it("tears down LSP / MCP state and rejects further calls", async () => {
    const root = tempRoot();
    seedCodeRepo(root);
    write(
      root,
      ".mcp.json",
      JSON.stringify({
        mcpServers: {
          local: { type: "stdio", command: "npx", args: ["-y", "x"] },
        },
      }),
    );

    const disposeAll = vi.fn(async () => undefined);
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        lspResolveBinary: () => null,
        hooks: {
          createLspPool: () =>
            ({
              getPoolStatus: () => ({
                servers: [
                  {
                    language: "typescript",
                    state: "missing",
                    requestCount: 0,
                    binary: "typescript-language-server",
                  },
                ],
                idleTimeoutMs: 1,
                requestTimeoutMs: 1,
              }),
              getDefinition: async () => ({
                ok: true,
                language: "typescript",
                fallbackUsed: true,
                result: [],
              }),
              getReferences: async () => ({
                ok: true,
                language: "typescript",
                fallbackUsed: true,
                result: [],
              }),
              disposeAll,
            }) as unknown as LspPool,
        },
      }),
    );

    await bridge.queryCodeIntel("mul", 300);
    bridge.syncProjectMcpConfig();
    await bridge.dispose();

    expect(disposeAll).toHaveBeenCalledTimes(1);
    expect(bridge.getBridgeTelemetry().disposed).toBe(true);
    await expect(bridge.queryCodeIntel("mul")).rejects.toThrow(/disposed/i);
    expect(() => bridge.syncProjectMcpConfig()).toThrow(/disposed/i);
    expect(() => bridge.getCompactPreferenceCard()).toThrow(/disposed/i);

    // Idempotent dispose
    await bridge.dispose();
    expect(disposeAll).toHaveBeenCalledTimes(1);
  });
});

describe("telemetry snapshot immutability", () => {
  it("returns detached telemetry copies", async () => {
    const root = tempRoot();
    const bridge = track(
      createCapabilityBridge({
        workspaceRoot: root,
        hooks: {
          runRuntimeSelfCheck: async () => passReport(),
        },
      }),
    );

    const snap = bridge.getBridgeTelemetry();
    snap.invocations.verifyRuntime = 99;
    snap.fallbacks.codeIntelLsp = 99;

    await bridge.verifyRuntime({
      endpoints: [{ name: "x", url: "http://127.0.0.1:9/" }],
    });
    const next = bridge.getBridgeTelemetry();
    expect(next.invocations.verifyRuntime).toBe(1);
    expect(next.fallbacks.codeIntelLsp).toBe(0);
  });
});
