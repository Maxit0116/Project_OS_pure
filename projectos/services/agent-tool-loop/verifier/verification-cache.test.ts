/**
 * Path C V17 — verification dedupe + workspace fingerprint cache.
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
  VERIFICATION_CACHE_HIT_NOTE,
  WorkspaceVerificationCache,
  clearSharedWorkspaceVerificationCache,
  digestVerificationCommands,
  digestWorkspaceFingerprint,
  workspaceVerificationFingerprints,
} from "./verification-cache.js";
import {
  runWorkspaceVerification,
  snapshotWorkspaceFiles,
} from "./workspace-verification.js";
import type { VerificationReport } from "./types.js";

const disposers: Array<() => void> = [];
afterEach(() => {
  clearSharedWorkspaceVerificationCache();
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  disposers.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
}

function passingReport(overrides: Partial<VerificationReport> = {}): VerificationReport {
  return {
    passed: true,
    typecheckErrors: [],
    testFailures: [],
    diffSummary: {
      changedFiles: ["src/a.ts"],
      unifiedDiff: "",
      truncated: false,
      source: "workspace_fallback",
    },
    durationMs: 42,
    ...overrides,
  };
}

describe("WorkspaceVerificationCache (V17)", () => {
  it("digests fingerprints stably regardless of map insertion order", () => {
    const a = new Map<string, string>([
      ["b.ts", "1:2"],
      ["a.ts", "3:4"],
    ]);
    const b = new Map<string, string>([
      ["a.ts", "3:4"],
      ["b.ts", "1:2"],
    ]);
    expect(digestWorkspaceFingerprint(a)).toBe(digestWorkspaceFingerprint(b));
  });

  it("returns a cache hit only for identical workspace+command passing checks", () => {
    const cache = new WorkspaceVerificationCache();
    const workspaceRoot = tempDir("ver-cache-");
    writeFileSync(join(workspaceRoot, "ok.ts"), "export const x = 1;\n");
    const { fingerprintDigest } = workspaceVerificationFingerprints(workspaceRoot);
    const commandDigest = digestVerificationCommands({
      typecheck: true,
      runTests: false,
      tscProjects: ["."],
    });
    const key = { workspaceRoot, fingerprintDigest, commandDigest };
    expect(cache.lookup(key)).toBeNull();

    cache.save(key, passingReport());
    const hit = cache.lookup(key);
    expect(hit).not.toBeNull();
    expect(hit?.passed).toBe(true);
    expect(hit?.typecheckSkipped).toBe(true);
    expect(hit?.notes?.some((n) => n.includes(VERIFICATION_CACHE_HIT_NOTE))).toBe(
      true,
    );
    expect(hit?.durationMs).toBe(0);
  });

  it("does not cache failures", () => {
    const cache = new WorkspaceVerificationCache();
    const workspaceRoot = tempDir("ver-cache-fail-");
    const { fingerprintDigest } = workspaceVerificationFingerprints(workspaceRoot);
    const commandDigest = digestVerificationCommands({
      typecheck: true,
      runTests: true,
    });
    cache.save(
      { workspaceRoot, fingerprintDigest, commandDigest },
      passingReport({ passed: false, typecheckErrors: [
        {
          path: "a.ts",
          line: 1,
          column: 1,
          message: "boom",
          severity: "error",
        },
      ] }),
    );
    expect(
      cache.lookup({ workspaceRoot, fingerprintDigest, commandDigest }),
    ).toBeNull();
  });

  it("runWorkspaceVerification skips a second identical passing check", async () => {
    const workspaceRoot = tempDir("ver-cache-run-");
    mkdirSync(join(workspaceRoot, "src"), { recursive: true });
    writeFileSync(
      join(workspaceRoot, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, target: "ES2022" },
        include: ["src/**/*.ts"],
      }),
    );
    writeFileSync(join(workspaceRoot, "src", "a.ts"), "export const n = 1;\n");

    let tscCalls = 0;
    const runner = async () => {
      tscCalls += 1;
      return { exitCode: 0, stdout: "", stderr: "", durationMs: 5 };
    };

    const first = await runWorkspaceVerification({
      workspaceRoot,
      runner,
      typecheck: true,
      runTests: false,
      verificationCache: true,
    });
    expect(first.passed).toBe(true);
    expect(tscCalls).toBe(1);

    const second = await runWorkspaceVerification({
      workspaceRoot,
      runner,
      typecheck: true,
      runTests: false,
      verificationCache: true,
    });
    expect(second.passed).toBe(true);
    expect(tscCalls).toBe(1); // skipped
    expect(
      second.notes?.some((n) => n.includes(VERIFICATION_CACHE_HIT_NOTE)),
    ).toBe(true);

    // Mutate workspace → cache miss.
    writeFileSync(join(workspaceRoot, "src", "a.ts"), "export const n = 2;\n");
    // Force fingerprint change visibility.
    expect(
      digestWorkspaceFingerprint(snapshotWorkspaceFiles(workspaceRoot)),
    ).not.toBe(
      digestWorkspaceFingerprint(
        new Map([["src/a.ts", "stale"]]),
      ),
    );

    const third = await runWorkspaceVerification({
      workspaceRoot,
      runner,
      typecheck: true,
      runTests: false,
      verificationCache: true,
    });
    expect(third.passed).toBe(true);
    expect(tscCalls).toBe(2);
  });
});
