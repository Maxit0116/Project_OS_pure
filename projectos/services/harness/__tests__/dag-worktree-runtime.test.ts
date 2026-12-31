/**
 * V27 Track B — Real-git E2E stress suite for DagWorktreeRuntime.
 *
 * Creates real temporary git repositories (no mocks of git itself) and verifies:
 * 1. Diamond DAG parallel worktrees + event ordering + zero leftovers
 * 2. Overlapping-file conflict repair → D sees merged result
 * 3. Unrecoverable post-merge verification → dag_rolled_back, base untouched
 * 4. Mid-run AbortSignal → clean halt, zero leftover worktrees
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
  DagWorktreeRuntime,
  type DagRuntimeEvent,
  type DagRuntimeWorker,
} from "../dag-worktree-runtime.js";
import type { DagNodeSpec } from "../dag-worktree-orchestrator.js";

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
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
    },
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
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-dag-rt-")));
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "dag-runtime@example.com"]);
  runGit(root, ["config", "user.name", "Dag Runtime Test"]);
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

function listBranches(repoRoot: string): string[] {
  const listed = runGit(repoRoot, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads",
  ]);
  return listed.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

function writeInWorktree(
  worktreePath: string,
  rel: string,
  body: string,
): void {
  const abs = join(worktreePath, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, body, "utf8");
}

function eventTypes(events: readonly DagRuntimeEvent[]): string[] {
  return events.map((e) => e.type);
}

function firstIndex(events: readonly DagRuntimeEvent[], type: string): number {
  return events.findIndex((e) => e.type === type);
}

describe("DagWorktreeRuntime — real-git E2E stress", () => {
  it("1) diamond A→[B,C]→D: parallel worktrees, clean merge, event order, 0 leftovers", async () => {
    const repo = initGitRepo();
    const baseSha = runGit(repo, ["rev-parse", "HEAD"]).stdout;
    const events: DagRuntimeEvent[] = [];
    const parallelStarted: number[] = [];
    const activeWorktreesDuringParallel = new Set<string>();

    const worker: DagRuntimeWorker = async (node, worktreePath, signal) => {
      expect(signal).toBeDefined();
      if (node.id === "A") {
        writeInWorktree(
          worktreePath,
          "src/bootstrap.ts",
          "export const boot = true;\n",
        );
        return { notes: "A bootstrapped" };
      }
      if (node.id === "B" || node.id === "C") {
        parallelStarted.push(Date.now());
        activeWorktreesDuringParallel.add(worktreePath);
        // Overlap so the ready wave is concurrent.
        await new Promise((r) => setTimeout(r, 50));
        const file = node.id === "B" ? "src/a.ts" : "src/b.ts";
        const body =
          node.id === "B"
            ? "export const a = 42;\n"
            : "export const b = 99;\n";
        writeInWorktree(worktreePath, file, body);
        return { notes: `edited ${file}` };
      }
      if (node.id === "D") {
        const a = readFileSync(join(worktreePath, "src/a.ts"), "utf8");
        const b = readFileSync(join(worktreePath, "src/b.ts"), "utf8");
        expect(a).toContain("42");
        expect(b).toContain("99");
        expect(
          existsSync(join(worktreePath, "src/bootstrap.ts")),
        ).toBe(true);
        writeInWorktree(
          worktreePath,
          "src/shared.ts",
          "export const shared = 42 + 99;\n",
        );
        return { notes: "D integrated" };
      }
      throw new Error(`unexpected node ${node.id}`);
    };

    const nodes: DagNodeSpec[] = [
      {
        id: "A",
        title: "Bootstrap",
        prompt: "create bootstrap",
        dependsOn: [],
        ownedPaths: ["src/"],
        verifyCommand: "node -e \"process.exit(0)\"",
      },
      {
        id: "B",
        title: "Edit A",
        prompt: "update src/a.ts",
        dependsOn: ["A"],
        ownedPaths: ["src/a.ts"],
        verifyCommand: "node -e \"process.exit(0)\"",
      },
      {
        id: "C",
        title: "Edit B",
        prompt: "update src/b.ts",
        dependsOn: ["A"],
        ownedPaths: ["src/b.ts"],
        verifyCommand: "node -e \"process.exit(0)\"",
      },
      {
        id: "D",
        title: "Integrate",
        prompt: "combine",
        dependsOn: ["B", "C"],
        ownedPaths: ["src/"],
        verifyCommand: "node -e \"process.exit(0)\"",
      },
    ];

    const runtime = new DagWorktreeRuntime();
    const result = await runtime.run({
      repoRoot: repo,
      nodes,
      worker,
      maxConcurrency: 2,
      baseRef: "main",
      integrationBranch: "projectos/dag-integration/rt-diamond",
      onEvent: (e) => events.push(e),
    });

    expect(result.success).toBe(true);
    expect(result.rolledBack).toBe(false);
    expect(result.error).toBeNull();
    expect(result.baseHeadSha).toBe(baseSha);
    expect(result.finalHeadSha).not.toBe(baseSha);
    expect(result.callerBranch).toBe("main");

    const byId = Object.fromEntries(result.nodes.map((n) => [n.id, n]));
    expect(byId.A?.status).toBe("merged");
    expect(byId.B?.status).toBe("merged");
    expect(byId.C?.status).toBe("merged");
    expect(byId.D?.status).toBe("merged");

    // Parallel wave: B & C overlapped and used distinct worktrees.
    expect(parallelStarted.length).toBe(2);
    expect(Math.abs(parallelStarted[0]! - parallelStarted[1]!)).toBeLessThan(
      80,
    );
    expect(activeWorktreesDuringParallel.size).toBe(2);

    // Integration branch holds every edit.
    expect(readFileSync(join(repo, "src/a.ts"), "utf8")).toContain("42");
    expect(readFileSync(join(repo, "src/b.ts"), "utf8")).toContain("99");
    expect(readFileSync(join(repo, "src/shared.ts"), "utf8")).toContain(
      "42 + 99",
    );
    expect(readFileSync(join(repo, "src/bootstrap.ts"), "utf8")).toContain(
      "boot",
    );

    // Event ordering: dag_started → A queued/started → A merged → B/C → D → dag_finished
    const types = eventTypes(events);
    expect(types[0]).toBe("dag_started");
    expect(types[types.length - 1]).toBe("dag_finished");
    expect(firstIndex(events, "dag_started")).toBeLessThan(
      firstIndex(events, "node_queued"),
    );

    const aQueued = events.findIndex(
      (e) => e.type === "node_queued" && e.nodeId === "A",
    );
    const aStarted = events.findIndex(
      (e) => e.type === "node_started" && e.nodeId === "A",
    );
    const aMerged = events.findIndex(
      (e) => e.type === "node_merged" && e.nodeId === "A",
    );
    const bQueued = events.findIndex(
      (e) => e.type === "node_queued" && e.nodeId === "B",
    );
    const cQueued = events.findIndex(
      (e) => e.type === "node_queued" && e.nodeId === "C",
    );
    const dQueued = events.findIndex(
      (e) => e.type === "node_queued" && e.nodeId === "D",
    );
    const dMerged = events.findIndex(
      (e) => e.type === "node_merged" && e.nodeId === "D",
    );

    expect(aQueued).toBeGreaterThanOrEqual(0);
    expect(aStarted).toBeGreaterThan(aQueued);
    expect(aMerged).toBeGreaterThan(aStarted);
    expect(bQueued).toBeGreaterThan(aMerged);
    expect(cQueued).toBeGreaterThan(aMerged);
    expect(dQueued).toBeGreaterThan(bQueued);
    expect(dQueued).toBeGreaterThan(cQueued);
    expect(dMerged).toBeGreaterThan(dQueued);
    expect(firstIndex(events, "dag_finished")).toBeGreaterThan(dMerged);

    // Caller's main tip untouched; integration advanced.
    expect(runGit(repo, ["rev-parse", "main"]).stdout).toBe(baseSha);
    expect(
      runGit(repo, ["rev-parse", "projectos/dag-integration/rt-diamond"])
        .stdout,
    ).toBe(result.finalHeadSha);

    // Zero leftover worktrees / temp node branches.
    expect(listWorktrees(repo)).toEqual([repo]);
    const branches = listBranches(repo);
    expect(branches.filter((b) => b.startsWith("projectos/dag/") && !b.includes("integration"))).toEqual(
      [],
    );
  });

  it("2) overlapping B/C conflict → repair → post-merge verify → D sees merged result", async () => {
    const repo = initGitRepo({
      "README.md": "# fixture\n",
      "src/shared.ts": "export const shared = 0;\n",
      "src/a.ts": "export const a = 1;\n",
    });
    const events: DagRuntimeEvent[] = [];

    let releaseB: (() => void) | undefined;
    const bStarted = new Promise<void>((resolve) => {
      releaseB = () => resolve();
    });

    const worker: DagRuntimeWorker = async (node, worktreePath) => {
      if (node.id === "A") {
        writeInWorktree(
          worktreePath,
          "src/a.ts",
          "export const a = 2;\n",
        );
        return { notes: "A" };
      }
      if (node.id === "B") {
        writeInWorktree(
          worktreePath,
          "src/shared.ts",
          "export const shared = 'B';\n",
        );
        releaseB?.();
        return { notes: "B" };
      }
      if (node.id === "C") {
        await bStarted;
        writeInWorktree(
          worktreePath,
          "src/shared.ts",
          "export const shared = 'C';\n",
        );
        return { notes: "C" };
      }
      if (node.id === "D") {
        const shared = readFileSync(
          join(worktreePath, "src/shared.ts"),
          "utf8",
        );
        expect(shared).toContain("REPAIRED");
        writeInWorktree(
          worktreePath,
          "src/final.ts",
          "export const final = true;\n",
        );
        return { notes: "D saw repaired shared" };
      }
      throw new Error(`unexpected ${node.id}`);
    };

    const result = await new DagWorktreeRuntime().run({
      repoRoot: repo,
      nodes: [
        {
          id: "A",
          title: "A",
          prompt: "touch a",
          dependsOn: [],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "B",
          title: "B",
          prompt: "set shared=B",
          dependsOn: ["A"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "C",
          title: "C",
          prompt: "set shared=C",
          dependsOn: ["A"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "D",
          title: "D",
          prompt: "consume merged",
          dependsOn: ["B", "C"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      worker,
      maxConcurrency: 2,
      baseRef: "main",
      integrationBranch: "projectos/dag-integration/rt-conflict",
      onEvent: (e) => events.push(e),
      conflictResolver: async (input) => {
        expect(input.conflictedFiles).toContain("src/shared.ts");
        writeFileSync(
          join(input.repoRoot, "src/shared.ts"),
          "export const shared = 'REPAIRED';\n",
          "utf8",
        );
        return {
          ok: true,
          notes: "merged via runtime repair",
          resolvedFiles: ["src/shared.ts"],
        };
      },
      postMergeDiffVerify: async (input) => {
        const body = readFileSync(
          join(input.repoRoot, "src/shared.ts"),
          "utf8",
        );
        if (
          input.conflictRepaired &&
          !body.includes("REPAIRED")
        ) {
          return { ok: false, error: "repair did not stick" };
        }
        return { ok: true };
      },
    });

    expect(result.success).toBe(true);
    expect(result.rolledBack).toBe(false);
    expect(eventTypes(events)).toContain("conflict_repair_started");
    expect(eventTypes(events)).toContain("conflict_repair_succeeded");
    expect(eventTypes(events)).toContain("verification_passed");

    const repaired = result.nodes.find((n) => n.conflictRepaired === true);
    expect(repaired).toBeTruthy();
    expect(repaired?.postMergeVerifierPassed).toBe(true);

    expect(readFileSync(join(repo, "src/shared.ts"), "utf8")).toBe(
      "export const shared = 'REPAIRED';\n",
    );
    expect(readFileSync(join(repo, "src/final.ts"), "utf8")).toContain(
      "final",
    );
    expect(listWorktrees(repo)).toEqual([repo]);
    expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
  });

  it("3) unrecoverable post-merge verify → dag_rolled_back, base untouched, 0 leftovers", async () => {
    const repo = initGitRepo();
    const baseSha = runGit(repo, ["rev-parse", "HEAD"]).stdout;
    const baseTree = runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout;
    const events: DagRuntimeEvent[] = [];

    const worker: DagRuntimeWorker = async (node, worktreePath) => {
      writeInWorktree(
        worktreePath,
        "src/a.ts",
        `export const a = '${node.id}';\n`,
      );
      return { notes: node.id };
    };

    const result = await new DagWorktreeRuntime().run({
      repoRoot: repo,
      nodes: [
        {
          id: "A",
          title: "A",
          prompt: "edit a",
          dependsOn: [],
          ownedPaths: ["src/a.ts"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "B",
          title: "B",
          prompt: "edit a again",
          dependsOn: ["A"],
          ownedPaths: ["src/a.ts"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      worker,
      baseRef: "main",
      integrationBranch: "projectos/dag-integration/rt-rollback",
      onEvent: (e) => events.push(e),
      postMergeDiffVerify: async (input) => {
        // Fail permanently after A merges — triggers DAG-wide rollback.
        if (input.node.id === "A") {
          return {
            ok: false,
            error: "unrecoverable DiffVerifier failure",
          };
        }
        return { ok: true };
      },
    });

    expect(result.success).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.error).toMatch(/DiffVerifier|verifier/i);
    expect(eventTypes(events)).toContain("verification_failed");
    expect(eventTypes(events)).toContain("dag_rolled_back");
    expect(eventTypes(events)[eventTypes(events).length - 1]).toBe(
      "dag_finished",
    );

    // Base branch completely untouched.
    expect(runGit(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout).toBe(
      "main",
    );
    expect(runGit(repo, ["rev-parse", "HEAD"]).stdout).toBe(baseSha);
    expect(runGit(repo, ["rev-parse", "HEAD^{tree}"]).stdout).toBe(baseTree);
    expect(readFileSync(join(repo, "src/a.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );

    // Integration + temp branches gone; only main (+ maybe no extras).
    expect(listWorktrees(repo)).toEqual([repo]);
    const branches = listBranches(repo);
    expect(branches).toContain("main");
    expect(branches).not.toContain("projectos/dag-integration/rt-rollback");
    expect(
      branches.filter((b) => b.startsWith("projectos/dag/")),
    ).toEqual([]);
  });

  it("4) mid-run AbortSignal → halts cleanly with 0 leftover worktrees", async () => {
    const repo = initGitRepo();
    const baseSha = runGit(repo, ["rev-parse", "HEAD"]).stdout;
    const events: DagRuntimeEvent[] = [];
    const ac = new AbortController();

    let releaseA: (() => void) | undefined;
    const aStarted = new Promise<void>((resolve) => {
      releaseA = () => resolve();
    });

    const worker: DagRuntimeWorker = async (node, worktreePath, signal) => {
      if (node.id === "A") {
        writeInWorktree(
          worktreePath,
          "src/a.ts",
          "export const a = 7;\n",
        );
        releaseA?.();
        // Abort while A is still in-flight so pending B never starts cleanly.
        ac.abort();
        // Simulate a cancellable wait.
        await new Promise<void>((resolve, reject) => {
          if (signal?.aborted) {
            reject(new Error("Aborted"));
            return;
          }
          const onAbort = (): void => {
            signal?.removeEventListener("abort", onAbort);
            reject(new Error("Aborted"));
          };
          signal?.addEventListener("abort", onAbort, { once: true });
          setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          }, 200);
        });
        return { notes: "A" };
      }
      if (node.id === "B") {
        writeInWorktree(
          worktreePath,
          "src/b.ts",
          "export const b = 7;\n",
        );
        return { notes: "B should be skipped or aborted" };
      }
      throw new Error(`unexpected ${node.id}`);
    };

    const resultPromise = new DagWorktreeRuntime().run({
      repoRoot: repo,
      nodes: [
        {
          id: "A",
          title: "A",
          prompt: "A",
          dependsOn: [],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
        {
          id: "B",
          title: "B",
          prompt: "B",
          dependsOn: ["A"],
          verifyCommand: "node -e \"process.exit(0)\"",
        },
      ],
      worker,
      signal: ac.signal,
      baseRef: "main",
      integrationBranch: "projectos/dag-integration/rt-abort",
      onEvent: (e) => events.push(e),
    });

    await aStarted;
    const result = await resultPromise;

    expect(result.success).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(eventTypes(events)).toContain("dag_rolled_back");
    expect(eventTypes(events)).toContain("dag_finished");

    expect(listWorktrees(repo)).toEqual([repo]);
    expect(runGit(repo, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout).toBe(
      "main",
    );
    expect(runGit(repo, ["rev-parse", "HEAD"]).stdout).toBe(baseSha);
    expect(listBranches(repo)).not.toContain(
      "projectos/dag-integration/rt-abort",
    );
    expect(
      listBranches(repo).filter((b) => b.startsWith("projectos/dag/")),
    ).toEqual([]);
  });
});
