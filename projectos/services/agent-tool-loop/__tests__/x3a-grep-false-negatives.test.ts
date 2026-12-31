/**
 * X3-A Fix 5 — grep must not return false-negative "(no matches)" for symbols
 * that exist under src/ (stdin-heuristic + missing search path).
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

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { grepTool } from "../tools/grep-search.js";
import type { AgentToolExecutionContext } from "../types.js";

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

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x3a-grep-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/priority.ts"),
    [
      "export function effectivePriority(job: { priority: number }): number {",
      "  return job.priority;",
      "}",
      "export const agedBoosts = new Map<string, number>();",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(root, "src/other.ts"),
    "export const unrelated = true;\n",
    "utf8",
  );
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x3a_grep",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src", "."],
      }),
      allowedReadPaths: ["src", "."],
    },
    permissionRules: [{ effect: "allow", tool: "grep_workspace" }],
  };
}

describe("X3-A grep false-negative fix", () => {
  it("finds effectivePriority and agedBoosts under src/", async () => {
    const root = tempWorkspace();
    const ctx = ctxFor(root);

    const priority = await grepTool.execute(
      { pattern: "effectivePriority" },
      ctx,
    );
    expect(priority.ok).toBe(true);
    expect(priority.content).not.toBe("(no matches)");
    expect(priority.content).toMatch(/effectivePriority/);
    expect(priority.content).toMatch(/src\/priority\.ts/);
    expect((priority.data as { count: number }).count).toBeGreaterThan(0);

    const boosts = await grepTool.execute({ pattern: "agedBoosts" }, ctx);
    expect(boosts.ok).toBe(true);
    expect(boosts.content).not.toBe("(no matches)");
    expect(boosts.content).toMatch(/agedBoosts/);
    expect(boosts.content).toMatch(/src\/priority\.ts/);
  });

  it("finds literal symbols even when stdin would be a readable socket", async () => {
    const root = tempWorkspace();
    // Simulate the agent runtime: leave process.stdin readable, which is what
    // caused ripgrep's "search stdin" heuristic before the explicit-path fix.
    const result = await grepTool.execute(
      { pattern: "effectivePriority", literal: true },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toContain("effectivePriority");
    expect((result.data as { engine?: string }).engine).toMatch(/ripgrep|walk/);
  });

  it("returns no matches only when the symbol truly is absent", async () => {
    const root = tempWorkspace();
    const result = await grepTool.execute(
      { pattern: "thisSymbolDoesNotExistAnywhereZZZ" },
      ctxFor(root),
    );
    expect(result.ok).toBe(true);
    expect(result.content).toBe("(no matches)");
    expect((result.data as { count: number }).count).toBe(0);
  });
});
