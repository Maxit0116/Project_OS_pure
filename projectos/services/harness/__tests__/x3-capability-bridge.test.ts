/**
 * Milestone X3-C — Unified Harness Capability Bridge unit tests.
 *
 * Deterministic coverage for lazy init, code-intel / runtime / MCP / ADR
 * facades, telemetry, secret redaction, and dispose teardown.
 * Never hardcodes real API keys or secrets beyond synthetic placeholders.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CAPABILITY_BRIDGE_DIAGNOSTIC_MAX_CHARS,
  createCapabilityBridge,
  type CapabilityBridge,
} from "../x3-capability-bridge.js";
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
    expect(telemetry.invocations.queryCodeIntel).toBe(0);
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
