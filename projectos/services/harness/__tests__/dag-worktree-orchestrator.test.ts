/**
 * Path C V15-2 — real temp-git-repo integration tests for the Graph DAG
 * multi-worktree heterogeneous engine orchestrator.
 *
 * 100% offline / deterministic — no API keys, no network.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import {
  DagWorktreeOrchestrator,
  findOwnershipViolations,
  validateTaskDag,
  type DagNodeExecutor,
  type DagNodeSpec,
} from "../dag-worktree-orchestrator.js";

const tempRoots: string[] = [];

function trackTemp(root: string): string {
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop()!;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function runGit(
  cwd: string,
  args: readonly string[],
): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function initGitRepo(
  contents: Record<string, string> = {
    "README.md": "# fixture\n",
    "src/a.ts": "export const a = 1;\n",
    "src/b.ts": "export const b = 1;\n",
    "src/shared.ts": "export const shared = 0;\n",
  },
): string {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-dag-git-")));
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "dag-test@example.com"]);
  runGit(root, ["config", "user.name", "Dag Test"]);
  // Avoid "master"/"main" ambiguity across git versions.
  runGit(root, ["checkout", "-b", "main"]);
  for (const [rel, body] of Object.entries(contents)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
    runGit(root, ["add", rel]);
  }
  runGit(root, ["commit", "-m", "init"]);
  return root;
}

function listWorktrees(repoRoot: string): string[] {
  const listed = runGit(repoRoot, ["worktree", "list", "--porcelain"]);
  return listed.stdout
    .split("\n")
    .filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length));
}

function writeInWorktree(worktreePath: string, rel: string, body: string): void {
  const abs = join(worktreePath, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, body, "utf8");
}

describe("validateTaskDag", () => {
  it("rejects cyclic DAGs cleanly with cycle metadata", () => {
    const nodes: DagNodeSpec[] = [
      {
        id: "a",
        title: "A",
        prompt: "a",
        dependsOn: ["c"],
      },
      {
        id: "b",
        title: "B",
        prompt: "b",
        dependsOn: ["a"],
      },
      {
        id: "c",
        title: "C",
        prompt: "c",
        dependsOn: ["b"],
      },
    ];
    const result = validateTaskDag(nodes);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/cycle/i);
    expect(result.cycle?.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects unknown dependency references", () => {
    const result = validateTaskDag([
      { id: "a", title: "A", prompt: "a", dependsOn: ["missing"] },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/unknown node 'missing'/);
  });

  it("returns a stable topological order for a diamond", () => {
    const result = validateTaskDag([
      { id: "discover", title: "D", prompt: "d", dependsOn: [] },
      { id: "left", title: "L", prompt: "l", dependsOn: ["discover"] },
      { id: "right", title: "R", prompt: "r", dependsOn: ["discover"] },
      {
        id: "integrate",
        title: "I",
        prompt: "i",
        dependsOn: ["left", "right"],
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.order[0]).toBe("discover");
    expect(result.order.indexOf("left")).toBeLessThan(
      result.order.indexOf("integrate"),
    );
    expect(result.order.indexOf("right")).toBeLessThan(
      result.order.indexOf("integrate"),
    );
  });
});

describe("findOwnershipViolations", () => {
  it("allows edits under owned prefixes and rejects outsiders", () => {
    expect(
      findOwnershipViolations(
        ["src/a.ts", "src/nested/x.ts"],
        ["src/"],
      ),
    ).toEqual([]);
    expect(
      findOwnershipViolations(["src/a.ts", "lib/b.ts"], ["src"]),
    ).toEqual(["lib/b.ts"]);
  });
});

describe("DagWorktreeOrchestrator", () => {
  it("runs a parallel diamond DAG across 2 engines, shares discovery context, merges cleanly, and removes worktrees", async () => {
    const repo = initGitRepo();
    const baseSha = runGit(repo, ["rev-parse", "HEAD"]).stdout;
    const enginesSeen: string[] = [];
    const parallelStarted: number[] = [];

    const executor: DagNodeExecutor = {
      async execute(ctx) {
        enginesSeen.push(ctx.node.engine ?? "path-c");
        if (ctx.node.id === "discover") {
          expect(ctx.node.readOnly).toBe(true);
          return {
            sharedContext: {
              targets: ["src/a.ts", "src/b.ts"],
              note: "disjoint ownership",
            },
            notes: "discovery complete",
          };
        }

        if (ctx.node.id === "left" || ctx.node.id === "right") {
          parallelStarted.push(Date.now());
          // Prove discovery context flowed into coding nodes.
          expect(ctx.sharedContext.discover).toEqual({
            targets: ["src/a.ts", "src/b.ts"],
            note: "disjoint ownership",
          });
          // Overlap briefly so the wave is concurrent under maxConcurrency>=2.
          await new Promise((r) => setTimeout(r, 40));
          const file = ctx.node.id === "left" ? "src/a.ts" : "src/b.ts";
          const marker =
            ctx.node.id === "left" ? "export const a = 42;\n" : "export const b = 99;\n";
          writeInWorktree(ctx.worktreePath, file, marker);
          return { notes: `edited ${file} via ${ctx.node.engine}` };
        }

        if (ctx.node.id === "integrate") {
          // Integration node sees both merged coding results on disk.
          const a = readFileSync(join(ctx.worktreePath, "src/a.ts"), "utf8");
          const b = readFileSync(join(ctx.worktreePath, "src/b.ts"), "utf8");
          expect(a).toContain("42");
          expect(b).toContain("99");
          writeInWorktree(
            ctx.worktreePath,
            "src/shared.ts",
            "export const shared = 42 + 99;\n",
          );
          return { notes: "integration edit" };
        }

        throw new Error(`unexpected node ${ctx.node.id}`);
      },
    };

    const nodes: DagNodeSpec[] = [
      {
        id: "discover",
        title: "Discover targets",
        prompt: "Find disjoint edit targets",
        dependsOn: [],
        engine: "path-c",
        readOnly: true,
      },
      {
        id: "left",
        title: "Edit A",
        prompt: "Update src/a.ts",
        dependsOn: ["discover"],
        engine: "claude-code",
        ownedPaths: ["src/a.ts"],
        verifyCommand: "node -e \"require('fs').accessSync('src/a.ts'); process.exit(0)\"",
        sharedContextFrom: ["discover"],
      },
      {
        id: "right",
        title: "Edit B",
        prompt: "Update src/b.ts",
        dependsOn: ["discover"],
        engine: "codex",
        ownedPaths: ["src/b.ts"],
        verifyCommand: "node -e \"require('fs').accessSync('src/b.ts'); process.exit(0)\"",
        sharedContextFrom: ["discover"],
      },
      {
        id: "integrate",
        title: "Integrate",
        prompt: "Combine results",
        dependsOn: ["left", "right"],
        engine: "path-c",
        ownedPaths: ["src/"],
        verifyCommand: "node -e \"process.exit(0)\"",
      },
    ];

    const orchestrator = new DagWorktreeOrchestrator();
    const result = await orchestrator.run({
      repoRoot: repo,
      nodes,
      executor,
      maxConcurrency: 2,
      integrationBranch: "projectos/dag-integration/test-diamond",
    });

    expect(result.success).toBe(true);
    expect(result.error).toBeNull();
    expect(result.baseHeadSha).toBe(baseSha);
    expect(result.finalHeadSha).not.toBe(baseSha);
    expect(result.sharedContext.discover).toEqual({
      targets: ["src/a.ts", "src/b.ts"],
      note: "disjoint ownership",
    });

    const byId = Object.fromEntries(result.nodes.map((n) => [n.id, n]));
    expect(byId.discover?.status).toBe("completed");
    expect(byId.left?.status).toBe("merged");
    expect(byId.right?.status).toBe("merged");
    expect(byId.integrate?.status).toBe("merged");
    expect(byId.left?.engine).toBe("claude-code");
    expect(byId.right?.engine).toBe("codex");
    expect(byId.left?.verifierPassed).toBe(true);
    expect(byId.right?.verifierPassed).toBe(true);
    expect(byId.left?.mergeCommitSha).toBeTruthy();
    expect(byId.right?.mergeCommitSha).toBeTruthy();
    expect(byId.left?.changedFiles).toContain("src/a.ts");
    expect(byId.right?.changedFiles).toContain("src/b.ts");

    // Engines routed as declared.
    expect(enginesSeen).toEqual(
      expect.arrayContaining(["path-c", "claude-code", "codex", "path-c"]),
    );

    // Parallel wave: left & right should have overlapped in wall time.
    expect(parallelStarted.length).toBe(2);
    expect(Math.abs(parallelStarted[0]! - parallelStarted[1]!)).toBeLessThan(80);

    // Integration branch holds all three coding edits.
    expect(readFileSync(join(repo, "src/a.ts"), "utf8")).toContain("42");
    expect(readFileSync(join(repo, "src/b.ts"), "utf8")).toContain("99");
    expect(readFileSync(join(repo, "src/shared.ts"), "utf8")).toContain("42 + 99");

    // All temporary worktrees removed (only the main checkout remains).
    const worktrees = listWorktrees(repo);
    expect(worktrees).toHaveLength(1);
    expect(worktrees[0]).toBe(repo);
  });

  it("rejects a broken worktree at the verifier gate, skips dependents, and leaves the integration branch clean", async () => {
    const repo = initGitRepo();
    const baseSha = runGit(repo, ["rev-parse", "HEAD"]).stdout;
    const baseTree = runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout;

    const executor: DagNodeExecutor = {
      async execute(ctx) {
        if (ctx.node.id === "broken") {
          writeInWorktree(
            ctx.worktreePath,
            "src/a.ts",
            "export const a = 'broken';\n",
          );
          return { notes: "intentionally broken" };
        }
        if (ctx.node.id === "downstream") {
          throw new Error("downstream must never run");
        }
        return {};
      },
    };

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes: [
        {
          id: "broken",
          title: "Broken edit",
          prompt: "break a.ts",
          dependsOn: [],
          engine: "path-c",
          ownedPaths: ["src/"],
          verifyCommand:
            "node -e \"const fs=require('fs'); const t=fs.readFileSync('src/a.ts','utf8'); if(t.includes('broken')) process.exit(2); process.exit(0)\"",
        },
        {
          id: "downstream",
          title: "Must skip",
          prompt: "should not run",
          dependsOn: ["broken"],
          engine: "codex",
          ownedPaths: ["src/"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      executor,
      maxConcurrency: 3,
      integrationBranch: "projectos/dag-integration/test-verifier",
    });

    expect(result.success).toBe(false);
    const byId = Object.fromEntries(result.nodes.map((n) => [n.id, n]));
    expect(byId.broken?.status).toBe("verifier_rejected");
    expect(byId.broken?.verifierPassed).toBe(false);
    expect(byId.broken?.mergeCommitSha).toBeNull();
    expect(byId.downstream?.status).toBe("skipped");

    // Integration tip unchanged (still at base commit content).
    expect(runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout).toBe(baseTree);
    expect(readFileSync(join(repo, "src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
    // HEAD may be on the integration branch tip which equals base content.
    expect(runGit(repo, ["rev-parse", "HEAD"]).stdout).toBe(baseSha);
    expect(listWorktrees(repo)).toHaveLength(1);
  });

  it("catches file-ownership violations without corrupting the repo", async () => {
    const repo = initGitRepo();
    const baseTree = runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout;

    const executor: DagNodeExecutor = {
      async execute(ctx) {
        // Violates ownedPaths: ["src/a.ts"] by also touching src/b.ts.
        writeInWorktree(
          ctx.worktreePath,
          "src/a.ts",
          "export const a = 7;\n",
        );
        writeInWorktree(
          ctx.worktreePath,
          "src/b.ts",
          "export const b = 7;\n",
        );
        return {};
      },
    };

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes: [
        {
          id: "own",
          title: "Ownership breach",
          prompt: "edit too much",
          dependsOn: [],
          engine: "acp",
          ownedPaths: ["src/a.ts"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      executor,
      integrationBranch: "projectos/dag-integration/test-ownership",
    });

    expect(result.success).toBe(false);
    expect(result.nodes[0]?.status).toBe("ownership_violation");
    expect(result.nodes[0]?.error).toMatch(/src\/b\.ts/);
    expect(runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout).toBe(baseTree);
    expect(readFileSync(join(repo, "src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
    expect(readFileSync(join(repo, "src/b.ts"), "utf8")).toBe(
      "export const b = 1;\n",
    );
    expect(listWorktrees(repo)).toHaveLength(1);
  });

  it("aborts merge conflicts cleanly without corrupting the integration branch", async () => {
    const repo = initGitRepo({
      "README.md": "# fixture\n",
      "src/shared.ts": "export const shared = 0;\n",
    });
    const baseTree = runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout;

    // Two nodes both rewrite the same file from the same base — sequential
    // merge of the second must conflict.
    let releaseFirst: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = () => resolve();
    });
    let firstFinishedMergeGate: (() => void) | undefined;
    const firstCommitted = new Promise<void>((resolve) => {
      firstFinishedMergeGate = () => resolve();
    });

    const executor: DagNodeExecutor = {
      async execute(ctx) {
        if (ctx.node.id === "writer-a") {
          writeInWorktree(
            ctx.worktreePath,
            "src/shared.ts",
            "export const shared = 'A';\n",
          );
          releaseFirst?.();
          return { notes: "writer-a" };
        }
        if (ctx.node.id === "writer-b") {
          // Ensure writer-a has at least started (same base) before we edit.
          await firstStarted;
          writeInWorktree(
            ctx.worktreePath,
            "src/shared.ts",
            "export const shared = 'B';\n",
          );
          firstFinishedMergeGate?.();
          return { notes: "writer-b" };
        }
        throw new Error(`unexpected ${ctx.node.id}`);
      },
    };

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes: [
        {
          id: "writer-a",
          title: "Write A",
          prompt: "set shared=A",
          dependsOn: [],
          engine: "claude-code",
          ownedPaths: ["src/"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "writer-b",
          title: "Write B",
          prompt: "set shared=B",
          dependsOn: [],
          engine: "codex",
          ownedPaths: ["src/"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      executor,
      // Force both to start as one ready wave from the same base.
      maxConcurrency: 2,
      integrationBranch: "projectos/dag-integration/test-conflict",
    });

    expect(result.success).toBe(false);
    const statuses = result.nodes.map((n) => n.status).sort();
    // One merges; the other hits conflict (order nondeterministic).
    expect(statuses).toContain("merged");
    expect(statuses).toContain("conflict");

    const conflicted = result.nodes.find((n) => n.status === "conflict");
    expect(conflicted?.conflictReason).toBeTruthy();
    expect(conflicted?.mergeCommitSha).toBeNull();

    // Integration branch is not mid-merge / corrupted.
    const mergeHead = join(repo, ".git", "MERGE_HEAD");
    expect(existsSync(mergeHead)).toBe(false);
    const cherryPickHead = join(repo, ".git", "CHERRY_PICK_HEAD");
    expect(existsSync(cherryPickHead)).toBe(false);

    // Exactly one writer's content landed; tree advanced from base.
    const finalContent = readFileSync(join(repo, "src/shared.ts"), "utf8");
    expect(
      finalContent === "export const shared = 'A';\n" ||
        finalContent === "export const shared = 'B';\n",
    ).toBe(true);
    expect(runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout).not.toBe(
      baseTree,
    );
    expect(listWorktrees(repo)).toHaveLength(1);

    // Satisfy unused-await lint on the coordination promise.
    await firstCommitted;
  });

  it("fails closed on empty diffs for non-discovery nodes", async () => {
    const repo = initGitRepo();
    const baseSha = runGit(repo, ["rev-parse", "HEAD"]).stdout;

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes: [
        {
          id: "noop",
          title: "No edits",
          prompt: "do nothing",
          dependsOn: [],
          engine: "grok-build",
        },
      ],
      executor: {
        async execute() {
          return { notes: "no file edits" };
        },
      },
      integrationBranch: "projectos/dag-integration/test-empty",
    });

    expect(result.success).toBe(false);
    expect(result.nodes[0]?.status).toBe("empty_diff");
    expect(runGit(repo, ["rev-parse", "HEAD"]).stdout).toBe(baseSha);
    expect(listWorktrees(repo)).toHaveLength(1);
  });

  it("V22: resolves overlapping-file merge conflicts via conflict self-repair + post-merge DiffVerifier", async () => {
    const repo = initGitRepo({
      "README.md": "# fixture\n",
      "src/shared.ts": "export const shared = 0;\n",
    });

    let releaseFirst: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = () => resolve();
    });

    const executor: DagNodeExecutor = {
      async execute(ctx) {
        if (ctx.node.id === "writer-a") {
          writeInWorktree(
            ctx.worktreePath,
            "src/shared.ts",
            "export const shared = 'A';\n",
          );
          releaseFirst?.();
          return { notes: "writer-a" };
        }
        if (ctx.node.id === "writer-b") {
          await firstStarted;
          writeInWorktree(
            ctx.worktreePath,
            "src/shared.ts",
            "export const shared = 'B';\n",
          );
          return { notes: "writer-b" };
        }
        throw new Error(`unexpected ${ctx.node.id}`);
      },
    };

    const repairCalls: string[][] = [];
    const postMergeCalls: string[] = [];

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes: [
        {
          id: "writer-a",
          title: "Write A",
          prompt: "set shared=A for feature A",
          dependsOn: [],
          engine: "claude-code",
          ownedPaths: ["src/"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "writer-b",
          title: "Write B",
          prompt: "set shared=B for feature B",
          dependsOn: [],
          engine: "codex",
          ownedPaths: ["src/"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      executor,
      maxConcurrency: 2,
      integrationBranch: "projectos/dag-integration/test-conflict-repair",
      conflictResolver: async (input) => {
        repairCalls.push([...input.conflictedFiles]);
        expect(input.conflictedFiles).toContain("src/shared.ts");
        expect(input.incomingGoal).toMatch(/shared=/);
        // Prefer incoming goal marker (deterministic).
        writeFileSync(
          join(input.repoRoot, "src/shared.ts"),
          "export const shared = 'REPAIRED';\n",
          "utf8",
        );
        return { ok: true, notes: "merged via self-repair", resolvedFiles: ["src/shared.ts"] };
      },
      postMergeDiffVerify: async (input) => {
        postMergeCalls.push(input.node.id);
        const body = readFileSync(join(input.repoRoot, "src/shared.ts"), "utf8");
        if (!body.includes("REPAIRED") && !body.includes("'A'") && !body.includes("'B'")) {
          return { ok: false, error: "unexpected shared.ts content" };
        }
        return { ok: true };
      },
    });

    expect(result.success).toBe(true);
    expect(repairCalls.length).toBe(1);
    expect(postMergeCalls.length).toBe(2);

    const byId = Object.fromEntries(result.nodes.map((n) => [n.id, n]));
    expect(byId["writer-a"]?.status).toBe("merged");
    expect(byId["writer-b"]?.status).toBe("merged");
    const repaired = result.nodes.find((n) => n.conflictRepaired === true);
    expect(repaired).toBeTruthy();
    expect(repaired?.postMergeVerifierPassed).toBe(true);

    expect(readFileSync(join(repo, "src/shared.ts"), "utf8")).toBe(
      "export const shared = 'REPAIRED';\n",
    );
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
    // Guaranteed worktree cleanup — only main repo remains.
    expect(listWorktrees(repo)).toEqual([repo]);
  });

  it("V22: aborts cleanly when conflict self-repair declines, with zero leaked worktrees", async () => {
    const repo = initGitRepo({
      "README.md": "# fixture\n",
      "src/shared.ts": "export const shared = 0;\n",
    });

    let releaseFirst: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = () => resolve();
    });

    const result = await new DagWorktreeOrchestrator().run({
      repoRoot: repo,
      nodes: [
        {
          id: "writer-a",
          title: "Write A",
          prompt: "A",
          dependsOn: [],
          engine: "path-c",
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "writer-b",
          title: "Write B",
          prompt: "B",
          dependsOn: [],
          engine: "path-c",
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      executor: {
        async execute(ctx) {
          if (ctx.node.id === "writer-a") {
            writeInWorktree(
              ctx.worktreePath,
              "src/shared.ts",
              "export const shared = 'A';\n",
            );
            releaseFirst?.();
            return {};
          }
          await firstStarted;
          writeInWorktree(
            ctx.worktreePath,
            "src/shared.ts",
            "export const shared = 'B';\n",
          );
          return {};
        },
      },
      maxConcurrency: 2,
      integrationBranch: "projectos/dag-integration/test-conflict-decline",
      conflictResolver: async () => ({
        ok: false,
        reason: "unresolvable semantic conflict",
      }),
    });

    expect(result.success).toBe(false);
    const statuses = result.nodes.map((n) => n.status).sort();
    expect(statuses).toContain("merged");
    expect(statuses).toContain("conflict");
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
    expect(listWorktrees(repo)).toEqual([repo]);
  });
});
