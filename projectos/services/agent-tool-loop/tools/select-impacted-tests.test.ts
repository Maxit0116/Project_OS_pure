import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createBuiltinTools } from "../builtins.js";
import { writeCapabilityContext } from "../../harness/tool-policy.js";
import type { AgentToolExecutionContext } from "../types.js";
import {
  conventionTestCandidates,
  selectImpactedTests,
  selectImpactedTestsTool,
} from "./select-impacted-tests.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "impact-tests-"));
  disposers.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(root: string, rel: string, contents: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, contents, "utf8");
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectOSRoot: join(root, ".projectos"),
    projectId: "p",
    runId: "r",
    nodeId: "n",
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["."],
      }),
      allowedReadPaths: ["."],
    },
    permissionRules: [],
  };
}

describe("conventionTestCandidates", () => {
  it("maps implementation files to co-located test names", () => {
    const candidates = conventionTestCandidates("src/math.ts");
    expect(candidates).toContain("src/math.test.ts");
    expect(candidates).toContain("src/math.spec.ts");
    expect(candidates).toContain("src/__tests__/math.test.ts");
    expect(candidates).toContain("tests/src/math.test.ts");
  });

  it("returns empty for already-test paths", () => {
    expect(conventionTestCandidates("src/math.test.ts")).toEqual([]);
  });
});

describe("selectImpactedTests", () => {
  it("selects a direct co-located test for a changed source file", () => {
    const root = tempWorkspace();
    write(root, "src/math.ts", "export const add = (a: number, b: number) => a + b;\n");
    write(
      root,
      "src/math.test.ts",
      "import { add } from './math.js';\nexpect(add(1, 2)).toBe(3);\n",
    );
    write(root, "src/other.ts", "export const x = 1;\n");
    write(
      root,
      "src/other.test.ts",
      "import { x } from './other.js';\nexpect(x).toBe(1);\n",
    );

    const result = selectImpactedTests({
      workspaceRoot: root,
      changedFiles: ["src/math.ts"],
    });

    expect(result.impactedTests).toEqual(["src/math.test.ts"]);
    expect(result.fallbackToFullSuite).toBe(false);
    expect(result.vitestArgv).toEqual([
      "npx",
      "vitest",
      "run",
      "src/math.test.ts",
    ]);
    expect(result.vitestCommand).toContain("src/math.test.ts");
    expect(result.reasons[0]?.reasons.some((r) => r.includes("co-located"))).toBe(
      true,
    );
  });

  it("selects transitive (2-hop) reverse-import tests", () => {
    const root = tempWorkspace();
    write(root, "src/core.ts", "export const core = 1;\n");
    write(
      root,
      "src/helper.ts",
      "import { core } from './core.js';\nexport const helper = () => core;\n",
    );
    write(
      root,
      "src/helper.test.ts",
      "import { helper } from './helper.js';\nexpect(helper()).toBe(1);\n",
    );
    // Unrelated test should not be selected.
    write(root, "src/unrelated.ts", "export const u = 2;\n");
    write(
      root,
      "src/unrelated.test.ts",
      "import { u } from './unrelated.js';\nexpect(u).toBe(2);\n",
    );

    const result = selectImpactedTests({
      workspaceRoot: root,
      changedFiles: ["src/core.ts"],
      maxHops: 2,
    });

    expect(result.impactedTests).toContain("src/helper.test.ts");
    expect(result.impactedTests).not.toContain("src/unrelated.test.ts");
    expect(
      result.reasons
        .find((r) => r.testPath === "src/helper.test.ts")
        ?.reasons.some((r) => r.includes("2-hop") || r.includes("1-hop")),
    ).toBe(true);
  });

  it("includes a directly importing test at 1-hop", () => {
    const root = tempWorkspace();
    write(root, "src/lib.ts", "export const value = 42;\n");
    write(
      root,
      "test/lib.test.ts",
      "import { value } from '../src/lib.js';\nexpect(value).toBe(42);\n",
    );

    const result = selectImpactedTests({
      workspaceRoot: root,
      changedFiles: ["src/lib.ts"],
      maxHops: 1,
    });

    expect(result.impactedTests).toEqual(["test/lib.test.ts"]);
    expect(
      result.reasons[0]?.reasons.some((r) => r.includes("1-hop reverse import")),
    ).toBe(true);
  });

  it("falls back when no test maps to the changed files", () => {
    const root = tempWorkspace();
    write(root, "src/orphan.ts", "export const orphan = true;\n");
    write(
      root,
      "src/unrelated.test.ts",
      "export {};\nexpect(true).toBe(true);\n",
    );

    const result = selectImpactedTests({
      workspaceRoot: root,
      changedFiles: ["src/orphan.ts"],
    });

    expect(result.impactedTests).toEqual([]);
    expect(result.fallbackToFullSuite).toBe(true);
    expect(result.fallbackReason).toMatch(/No co-located or reverse-import/i);
    expect(result.vitestArgv).toEqual(["npx", "vitest", "run"]);
  });

  it("includes a changed test file itself", () => {
    const root = tempWorkspace();
    write(root, "src/math.ts", "export const add = (a: number, b: number) => a + b;\n");
    write(
      root,
      "src/math.test.ts",
      "import { add } from './math.js';\nexpect(add(1, 1)).toBe(2);\n",
    );

    const result = selectImpactedTests({
      workspaceRoot: root,
      changedFiles: ["src/math.test.ts"],
    });

    expect(result.impactedTests).toEqual(["src/math.test.ts"]);
    expect(result.reasons[0]?.reasons).toContain("changed test file");
  });
});

describe("select_impacted_tests tool", () => {
  it("is registered in the default builtin set", () => {
    const names = createBuiltinTools().map((tool) => tool.name);
    expect(names).toContain("select_impacted_tests");
  });

  it("returns structured data for the agent", async () => {
    const root = tempWorkspace();
    write(root, "src/a.ts", "export const a = 1;\n");
    write(root, "src/a.test.ts", "import { a } from './a.js';\nexpect(a).toBe(1);\n");

    const result = await selectImpactedTestsTool.execute(
      { paths: ["src/a.ts"] },
      ctxFor(root),
    );

    expect(result.ok).toBe(true);
    expect(result.isError).not.toBe(true);
    expect(result.data?.impactedTests).toEqual(["src/a.test.ts"]);
    expect(String(result.data?.vitestCommand ?? "")).toContain("src/a.test.ts");
  });
});
