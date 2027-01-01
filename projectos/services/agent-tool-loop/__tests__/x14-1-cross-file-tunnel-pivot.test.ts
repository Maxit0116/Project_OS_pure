/**
 * X14.1 — Cross-file tunnel-vision anti-thrash pivot + TS2307 bash catch.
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

import {
  CROSS_FILE_TUNNEL_MIN_EDITS,
  CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS,
  CROSS_FILE_TUNNEL_PIVOT_LIMIT,
  CROSS_FILE_TUNNEL_PIVOT_MARKER,
  buildCrossFileCriticEnrichment,
  createCrossFileTunnelPivotState,
  evaluateCrossFileTunnelPivot,
  listSiblingSourceFiles,
  observeCrossFileTunnelEdits,
  observeCrossFileTunnelVerification,
} from "../cross-file-tunnel-pivot.js";
import {
  MISSING_TYPES_PIVOT_MARKER,
  collectMissingTypesDiagnosticText,
  createMissingTypesPivotState,
  evaluateMissingTypesPivot,
  extractMissingTypesHits,
} from "../missing-types-pivot.js";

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
  const root = mkdtempSync(join(tmpdir(), "pos-x14-1-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/lock.ts"), "export const lock = 1;\n", "utf8");
  writeFileSync(join(root, "src/pool.ts"), "export const pool = 1;\n", "utf8");
  writeFileSync(join(root, "src/wal.ts"), "export const wal = 1;\n", "utf8");
  writeFileSync(
    join(root, "src/lock.test.ts"),
    "export {};\n",
    "utf8",
  );
  mkdirSync(join(root, "src/fixtures"), { recursive: true });
  writeFileSync(join(root, "src/fixtures/seed.ts"), "export {};\n", "utf8");
  return root;
}

const FAIL_OUTPUT = [
  "FAIL src/lock.test.ts > acquires under contention",
  "AssertionError: expected 'busy' to deeply equal 'free'",
  "Expected: \"free\"",
  "Received: \"busy\"",
  "Tests  1 failed | 2 passed (3)",
].join("\n");

describe("X14.1 sibling source discovery", () => {
  it("lists same-directory source siblings and skips tests/fixtures", () => {
    const root = tempWorkspace();
    const siblings = listSiblingSourceFiles({
      workspaceRoot: root,
      filePath: "src/lock.ts",
    });
    expect(siblings).toContain("src/pool.ts");
    expect(siblings).toContain("src/wal.ts");
    expect(siblings).not.toContain("src/lock.ts");
    expect(siblings).not.toContain("src/lock.test.ts");
    expect(siblings.every((p) => !p.includes("fixtures"))).toBe(true);
  });
});

describe("X14.1 single-file tunnel-vision detection", () => {
  it("fires after ≥3 edits on F + ≥2 unimproved verifications with assertion + siblings", () => {
    const root = tempWorkspace();
    const state = createCrossFileTunnelPivotState();

    for (let i = 0; i < CROSS_FILE_TUNNEL_MIN_EDITS; i += 1) {
      observeCrossFileTunnelEdits({ state, paths: ["src/lock.ts"] });
      expect(
        evaluateCrossFileTunnelPivot({ state, workspaceRoot: root }),
      ).toBeNull();
    }

    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: FAIL_OUTPUT,
    });
    expect(
      evaluateCrossFileTunnelPivot({ state, workspaceRoot: root }),
    ).toBeNull();

    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: FAIL_OUTPUT,
    });

    const pivot = evaluateCrossFileTunnelPivot({
      state,
      workspaceRoot: root,
    });
    expect(pivot).not.toBeNull();
    expect(pivot?.message).toContain(CROSS_FILE_TUNNEL_PIVOT_MARKER);
    expect(pivot?.message).toMatch(/src\/lock\.ts/);
    expect(pivot?.message).toMatch(/STOP patching/i);
    expect(pivot?.message).toMatch(/free/);
    expect(pivot?.message).toMatch(/busy/);
    expect(pivot?.siblings).toEqual(
      expect.arrayContaining(["src/pool.ts", "src/wal.ts"]),
    );
    expect(state.pivotsInjected).toBe(1);
  });

  it("caps at 2 pivots per run", () => {
    const root = tempWorkspace();
    const state = createCrossFileTunnelPivotState();

    for (let round = 0; round < CROSS_FILE_TUNNEL_PIVOT_LIMIT + 1; round += 1) {
      for (let i = 0; i < CROSS_FILE_TUNNEL_MIN_EDITS; i += 1) {
        observeCrossFileTunnelEdits({ state, paths: ["src/lock.ts"] });
      }
      for (
        let v = 0;
        v < CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS;
        v += 1
      ) {
        observeCrossFileTunnelVerification({
          state,
          ok: false,
          output: FAIL_OUTPUT,
        });
      }
      evaluateCrossFileTunnelPivot({ state, workspaceRoot: root });
    }

    expect(state.pivotsInjected).toBe(CROSS_FILE_TUNNEL_PIVOT_LIMIT);
    expect(
      evaluateCrossFileTunnelPivot({ state, workspaceRoot: root }),
    ).toBeNull();
  });

  it("resets when failing test count drops", () => {
    const root = tempWorkspace();
    const state = createCrossFileTunnelPivotState();

    for (let i = 0; i < CROSS_FILE_TUNNEL_MIN_EDITS; i += 1) {
      observeCrossFileTunnelEdits({ state, paths: ["src/lock.ts"] });
    }
    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: "Tests  3 failed | 0 passed (3)\nExpected: a\nReceived: b",
    });
    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: "Tests  3 failed | 0 passed (3)\nExpected: a\nReceived: b",
    });
    expect(state.unimprovedVerificationRuns).toBeGreaterThanOrEqual(2);

    // Improvement: fewer failures → window resets.
    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: "Tests  1 failed | 2 passed (3)\nExpected: a\nReceived: b",
    });
    expect(state.consecutiveEditsOnTunnel).toBe(0);
    expect(state.unimprovedVerificationRuns).toBe(0);
    expect(
      evaluateCrossFileTunnelPivot({ state, workspaceRoot: root }),
    ).toBeNull();
  });

  it("resets consecutive streak when another file is edited", () => {
    const root = tempWorkspace();
    const state = createCrossFileTunnelPivotState();

    for (let i = 0; i < CROSS_FILE_TUNNEL_MIN_EDITS; i += 1) {
      observeCrossFileTunnelEdits({ state, paths: ["src/lock.ts"] });
    }
    expect(state.consecutiveEditsOnTunnel).toBe(CROSS_FILE_TUNNEL_MIN_EDITS);

    observeCrossFileTunnelEdits({ state, paths: ["src/pool.ts"] });
    expect(state.tunnelPath).toBe("src/pool.ts");
    expect(state.consecutiveEditsOnTunnel).toBe(1);

    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: FAIL_OUTPUT,
    });
    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: FAIL_OUTPUT,
    });
    expect(
      evaluateCrossFileTunnelPivot({ state, workspaceRoot: root }),
    ).toBeNull();
  });

  it("builds critic enrichment with assertion + siblings when stuck", () => {
    const root = tempWorkspace();
    const state = createCrossFileTunnelPivotState();
    for (let i = 0; i < CROSS_FILE_TUNNEL_MIN_EDITS; i += 1) {
      observeCrossFileTunnelEdits({ state, paths: ["src/lock.ts"] });
    }
    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: FAIL_OUTPUT,
    });
    observeCrossFileTunnelVerification({
      state,
      ok: false,
      output: FAIL_OUTPUT,
    });
    refreshStuck(state);

    const enrichment = buildCrossFileCriticEnrichment({
      state,
      workspaceRoot: root,
    });
    expect(enrichment).not.toBeNull();
    expect(enrichment?.stuckPath).toBe("src/lock.ts");
    expect(enrichment?.siblings).toEqual(
      expect.arrayContaining(["src/pool.ts", "src/wal.ts"]),
    );
    expect(enrichment?.assertionDiff).toMatch(/free|busy/i);
    expect(enrichment?.enrichmentText).toMatch(/Sibling contract\/caller/i);
  });
});

function refreshStuck(
  state: ReturnType<typeof createCrossFileTunnelPivotState>,
): void {
  // evaluate sets stuck flag; call the internal refresh path via thresholds.
  state.stuckOnSingleFile =
    state.tunnelPath !== null &&
    state.consecutiveEditsOnTunnel >= CROSS_FILE_TUNNEL_MIN_EDITS &&
    state.unimprovedVerificationRuns >=
      CROSS_FILE_TUNNEL_MIN_UNIMPROVED_VERIFICATIONS;
}

describe("X14.1 TS2307 detection in bash tsc stdout/stderr", () => {
  it("extracts TS2307 from tsc stderr mentioning node:async_hooks", () => {
    const stderr =
      "src/lock.ts(1,24): error TS2307: Cannot find module 'node:async_hooks' or its corresponding type declarations.";
    const hits = extractMissingTypesHits(stderr);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.code).toBe("TS2307");
    expect(hits[0]?.target).toBe("node:async_hooks");
  });

  it("collects diagnostics from verification stdout+stderr and pivots", () => {
    const diagnosticText = collectMissingTypesDiagnosticText({
      content: '{"ok":false,"exitCode":2}',
      data: {
        stdout: "tsc --noEmit",
        stderr:
          "error TS2307: Cannot find module 'node:async_hooks' or its corresponding type declarations.",
      },
      verification: {
        stdout: "",
        stderr:
          "src/lock.ts:1:24 - error TS2307: Cannot find module 'node:async_hooks' or its corresponding type declarations.",
        summary: "Command failed (exit 2)",
      },
    });
    expect(diagnosticText).toMatch(/node:async_hooks/);

    const state = createMissingTypesPivotState();
    const pivot = evaluateMissingTypesPivot({ state, diagnosticText });
    expect(pivot).not.toBeNull();
    expect(pivot?.message).toContain(MISSING_TYPES_PIVOT_MARKER);
    expect(pivot?.message).toMatch(/Do NOT import unavailable Node built-ins/i);
    expect(pivot?.message).toMatch(/node:async_hooks/);
    expect(pivot?.message).toMatch(/pure language\/runtime-native/i);
  });
});
