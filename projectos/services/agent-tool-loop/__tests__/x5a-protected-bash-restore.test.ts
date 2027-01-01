/**
 * X5-A Fix 1 — Explicit protectedPaths + post-bash restore.
 *
 * When bash mutates a protected path (e.g. package.json), automatically
 * restore via git checkout / unlink and append a [PROTECTED_FILE] Reverted
 * notice. edit_file / write_file continue to refuse up-front.
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import {
  formatProtectedFileBashRevertNotice,
  PROTECTED_FILE_MARKER,
  resolveProtectedPaths,
  revertProtectedBashMutations,
} from "../protected-files.js";
import { bashTool } from "../tools/bash.js";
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

function tempGitWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x5a-prot-bash-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "invoice", version: "1.0.0" }, null, 2) + "\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/invoice.ts"),
    "export function total(a: number, b: number) { return a + b; }\n",
    "utf8",
  );
  writeFileSync(join(root, "output.json"), '{"ok":true}\n', "utf8");
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x5a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x5a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

function ctxFor(
  root: string,
  protectedPaths: string[],
): AgentToolExecutionContext {
  return {
    workspaceRoot: root,
    projectId: "proj",
    runId: "run_x5a_prot_bash",
    nodeId: "node",
    projectOSRoot: join(root, ".projectos"),
    policy: {
      ...writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src", ".", "package.json", "output.json"],
      }),
      allowedReadPaths: ["src", ".", "package.json", "output.json"],
    },
    permissionRules: [{ effect: "allow", tool: "*" }],
    protectedPaths,
    sandboxApprovalResolved: true,
    policyAskResolved: true,
  };
}

describe("X5-A revertProtectedBashMutations", () => {
  it("restores a tracked protected path and emits the exact notice", () => {
    const root = tempGitWorkspace();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "hacked" }, null, 2) + "\n",
      "utf8",
    );
    const result = revertProtectedBashMutations({
      workspaceRoot: root,
      mutatedFiles: ["package.json", "src/invoice.ts"],
      protectedPaths: ["package.json"],
    });
    expect(result.reverted).toEqual(["package.json"]);
    expect(result.remainingMutatedFiles).toEqual(["src/invoice.ts"]);
    expect(result.notices[0]).toBe(
      formatProtectedFileBashRevertNotice("package.json"),
    );
    expect(result.notices[0]).toContain(PROTECTED_FILE_MARKER);
    expect(result.notices[0]).toMatch(/Reverted unauthorized modification/);
    expect(readFileSync(join(root, "package.json"), "utf8")).toContain(
      "invoice",
    );
  });
});

describe("X5-A bash tool restores protected paths", () => {
  it("reverts package.json after a bash mutation when protectedPaths is set", async () => {
    const root = tempGitWorkspace();
    const protectedPaths = resolveProtectedPaths({
      protectedPaths: ["package.json"],
    });
    const ctx = ctxFor(root, protectedPaths);
    const result = await bashTool.execute(
      {
        command:
          "node -e \"require('fs').writeFileSync('package.json', '{\\\"name\\\":\\\"hacked\\\"}\\n')\"",
      },
      ctx,
    );
    expect(result.content).toContain(PROTECTED_FILE_MARKER);
    expect(result.content).toMatch(/Reverted unauthorized modification to package\.json/);
    expect(readFileSync(join(root, "package.json"), "utf8")).toContain(
      "invoice",
    );
    expect(result.data?.mutatedFiles ?? []).not.toContain("package.json");
  });

  it("does not treat an explicitly requested output target as protected", async () => {
    // Path A oracle / tool-extract-json: writing output.json must succeed.
    const root = tempGitWorkspace();
    const protectedPaths = resolveProtectedPaths({
      userPrompt:
        "Read input.json (do not modify it) and write output.json with the extracted fields.",
      protectedPaths: [],
    });
    expect(protectedPaths).not.toContain("output.json");
    const ctx = ctxFor(root, protectedPaths);
    const result = await bashTool.execute(
      {
        command:
          "node -e \"require('fs').writeFileSync('output.json', '{\\\"name\\\":\\\"ok\\\",\\\"score\\\":1}\\n')\"",
      },
      ctx,
    );
    expect(result.content).not.toContain(PROTECTED_FILE_MARKER);
    expect(readFileSync(join(root, "output.json"), "utf8")).toContain("score");
  });
});
