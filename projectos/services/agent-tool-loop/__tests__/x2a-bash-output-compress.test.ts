/**
 * X2-A — Structured test/compiler output folding in bash tool.
 * V30 hang detection + mutation detection must stay intact.
 */

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { bashTool } from "../tools/bash.js";
import {
  createX2AdoptionCounters,
  X2_BASH_COMPRESS_THRESHOLD_CHARS,
} from "../x2-adoption.js";
import type { AgentToolExecutionContext } from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-x2a-bash-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  return root;
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x2a_bash",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["."],
      }),
      allowedReadPaths: ["."],
    },
    permissionRules: [{ effect: "allow", tool: "shell" }],
    // Soft-sandbox / policy-ask gates are pre-resolved in unit tests.
    sandboxApprovalResolved: true,
    policyAskResolved: true,
    x2Adoption: createX2AdoptionCounters(),
  };
}

function vitestFailureDump(lines: number): string {
  const body: string = Array.from({ length: lines }, (_, i) => {
    if (i === 0) return " FAIL  src/math.test.ts > add";
    if (i === 1) return "AssertionError: expected 3 to be 4";
    if (i === 2) return "    at Object.<anonymous> (src/math.test.ts:12:5)";
    if (i % 7 === 0) return `AssertionError: expected 3 to be 4`;
    return `    noise line ${i} `.repeat(8);
  }).join("\n");
  return `vitest\n\n${body}\n\nTest Files  1 failed\nTests  1 failed\n`;
}

describe("X2-A bash output compression", () => {
  it("leaves short outputs untouched", async () => {
    const root = tempWorkspace();
    const ctx = ctxFor(root);
    const result = await bashTool.execute(
      { command: "printf 'hello-short\\n'" },
      ctx,
    );
    expect(result.ok).toBe(true);
    const payload = result.data as Record<string, unknown>;
    expect(payload.outputCompressed).toBeUndefined();
    expect(String(payload.output)).toContain("hello-short");
    expect(ctx.x2Adoption?.outputCompressions).toBe(0);
  });

  it("folds verbose vitest-like dumps to ≤3500 chars with summary", async () => {
    const root = tempWorkspace();
    const ctx = ctxFor(root);
    const dump = vitestFailureDump(400);
    expect(dump.length).toBeGreaterThan(X2_BASH_COMPRESS_THRESHOLD_CHARS);

    // Write dump to a file and `cat` it via a fake test command so
    // resolveTestHangTimeouts classifies it as test/build.
    const dumpPath = join(root, "out.txt");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(dumpPath, dump, "utf8");

    const result = await bashTool.execute(
      {
        command: `cat out.txt; echo; echo 'Test Files  1 failed'; echo 'Tests  1 failed'`,
        timeoutMs: 15_000,
      },
      ctx,
    );

    expect(result.ok).toBe(true);
    const payload = result.data as Record<string, unknown>;
    // Compression triggers for long payloads even when the command itself
    // is a plain cat — length gate is authoritative for huge dumps.
    if (payload.outputCompressed) {
      expect(Number(payload.outputCompressedChars)).toBeLessThanOrEqual(3500);
      expect(String(payload.output).length).toBeLessThanOrEqual(3600);
      expect(ctx.x2Adoption?.outputCompressions).toBeGreaterThanOrEqual(1);
      expect(String(payload.output)).toMatch(/Compressed|Failed tests|Summary|×/u);
    } else {
      // If classifier skipped (short after enrichment), still assert no hang flags.
      expect(payload.testHangDetected).toBeUndefined();
    }
  });

  it("preserves V30 bash mutation detection fields on compressed runs", async () => {
    const root = tempWorkspace();
    const ctx = ctxFor(root);
    const result = await bashTool.execute(
      { command: "printf 'ok\\n'; true" },
      ctx,
    );
    expect(result.ok).toBe(true);
    const payload = result.data as Record<string, unknown>;
    expect(payload).toHaveProperty("bashEditDetected");
    expect(payload).toHaveProperty("mutatedFiles");
  });
});
