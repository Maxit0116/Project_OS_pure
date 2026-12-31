/**
 * X3-A Fix 4 — Bash pipefail / EXIT_CODE surfacing & mutation accounting.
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
import { withBashPipefail } from "../../harness/hang-diagnostics.js";
import {
  alignOkWithExitCode,
  bashTool,
  formatExitCodeMarker,
  listPorcelainPaths,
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
  const root = mkdtempSync(join(tmpdir(), "pos-x3a-bash-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function initGit(root: string): void {
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x3a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x3a"], {
    cwd: root,
    encoding: "utf8",
  });
  writeFileSync(join(root, "README.md"), "# x3a\n", "utf8");
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
}

function ctxFor(root: string): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x3a_bash",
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

describe("X3-A EXIT_CODE helpers", () => {
  it("formats unmistakable EXIT_CODE markers and aligns ok with exit code", () => {
    expect(formatExitCodeMarker(0)).toBe("[EXIT_CODE=0]");
    expect(formatExitCodeMarker(1)).toBe("[EXIT_CODE=1]");
    expect(formatExitCodeMarker(null)).toBe("[EXIT_CODE=-1]");
    expect(alignOkWithExitCode(true, 0)).toBe(true);
    expect(alignOkWithExitCode(true, 1)).toBe(false);
    expect(alignOkWithExitCode(false, 0)).toBe(false);
  });

  it("withBashPipefail prefixes pipefail for bash", () => {
    expect(withBashPipefail("false | tail")).toMatch(/^set -o pipefail;/);
  });
});

describe("X3-A bash tool EXIT_CODE + mutations", () => {
  it("surfaces [EXIT_CODE=N] and isError for mid-pipe failures under pipefail", async () => {
    const root = tempWorkspace();
    initGit(root);
    const result = await bashTool.execute(
      { command: "false | tail -n 1" },
      ctxFor(root),
    );
    expect(result.ok).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/\[EXIT_CODE=[1-9]\d*\]/);
    expect(result.verification?.ok).toBe(false);
    expect(result.data?.exitCode).not.toBe(0);
  });

  it("captures heredoc untracked writes via porcelain mutation accounting", async () => {
    const root = tempWorkspace();
    initGit(root);
    // Seed a tracked file under src/ so porcelain reports the new file path
    // (not a collapsed `?? src/` directory entry).
    writeFileSync(join(root, "src/seed.ts"), "export {};\n", "utf8");
    spawnSync("git", ["add", "src/seed.ts"], { cwd: root, encoding: "utf8" });
    spawnSync("git", ["commit", "-m", "seed"], { cwd: root, encoding: "utf8" });

    const heredoc = `cat > src/builder.ts <<'EOF'
export function build() { return 1; }
EOF`;
    const result = await bashTool.execute({ command: heredoc }, ctxFor(root));
    expect(result.ok).toBe(true);
    expect(existsSync(join(root, "src/builder.ts"))).toBe(true);
    const porcelain = listPorcelainPaths(root);
    expect(porcelain.some((p) => p.replace(/\\/g, "/").endsWith("src/builder.ts"))).toBe(
      true,
    );
    const mutated = (result.data?.mutatedFiles as string[] | undefined) ?? [];
    expect(
      mutated.some((p) => p.replace(/\\/g, "/").endsWith("src/builder.ts")),
    ).toBe(true);
    expect(result.data?.bashEditDetected).toBe(true);
  });
});
