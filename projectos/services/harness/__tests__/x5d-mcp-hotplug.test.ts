/**
 * Milestone X5-D — Production `.mcp.json` hot-plug registry.
 *
 * Covers discovery/reload, secret-safe interpolation rejection, permission
 * classification, and lazy tool-schema binding (idle MCP → 0 prompt tokens).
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
  classifyToolPermission,
  createMcpHotplugRegistry,
  discoverProjectMcpConfig,
  isSecretEnvKey,
  qualifyMcpToolName,
  redactSecretsInText,
  safeServerSummary,
  type McpToolDescriptor,
} from "../mcp-hotplug.js";
import {
  buildCacheStableMessages,
  canonicalizeToolSchemas,
  stableStringify,
} from "../prompt-cache-and-budget.js";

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

function tempRoot(prefix = "pos-x5d-mcp-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeMcp(root: string, relativePath: string, doc: unknown): void {
  const absolute = join(root, relativePath);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

function descriptorsToSchemas(descriptors: readonly McpToolDescriptor[]) {
  return descriptors.map((tool) => ({
    type: "function",
    function: {
      name: tool.qualifiedName,
      description: tool.description,
      parameters: tool.parameters ?? {},
    },
  }));
}

describe("X5-D classifyToolPermission", () => {
  it("classifies read / write / destructive from name+description", () => {
    expect(
      classifyToolPermission({ name: "search_docs", description: "lookup" }),
    ).toBe("read");
    expect(
      classifyToolPermission({ name: "write_file", description: "persist" }),
    ).toBe("write");
    expect(
      classifyToolPermission({
        name: "db_admin",
        description: "drop table helper",
      }),
    ).toBe("destructive");
    expect(
      classifyToolPermission({
        name: "anything",
        description: "noop",
        permission: "write",
      }),
    ).toBe("write");
  });
});

describe("X5-D secret-safe discovery", () => {
  it("rejects unresolved secret env placeholders and never logs secret values", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        secrets: {
          command: "npx",
          args: ["-y", "secret-mcp"],
          env: {
            API_TOKEN: "${env:API_TOKEN}",
            PUBLIC_MODE: "${env:PUBLIC_MODE}",
          },
        },
        remote: {
          type: "streamable-http",
          url: "https://mcp.example.com/mcp",
          headers: {
            Authorization: "Bearer ${env:REMOTE_TOKEN}",
          },
        },
      },
    });

    const discovered = discoverProjectMcpConfig({
      workspaceRoot: root,
      env: {
        // PUBLIC_MODE missing but non-secret → warning only if server otherwise ok
        // API_TOKEN / REMOTE_TOKEN missing → reject
      },
      rejectUnresolvedSecrets: true,
    });

    expect(discovered.servers.secrets).toBeUndefined();
    expect(discovered.servers.remote).toBeUndefined();
    expect(
      discovered.issues.some(
        (issue) =>
          issue.severity === "error" &&
          issue.message.includes("API_TOKEN") &&
          !issue.message.includes("super-secret"),
      ),
    ).toBe(true);
    expect(
      discovered.issues.some(
        (issue) =>
          issue.severity === "error" && issue.message.includes("REMOTE_TOKEN"),
      ),
    ).toBe(true);
    expect(isSecretEnvKey("API_TOKEN")).toBe(true);
    expect(JSON.stringify(discovered)).not.toContain("super-secret");
  });

  it("accepts resolved secrets and keeps summaries redacted", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        remote: {
          url: "https://mcp.example.com/mcp",
          headers: {
            Authorization: "Bearer ${env:REMOTE_TOKEN}",
          },
        },
      },
    });

    const discovered = discoverProjectMcpConfig({
      workspaceRoot: root,
      env: { REMOTE_TOKEN: "super-secret-value" },
    });

    expect(discovered.servers.remote?.transport).toBe("streamable-http");
    if (discovered.servers.remote?.transport === "streamable-http") {
      expect(discovered.servers.remote.headers.Authorization).toBe(
        "Bearer super-secret-value",
      );
      const summary = safeServerSummary(discovered.servers.remote);
      expect(JSON.stringify(summary)).not.toContain("super-secret-value");
      expect(
        redactSecretsInText(discovered.servers.remote.headers.Authorization),
      ).toContain("***REDACTED***");
    }
  });
});

describe("X5-D McpHotplugRegistry lifecycle", () => {
  it("supports discover → diffAndReload → activate → dispose", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs-mcp"] },
      },
    });

    const registry = createMcpHotplugRegistry();
    const first = registry.discover({ workspaceRoot: root, env: {} });
    expect(Object.keys(first.servers)).toEqual(["docs"]);
    expect(registry.listPendingActivation()).toEqual(["docs"]);

    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs-mcp@2"] },
        search: { url: "https://mcp.example.com/search" },
      },
    });

    const diff = registry.diffAndReload();
    expect(diff.updated.map((item) => item.name)).toEqual(["docs"]);
    expect(diff.added.map((item) => item.name)).toEqual(["search"]);
    expect(registry.activate("docs")).toBe(true);
    expect(registry.getSnapshot().servers.docs?.state).toBe("active");

    registry.dispose();
    expect(() => registry.getSnapshot()).toThrow(/disposed/i);
    expect(() => registry.discover({ workspaceRoot: root, env: {} })).toThrow(
      /disposed/i,
    );
  });

  it("lazy-binds tool schemas so idle MCP configs add 0 prompt prefix tokens", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs-mcp"] },
        browser: { command: "npx", args: ["-y", "browser-mcp"] },
      },
    });

    const registry = createMcpHotplugRegistry();
    registry.discover({ workspaceRoot: root, env: {} });

    registry.bindToolSchemas("docs", [
      {
        name: "search",
        description: "Search documentation",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
        },
      },
      {
        name: "delete_page",
        description: "Delete a docs page",
        parameters: { type: "object" },
      },
    ]);
    registry.bindToolSchemas("browser", [
      {
        name: "navigate",
        description: "Open a URL",
        parameters: { type: "object" },
      },
      {
        name: "click",
        description: "Click an element",
        parameters: { type: "object" },
      },
    ]);

    // Idle: nothing exposed.
    expect(registry.getActiveToolDescriptors()).toEqual([]);

    const base = buildCacheStableMessages({
      staticSystemPrompt: "Stable system.",
      toolSchemas: [],
      repoRulesBlock: "rules",
      conversationHistory: [],
      dynamicTurnContext: { currentTimestamp: "2026-01-01T00:00:00.000Z" },
    });

    const idle = buildCacheStableMessages({
      staticSystemPrompt: "Stable system.",
      toolSchemas: descriptorsToSchemas(registry.getActiveToolDescriptors()),
      repoRulesBlock: "rules",
      conversationHistory: [],
      dynamicTurnContext: { currentTimestamp: "2026-01-01T00:00:01.000Z" },
    });
    expect(idle.prefixHash).toBe(base.prefixHash);
    expect(idle.canonicalToolSchemas).toBe(stableStringify(canonicalizeToolSchemas([])));

    // Activate only docs → only docs tools enter the prefix.
    expect(registry.activate("docs")).toBe(true);
    const active = registry.getActiveToolDescriptors();
    expect(active.map((tool) => tool.qualifiedName).sort()).toEqual([
      qualifyMcpToolName("docs", "delete_page"),
      qualifyMcpToolName("docs", "search"),
    ]);
    expect(active.find((tool) => tool.name === "search")?.permission).toBe(
      "read",
    );
    expect(
      active.find((tool) => tool.name === "delete_page")?.permission,
    ).toBe("destructive");

    const withDocs = buildCacheStableMessages({
      staticSystemPrompt: "Stable system.",
      toolSchemas: descriptorsToSchemas(active),
      repoRulesBlock: "rules",
      conversationHistory: [],
      dynamicTurnContext: { currentTimestamp: "2026-01-01T00:00:02.000Z" },
    });
    expect(withDocs.prefixHash).not.toBe(base.prefixHash);

    // Request browser tools without activating → included.
    expect(registry.requestServerTools("browser")).toBe(true);
    const requested = registry.getActiveToolDescriptors();
    expect(requested.some((tool) => tool.serverName === "browser")).toBe(true);
    expect(requested).toHaveLength(4);

    // Deactivate docs → browser (requested) remains, docs drop out.
    expect(registry.deactivate("docs")).toBe(true);
    const afterDeactivate = registry.getActiveToolDescriptors();
    expect(afterDeactivate.every((tool) => tool.serverName === "browser")).toBe(
      true,
    );
    expect(afterDeactivate).toHaveLength(2);
  });

  it("clears schema bindings on config update and supports classifyToolPermission on registry", () => {
    const root = tempRoot();
    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs-mcp"] },
      },
    });
    const registry = createMcpHotplugRegistry();
    registry.discover({ workspaceRoot: root, env: {} });
    registry.bindToolSchemas("docs", [
      { name: "search", description: "lookup" },
    ]);
    registry.activate("docs");
    expect(registry.getActiveToolDescriptors()).toHaveLength(1);
    expect(
      registry.classifyToolPermission({
        name: "write_note",
        description: "create a note",
      }),
    ).toBe("write");

    writeMcp(root, ".mcp.json", {
      mcpServers: {
        docs: { command: "npx", args: ["-y", "docs-mcp@2"] },
      },
    });
    registry.diffAndReload({ workspaceRoot: root, env: {} });
    // Updated → schemas cleared until rebound; server pending again.
    expect(registry.getActiveToolDescriptors()).toEqual([]);
    expect(registry.listPendingActivation()).toEqual(["docs"]);
  });
});
