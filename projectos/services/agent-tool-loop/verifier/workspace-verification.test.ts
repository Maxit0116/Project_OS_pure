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
  autoDetectTestCommand,
  buildDeterministicRepairPrompt,
  collectDiffSummary,
  formatVerificationReportSummary,
  runWorkspaceVerification,
} from "./workspace-verification.js";
import type { VerificationCommandRunner } from "./types.js";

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
  it("detects test.ts with node --test strip-types", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "test.ts"), "import 'node:test';\n");
    const cmd = autoDetectTestCommand(root);
    expect(cmd).not.toBeNull();
    expect(cmd!.slice(-3)).toEqual([
      "--experimental-strip-types",
      "--test",
      "test.ts",
    ]);
  });
});

describe("runWorkspaceVerification", () => {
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
});
