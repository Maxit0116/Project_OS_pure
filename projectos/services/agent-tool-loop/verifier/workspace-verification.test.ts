import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { resolveProjectOsPackageRoot } from "../../harness/sandbox-toolchain.js";
import {
  autoDetectTestCommand,
  buildDeterministicRepairPrompt,
  collectDiffSummary,
  discoverWorkspaceTsconfigProjects,
  ensureNodeTestTimeout,
  formatVerificationReportSummary,
  resolveVerificationTsc,
  runWorkspaceVerification,
  snapshotWorkspaceFiles,
  workspaceFingerprintChanged,
  workspaceHasChangesSince,
  workspaceHasUncommittedChanges,
} from "./workspace-verification.js";
import type { VerificationCommandRunner } from "./types.js";
import { execFileSync } from "node:child_process";

const PROJECTOS_ROOT =
  resolveProjectOsPackageRoot({
    startDirs: [dirname(fileURLToPath(import.meta.url))],
  }) ?? join(dirname(fileURLToPath(import.meta.url)), "../../..");
const HOST_TSC = join(
  PROJECTOS_ROOT,
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
const HOST_BIN = join(PROJECTOS_ROOT, "node_modules", ".bin");

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(name = "atl-verify-"): string {
  const root = mkdtempSync(join(tmpdir(), name));
  roots.push(root);
  return root;
}

describe("collectDiffSummary", () => {
  it("falls back to workspace file diffs when not a git repo", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "a.ts"), "export const a = 1;\n");
    const summary = collectDiffSummary({
      workspaceRoot: root,
      fallbackDiffs: [
        {
          path: "a.ts",
          diff: "-export const a = 0;\n+export const a = 1;\n",
        },
      ],
    });
    expect(summary.source).toBe("workspace_fallback");
    expect(summary.changedFiles).toEqual(["a.ts"]);
    expect(summary.unifiedDiff).toContain("a.ts");
  });
});

describe("autoDetectTestCommand", () => {
  it("detects test.ts with node --test strip-types and --test-timeout", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "test.ts"), "import 'node:test';\n");
    const cmd = autoDetectTestCommand(root);
    expect(cmd).not.toBeNull();
    expect(cmd).toContain("--experimental-strip-types");
    expect(cmd).toContain("--test");
    expect(cmd).toContain("--test-timeout=15000");
    expect(cmd!.at(-1)).toBe("test.ts");
  });
});

describe("ensureNodeTestTimeout", () => {
  it("injects --test-timeout after --test when missing", () => {
    expect(
      ensureNodeTestTimeout([process.execPath, "--test", "test.js"], 12_000),
    ).toEqual([
      process.execPath,
      "--test",
      "--test-timeout=12000",
      "test.js",
    ]);
  });

  it("leaves argv unchanged when --test-timeout already present", () => {
    const argv = [process.execPath, "--test", "--test-timeout=5000", "a.js"];
    expect(ensureNodeTestTimeout(argv, 15_000)).toEqual(argv);
  });
});

describe("resolveVerificationTsc (V9-1)", () => {
  it("resolves host projectos tsc when workspace has no node_modules", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "tsconfig.json"), "{}");
    const resolved = resolveVerificationTsc(root);
    expect(resolved).not.toBeNull();
    expect(resolved!.command).toBe(process.execPath);
    expect(resolved!.prefixArgs[0]).toBeTruthy();
    expect(resolved!.prefixArgs[0]!.includes("typescript") || resolved!.prefixArgs[0]!.endsWith("tsc")).toBe(
      true,
    );
  });

  it("prefers explicit tscBinPath over host discovery", () => {
    const root = tempWorkspace();
    expect(resolveVerificationTsc(root, { tscBinPath: HOST_TSC })).toEqual({
      command: process.execPath,
      prefixArgs: [HOST_TSC],
    });
  });

  it("finds tsc inside extraReadOnlyBinDirs", () => {
    const root = tempWorkspace();
    const resolved = resolveVerificationTsc(root, {
      extraReadOnlyBinDirs: [HOST_BIN],
    });
    expect(resolved).not.toBeNull();
    expect(resolved!.prefixArgs[0]).toBeTruthy();
  });
});

describe("discoverWorkspaceTsconfigProjects / git dirty (V11-1)", () => {
  it("prefers root tsconfig for multi-package layouts", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "tsconfig.json"), '{"files":[]}');
    mkdirSync(join(root, "packages", "scheduler"), { recursive: true });
    writeFileSync(
      join(root, "packages", "scheduler", "tsconfig.json"),
      '{"files":[]}',
    );
    expect(discoverWorkspaceTsconfigProjects(root)).toEqual(["tsconfig.json"]);
  });

  it("falls back to packages/*/tsconfig.json when root is missing", () => {
    const root = tempWorkspace();
    mkdirSync(join(root, "packages", "scheduler"), { recursive: true });
    writeFileSync(
      join(root, "packages", "scheduler", "tsconfig.json"),
      '{"files":[]}',
    );
    expect(discoverWorkspaceTsconfigProjects(root)).toEqual([
      "packages/scheduler/tsconfig.json",
    ]);
  });

  it("detects git porcelain dirty after a tracked-file rewrite", () => {
    const root = tempWorkspace("atl-git-dirty-");
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "v11@test"], {
      cwd: root,
      stdio: "ignore",
    });
    execFileSync("git", ["config", "user.name", "v11"], {
      cwd: root,
      stdio: "ignore",
    });
    writeFileSync(join(root, "a.ts"), "export const a = 1;\n");
    execFileSync("git", ["add", "a.ts"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "seed"], {
      cwd: root,
      stdio: "ignore",
    });
    expect(workspaceHasUncommittedChanges(root)).toBe(false);
    writeFileSync(join(root, "a.ts"), "export const a = 2;\n");
    expect(workspaceHasUncommittedChanges(root)).toBe(true);
  });

  it("V12-2: detects pure-bash edits in non-git workspaces via mtime fingerprint", () => {
    const root = tempWorkspace("atl-nongit-fp-");
    writeFileSync(join(root, "schema.ts"), "export const v = 1;\n");
    const baseline = snapshotWorkspaceFiles(root);
    expect(workspaceHasChangesSince(root, baseline)).toBe(false);
    expect(workspaceHasUncommittedChanges(root)).toBe(false);

    writeFileSync(join(root, "schema.ts"), "export const v = 2;\n");
    expect(workspaceHasChangesSince(root, baseline)).toBe(true);
    expect(
      workspaceFingerprintChanged(baseline, snapshotWorkspaceFiles(root)),
    ).toBe(true);
  });
});

describe("runWorkspaceVerification", () => {
  it("V11-1: catches TS2412 in multi-package repo via root tsconfig", async () => {
    const root = tempWorkspace("atl-multipkg-");
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          skipLibCheck: true,
        },
        include: ["packages/**/*.ts"],
      }),
    );
    mkdirSync(join(root, "packages", "scheduler"), { recursive: true });
    writeFileSync(
      join(root, "packages", "scheduler", "cancel.ts"),
      [
        "export type CancelOpts = { reason?: string };",
        "export function cancel(opts: CancelOpts): CancelOpts {",
        "  // Intentionally illegal under exactOptionalPropertyTypes (TS2412/TS2375 family).",
        "  return { reason: undefined };",
        "}",
        "",
      ].join("\n"),
    );

    const projectsSeen: string[] = [];
    const runner: VerificationCommandRunner = async ({ args }) => {
      const pIdx = args.indexOf("-p");
      if (pIdx >= 0 && args[pIdx + 1]) projectsSeen.push(String(args[pIdx + 1]));
      return {
        exitCode: 2,
        stdout: "",
        stderr:
          "packages/scheduler/cancel.ts(4,3): error TS2412: Type '{ reason: undefined; }' is not assignable with 'exactOptionalPropertyTypes: true'.\n",
        durationMs: 10,
      };
    };

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      runTests: false,
      runner,
      fallbackDiffs: [
        {
          path: "packages/scheduler/cancel.ts",
          diff: "+return { reason: undefined };\n",
        },
      ],
    });

    expect(projectsSeen).toContain("tsconfig.json");
    expect(report.passed).toBe(false);
    expect(report.typecheckSkipped).toBeFalsy();
    expect(report.typecheckErrors.some((e) => e.code === "TS2412")).toBe(true);
    expect(report.typecheckErrors[0]?.path).toMatch(/cancel\.ts/);
  });

  it("catches exactOptionalPropertyTypes tsc errors via injectable runner", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
        },
        include: ["src/**/*.ts"],
      }),
    );
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "index.ts"),
      "export type Opts = { flag?: boolean };\nexport const o: Opts = { flag: undefined };\n",
    );

    const runner: VerificationCommandRunner = async ({ args }) => {
      expect(args).toContain("--noEmit");
      return {
        exitCode: 2,
        stdout: "",
        stderr:
          "src/index.ts(2,26): error TS2375: Type '{ flag: undefined; }' is not assignable to type 'Opts' with 'exactOptionalPropertyTypes: true'.\n",
        durationMs: 12,
      };
    };

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      runTests: false,
      runner,
      fallbackDiffs: [
        {
          path: "src/index.ts",
          diff: "+export const o: Opts = { flag: undefined };\n",
        },
      ],
    });

    expect(report.passed).toBe(false);
    expect(report.typecheckErrors.length).toBeGreaterThan(0);
    expect(report.typecheckErrors[0]?.code).toBe("TS2375");
    expect(report.typecheckErrors[0]?.path).toContain("index.ts");
    expect(formatVerificationReportSummary(report)).toContain("FAILED");
    const prompt = buildDeterministicRepairPrompt(report);
    expect(prompt).toContain("TS2375");
    expect(prompt).toContain("exactOptionalPropertyTypes");
  });

  it("passes clean when tsc and tests both exit 0", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({ compilerOptions: { strict: true, noEmit: true } }),
    );
    writeFileSync(join(root, "test.ts"), "import 'node:test';\n");

    let calls = 0;
    const runner: VerificationCommandRunner = async () => {
      calls += 1;
      return {
        exitCode: 0,
        stdout: "ok",
        stderr: "",
        durationMs: 5,
      };
    };

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      runner,
      fallbackDiffs: [{ path: "src/a.ts", diff: "+x\n" }],
    });
    expect(report.passed).toBe(true);
    expect(report.typecheckErrors).toEqual([]);
    expect(report.testFailures).toEqual([]);
    expect(calls).toBe(2); // tsc + tests
  });

  it("records test failures from non-zero exit", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "test.ts"), "");
    const runner: VerificationCommandRunner = async ({ args }) => {
      if (args.includes("--test") || args.includes("test.ts")) {
        expect(args).toContain("--test-timeout=15000");
        return {
          exitCode: 1,
          stdout: "not ok 1 - preserves barrel export\n",
          stderr: "",
          durationMs: 8,
        };
      }
      return { exitCode: 0, stdout: "", stderr: "", durationMs: 1 };
    };

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      typecheck: false,
      runner,
    });
    expect(report.passed).toBe(false);
    expect(report.testFailures.length).toBeGreaterThan(0);
    expect(report.testFailures[0]?.message).toMatch(/barrel|preserves|test/i);
  });

  it("runs real tsc --noEmit in a temp workspace with no local node_modules (V9-1)", async () => {
    expect(HOST_TSC).toBeTruthy();
    const root = tempWorkspace("atl-verify-real-tsc-");
    // Intentionally NO workspace node_modules.
    writeFileSync(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          skipLibCheck: true,
        },
        include: ["src/**/*.ts"],
      }),
    );
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "index.ts"),
      "export type Opts = { flag?: boolean };\nexport const o: Opts = { flag: undefined };\n",
    );

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      runTests: false,
      // Default runner — must discover host projectos tsc.
      extraReadOnlyBinDirs: [HOST_BIN],
      timeoutMs: 15_000,
      fallbackDiffs: [
        {
          path: "src/index.ts",
          diff: "+export const o: Opts = { flag: undefined };\n",
        },
      ],
    });

    expect(report.typecheckSkipped).toBeFalsy();
    expect(report.passed).toBe(false);
    expect(report.typecheckErrors.length).toBeGreaterThan(0);
    const codes = report.typecheckErrors.map((e) => e.code).join(" ");
    const messages = report.typecheckErrors.map((e) => e.message).join("\n");
    expect(`${codes}\n${messages}`).toMatch(/TS2375|exactOptionalPropertyTypes/i);
  });

  it("returns partial stdout/stderr when node --test times out (V9-1)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "test.mjs"), "import 'node:test';\n");
    const runner: VerificationCommandRunner = async () => ({
      exitCode: null,
      stdout: "# Subtest: hangs forever\n    not ok 1 - hangs forever\n",
      stderr: "",
      durationMs: 50,
      timedOut: true,
    });

    const report = await runWorkspaceVerification({
      workspaceRoot: root,
      typecheck: false,
      runner,
      timeoutMs: 50,
    });
    expect(report.passed).toBe(false);
    expect(report.testFailures[0]?.message).toMatch(/timed out/i);
    expect(report.testFailures[0]?.raw).toMatch(/hangs forever/);
    expect(report.notes?.some((n) => n.includes("hangs forever"))).toBe(true);
  });
});
