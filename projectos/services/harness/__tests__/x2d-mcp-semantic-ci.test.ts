/**
 * X2-D — MCP hot-plug + semantic grouped diff / CI auto-fix brief tests.
 */

import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createMcpHotplugRegistry,
  diffMcpConfigs,
  discoverProjectMcpConfig,
  interpolatePlaceholders,
  isSecretEnvKey,
  redactSecretsInText,
  safeServerSummary,
  type McpValidatedServer,
} from "../mcp-hotplug.js";
import {
  buildCiFixBrief,
  classifyDiffLayer,
  extractTouchedSymbols,
  parseCiFailureLog,
  parseSemanticGroupedDiff,
} from "../semantic-diff-ci.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x2d-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeMcp(
  root: string,
  relativePath: string,
  doc: unknown,
): void {
  const absolute = join(root, relativePath);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

// ---------------------------------------------------------------------------
// mcp-hotplug
// ---------------------------------------------------------------------------

describe("interpolatePlaceholders", () => {
  it("resolves env / workspace / home placeholders without exposing secrets in metadata", () => {
    const result = interpolatePlaceholders(
      "API_TOKEN=${env:API_TOKEN} dir=${workspaceFolder} home=${userHome} sep=${/}",
      {
        workspaceRoot: "/repo/demo",
        env: { API_TOKEN: "super-secret-value" },
      },
    );
    expect(result.value).toContain("super-secret-value");
    expect(result.value).toContain("/repo/demo");
    expect(result.resolvedEnvKeys).toEqual(["API_TOKEN"]);
    expect(isSecretEnvKey("API_TOKEN")).toBe(true);
    expect(redactSecretsInText(result.value)).not.toContain("super-secret-value");
    expect(redactSecretsInText(result.value)).toContain("API_TOKEN=***REDACTED***");
  });

  it("tracks missing env placeholders", () => {
    const result = interpolatePlaceholders("x=${env:MISSING_KEY}", {
      workspaceRoot: "/repo",
      env: {},
    });
    expect(result.value).toBe("x=${env:MISSING_KEY}");
    expect(result.missingEnvKeys).toEqual(["MISSING_KEY"]);
  });
});

describe("discoverProjectMcpConfig", () => {
  it("discovers project-root .mcp.json with stdio + streamable-http validation", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        local: {
          type: "stdio",
          command: "npx",
          args: ["-y", "demo-mcp"],
          env: { DEMO_KEY: "${env:DEMO_KEY}" },
        },
        remote: {
          type: "streamable-http",
          url: "https://mcp.example.com/mcp",
          headers: { Authorization: "Bearer ${env:REMOTE_TOKEN}" },
        },
      },
    });

    const discovered = discoverProjectMcpConfig({
      workspaceRoot: root,
      env: {
        DEMO_KEY: "demo-secret",
        REMOTE_TOKEN: "remote-secret",
      },
    });

    expect(discovered.sources).toHaveLength(1);
    expect(discovered.sources[0]?.kind).toBe("project-root");
    expect(discovered.servers.local?.transport).toBe("stdio");
    expect(discovered.servers.remote?.transport).toBe("streamable-http");
    if (discovered.servers.local?.transport === "stdio") {
      expect(discovered.servers.local.env.DEMO_KEY).toBe("demo-secret");
    }
    if (discovered.servers.remote?.transport === "streamable-http") {
      expect(discovered.servers.remote.headers.Authorization).toBe(
        "Bearer remote-secret",
      );
    }
    const summary = safeServerSummary(discovered.servers.remote!);
    expect(JSON.stringify(summary)).not.toContain("remote-secret");
  });

  it("falls back to .cursor/mcp.json and merges with project-root preference", () => {
    const root = tempRoot();
    writeMcp(root, ".cursor/mcp.json", {
      mcpServers: {
        shared: {
          command: "node",
          args: ["from-cursor.js"],
        },
        onlyCursor: {
          url: "https://cursor.example.com/mcp",
        },
      },
    });
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        shared: {
          command: "node",
          args: ["from-root.js"],
        },
        onlyRoot: {
          type: "http",
          url: "https://root.example.com/mcp",
        },
      },
    });

    const discovered = discoverProjectMcpConfig({ workspaceRoot: root, env: {} });
    expect(Object.keys(discovered.servers).sort()).toEqual([
      "onlyCursor",
      "onlyRoot",
      "shared",
    ]);
    if (discovered.servers.shared?.transport === "stdio") {
      expect(discovered.servers.shared.args).toEqual(["from-root.js"]);
    }
  });

  it("rejects invalid schema entries and applies allow/deny policy", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        bad: { type: "stdio" },
        allowed: { command: "npx", args: ["ok"] },
        denied: { command: "npx", args: ["nope"] },
        remoteBlocked: { url: "https://evil.example.com/mcp" },
      },
    });

    const discovered = discoverProjectMcpConfig({
      workspaceRoot: root,
      env: {},
      policy: {
        allowlist: ["allowed", "denied", "remoteBlocked", "bad"],
        denylist: ["denied"],
        allowedCommands: ["npx"],
        allowedHosts: ["mcp.example.com"],
      },
    });

    expect(discovered.servers.allowed).toBeTruthy();
    expect(discovered.servers.bad).toBeUndefined();
    expect(discovered.blocked.map((item) => item.name).sort()).toEqual([
      "denied",
      "remoteBlocked",
    ]);
    expect(discovered.issues.some((issue) => issue.severity === "error")).toBe(
      true,
    );
  });
});

describe("diffMcpConfigs + McpHotplugRegistry", () => {
  const stdio = (
    name: string,
    command: string,
    args: string[] = [],
  ): McpValidatedServer => ({
    name,
    transport: "stdio",
    command,
    args,
    env: {},
    source: "project-root",
  });

  it("classifies added/removed/updated/unchanged", () => {
    const previous = {
      keep: stdio("keep", "npx", ["a"]),
      gone: stdio("gone", "node"),
      change: stdio("change", "npx", ["old"]),
    };
    const next = {
      keep: stdio("keep", "npx", ["a"]),
      change: stdio("change", "npx", ["new"]),
      fresh: stdio("fresh", "uvx"),
    };
    const diff = diffMcpConfigs(previous, next);
    expect(diff.added.map((item) => item.name)).toEqual(["fresh"]);
    expect(diff.removed.map((item) => item.name)).toEqual(["gone"]);
    expect(diff.updated.map((item) => item.name)).toEqual(["change"]);
    expect(diff.unchanged.map((item) => item.name)).toEqual(["keep"]);
    expect(diff.updated[0]?.changedFields).toContain("args");
  });

  it("supports zero-restart lazy activation via registry", () => {
    const registry = createMcpHotplugRegistry();
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs"] },
      },
    });
    const first = discoverProjectMcpConfig({ workspaceRoot: root, env: {} });
    const diff1 = registry.applyDiscovered(first);
    expect(diff1.added.map((item) => item.name)).toEqual(["docs"]);
    expect(registry.listPendingActivation()).toEqual(["docs"]);
    expect(registry.activate("docs")).toBe(true);
    expect(registry.getSnapshot().servers.docs?.state).toBe("active");

    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs@2"] },
        search: { url: "https://mcp.example.com/search" },
      },
    });
    const second = discoverProjectMcpConfig({ workspaceRoot: root, env: {} });
    const diff2 = registry.applyDiscovered(second);
    expect(diff2.updated.map((item) => item.name)).toEqual(["docs"]);
    expect(diff2.added.map((item) => item.name)).toEqual(["search"]);
    expect(registry.listPendingActivation().sort()).toEqual(["docs", "search"]);
  });
});

// ---------------------------------------------------------------------------
// semantic-diff-ci
// ---------------------------------------------------------------------------

describe("classifyDiffLayer / extractTouchedSymbols", () => {
  it("maps paths onto architectural layers", () => {
    expect(classifyDiffLayer("services/harness/mcp-hotplug.ts")).toBe(
      "core-logic",
    );
    expect(classifyDiffLayer("contracts/settings.ts")).toBe("types-contracts");
    expect(classifyDiffLayer("services/harness/__tests__/x2d.test.ts")).toBe(
      "tests",
    );
    expect(classifyDiffLayer(".github/workflows/graph-ci.yml")).toBe(
      "config-build",
    );
    expect(classifyDiffLayer("docs/features/plan.md")).toBe("docs");
  });

  it("extracts added/removed symbols from hunk lines", () => {
    const symbols = extractTouchedSymbols([
      "+export function computeTotal() {",
      "+export interface Invoice {}",
      "-def allow(self, now):",
      "+pub fn fold_bytes(data: &[u8]) -> u32 {",
      "+func (b *TokenBucket) Take(n float64) bool {",
    ]);
    expect(symbols).toEqual(
      expect.arrayContaining([
        "computeTotal",
        "Invoice",
        "allow",
        "fold_bytes",
        "Take",
      ]),
    );
  });
});

describe("parseSemanticGroupedDiff", () => {
  it("groups unified diff by layer with risk flags", () => {
    const diff = [
      "diff --git a/src/api.ts b/src/api.ts",
      "index 111..222 100644",
      "--- a/src/api.ts",
      "+++ b/src/api.ts",
      "@@ -1,5 +1,6 @@",
      "-export function oldApi() {",
      "-  return 1;",
      "-}",
      "+export function newApi() {",
      "+  return 2;",
      "+}",
      "diff --git a/contracts/api.ts b/contracts/api.ts",
      "index 333..444 100644",
      "--- a/contracts/api.ts",
      "+++ b/contracts/api.ts",
      "@@ -1,3 +1,3 @@",
      "-export type PublicApi = { ok: true }",
      "+export type PublicApi = { ok: false }",
      "diff --git a/src/api.test.ts b/src/api.test.ts",
      "deleted file mode 100644",
      "index 555..000",
      "--- a/src/api.test.ts",
      "+++ /dev/null",
      "@@ -1,3 +0,0 @@",
      "-import { test } from 'vitest'",
      "-test('oldApi', () => {})",
      "-",
      "diff --git a/README.md b/README.md",
      "index 666..777 100644",
      "--- a/README.md",
      "+++ b/README.md",
      "@@ -1 +1 @@",
      "-old",
      "+new",
    ].join("\n");

    const grouped = parseSemanticGroupedDiff(diff);
    expect(grouped.groups.map((group) => group.layer)).toEqual([
      "core-logic",
      "types-contracts",
      "tests",
      "docs",
    ]);
    expect(grouped.allSymbols).toEqual(
      expect.arrayContaining(["oldApi", "newApi", "PublicApi"]),
    );
    expect(grouped.allRiskFlags).toEqual(
      expect.arrayContaining([
        "public-api-break",
        "schema-change",
        "deleted-file",
        "deleted-test",
      ]),
    );
  });
});

describe("parseCiFailureLog / buildCiFixBrief", () => {
  it("parses TypeScript + Vitest + GitHub Actions failures into structured items", () => {
    const log = [
      "##[error]src/invoice.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/invoice.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      " FAIL  src/invoice.test.ts",
      " ✕ discount applies before tax",
      "AssertionError: expected 220 to be 209",
      "    Expected: 209",
      "    Received: 220",
      "Process completed with exit code 1",
    ].join("\n");

    const parsed = parseCiFailureLog(log);
    expect(parsed.sourcesDetected).toEqual(
      expect.arrayContaining(["typescript", "vitest", "github-actions"]),
    );
    expect(parsed.failures.some((item) => item.errorCode === "TS2322")).toBe(
      true,
    );
    expect(
      parsed.failures.some((item) => item.testName?.includes("discount")),
    ).toBe(true);

    const brief = buildCiFixBrief(log, {
      jobName: "unit-tests",
      diff: parseSemanticGroupedDiff(
        [
          "diff --git a/src/invoice.ts b/src/invoice.ts",
          "--- a/src/invoice.ts",
          "+++ b/src/invoice.ts",
          "@@ -1 +1 @@",
          "-export function computeInvoiceTotal() { return 1 }",
          "+export function computeInvoiceTotal() { return 2 }",
        ].join("\n"),
      ),
    });
    expect(brief.title).toMatch(/CI auto-fix/u);
    expect(brief.fixPrompt).toContain("## Failures");
    expect(brief.fixPrompt).toContain("src/invoice.ts");
    expect(brief.suggestedFocusPaths).toContain("src/invoice.ts");
    expect(brief.fixPrompt.length).toBeLessThanOrEqual(3500);
  });

  it("parses pytest / go / cargo failure shapes", () => {
    const log = [
      "FAILED tests/test_rate_limiter.py::test_purges_expired_events_and_refills - AssertionError",
      '  File "rate_limiter/window.py", line 18, in purge',
      "    raise AssertionError('bad')",
      "--- FAIL: TestFractionalRefill (0.00s)",
      "    bucket/bucket_test.go:22: refill truncated: got 0 want ~3",
      "error[E0308]: mismatched types",
      "  --> src/checksum.rs:10:5",
      "test frame_checksum::tests::encode_decode_roundtrip ... FAILED",
    ].join("\n");

    const parsed = parseCiFailureLog(log);
    expect(parsed.sourcesDetected).toEqual(
      expect.arrayContaining(["pytest", "go-test", "cargo"]),
    );
    expect(parsed.failures.some((item) => item.source === "pytest")).toBe(true);
    expect(parsed.failures.some((item) => item.source === "go-test")).toBe(true);
    expect(parsed.failures.some((item) => item.errorCode === "E0308")).toBe(
      true,
    );
  });

  it("produces deterministic truncated prompts under maxPromptChars", () => {
    const huge = Array.from({ length: 80 }, (_, index) => {
      return `src/f${index}.ts(1,1): error TS${1000 + index}: boom ${"x".repeat(40)}`;
    }).join("\n");
    const brief = buildCiFixBrief(huge, { maxPromptChars: 800 });
    expect(brief.fixPrompt.length).toBeLessThanOrEqual(800);
    expect(brief.fixPrompt.endsWith("…[truncated]")).toBe(true);
  });
});
