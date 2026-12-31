/**
 * X4-A Fix 1 — bashMutationEdits porcelain accounting.
 *
 * Test-runner build/temp/cache outputs must NOT inflate mutation counts;
 * only genuine newly dirty source paths (vs pre-command porcelain) count.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import {
  bashTool,
  isNoisePorcelainPath,
  listPorcelainPaths,
  mergeMutationReport,
} from "../tools/bash.js";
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
  const root = mkdtempSync(join(tmpdir(), "pos-x4a-bash-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function initGit(root: string): void {
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x4a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x4a"], {
    cwd: root,
    encoding: "utf8",
  });
  writeFileSync(join(root, "README.md"), "# x4a\n", "utf8");
  writeFileSync(join(root, ".gitignore"), "node_modules/\ndist/\nbuild/\n.cache/\n.vitest/\n*.tmp\n*.log\n", "utf8");
  writeFileSync(join(root, "src/seed.ts"), "export {};\n", "utf8");
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x4a_bash",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src", "."],
      }),
      allowedReadPaths: ["src", "."],
    },
    permissionRules: [{ effect: "allow", tool: "shell" }],
  };
}

describe("X4-A porcelain noise filtering", () => {
  it("flags build/temp/cache paths as noise", () => {
    expect(isNoisePorcelainPath("dist/out.js")).toBe(true);
    expect(isNoisePorcelainPath("build/index.js")).toBe(true);
    expect(isNoisePorcelainPath("node_modules/foo/index.js")).toBe(true);
    expect(isNoisePorcelainPath(".cache/x")).toBe(true);
    expect(isNoisePorcelainPath(".vitest/results.json")).toBe(true);
    expect(isNoisePorcelainPath("tmp/foo.tmp")).toBe(true);
    expect(isNoisePorcelainPath("npm.log")).toBe(true);
    expect(isNoisePorcelainPath("src/builder.ts")).toBe(false);
  });

  it("ignores gitignored build outputs in porcelain listing", () => {
    const root = tempWorkspace();
    initGit(root);
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(join(root, "dist/out.js"), "export {};\n", "utf8");
    mkdirSync(join(root, ".vitest"), { recursive: true });
    writeFileSync(join(root, ".vitest/results.json"), "{}\n", "utf8");
    writeFileSync(join(root, "scratch.tmp"), "x\n", "utf8");

    const porcelain = listPorcelainPaths(root);
    expect(porcelain.some((p) => p.includes("dist/"))).toBe(false);
    expect(porcelain.some((p) => p.includes(".vitest"))).toBe(false);
    expect(porcelain.some((p) => p.endsWith(".tmp"))).toBe(false);
  });

  it("diffs against pre-command porcelain so only newly dirty sources count", () => {
    const root = tempWorkspace();
    initGit(root);
    // Pre-existing dirty source (already dirty before the "command").
    writeFileSync(join(root, "src/seed.ts"), "export const v = 1;\n", "utf8");
    const before = listPorcelainPaths(root);
    expect(before.some((p) => p.endsWith("src/seed.ts"))).toBe(true);

    // Simulate after: same dirty seed + a new heredoc file.
    writeFileSync(
      join(root, "src/builder.ts"),
      "export function build() { return 1; }\n",
      "utf8",
    );
    // Also create a noise path that somehow appears (untracked, not ignored
    // by name alone under a non-gitignored dir — filtered by noise rules).
    mkdirSync(join(root, "coverage"), { recursive: true });
    writeFileSync(join(root, "coverage/lcov.info"), "TN:\n", "utf8");

    const merged = mergeMutationReport(
      {
        bashEditDetected: false,
        mutatedFiles: [],
        sourceEditDetected: false,
        beforeOk: true,
        afterOk: true,
      },
      root,
      before,
    );
    expect(merged?.mutatedFiles.some((p) => p.endsWith("src/builder.ts"))).toBe(
      true,
    );
    // Pre-existing dirtiness must not be re-counted.
    expect(merged?.mutatedFiles.some((p) => p.endsWith("src/seed.ts"))).toBe(
      false,
    );
    expect(merged?.mutatedFiles.some((p) => p.includes("coverage"))).toBe(
      false,
    );
  });

  it("bash tool accounts heredoc source writes without counting ignored caches", async () => {
    const root = tempWorkspace();
    initGit(root);

    const command = [
      `mkdir -p dist .vitest`,
      `echo 'cache' > dist/out.js`,
      `echo '{}' > .vitest/results.json`,
      `echo 'tmp' > scratch.tmp`,
      `cat > src/builder.ts <<'EOF'`,
      `export function build() { return 1; }`,
      `EOF`,
    ].join("\n");

    const result = await bashTool.execute({ command }, ctxFor(root));
    expect(result.ok).toBe(true);
    expect(existsSync(join(root, "src/builder.ts"))).toBe(true);

    const mutated = (result.data?.mutatedFiles as string[] | undefined) ?? [];
    expect(
      mutated.some((p) => p.replace(/\\/g, "/").endsWith("src/builder.ts")),
    ).toBe(true);
    expect(mutated.some((p) => /dist\/|\.vitest|\.tmp$/.test(p))).toBe(false);
    expect(result.data?.bashEditDetected).toBe(true);
  });
});
