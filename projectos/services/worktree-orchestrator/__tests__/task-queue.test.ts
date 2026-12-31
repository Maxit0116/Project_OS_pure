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
  WorktreeTaskQueue,
  predictConflicts,
} from "../task-queue.js";
import { runGit, WorktreeOrchestratorError } from "../git-utils.js";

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

function initGitRepo(
  contents: Record<string, string> = {
    "src/a/one.ts": "export const a = 1;\n",
    "src/b/two.ts": "export const b = 2;\n",
    "src/c/three.ts": "export const c = 3;\n",
  },
): string {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-q-")));
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "test@example.com"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "Test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "commit.gpgsign", "false"], {
    cwd: root,
    encoding: "utf8",
  });
  for (const [rel, body] of Object.entries(contents)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
    spawnSync("git", ["add", "--", rel], { cwd: root, encoding: "utf8" });
  }
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

describe("predictConflicts", () => {
  it("detects equal and nested ownership overlaps", () => {
    expect(predictConflicts(["src/a"], ["src/b"])).toEqual([]);
    expect(predictConflicts(["src/a"], ["src/a"])).toEqual(["src/a ↔ src/a"]);
    expect(predictConflicts(["src/a"], ["src/a/one.ts"]).length).toBe(1);
    expect(predictConflicts(["src"], ["src/b/two.ts"]).length).toBe(1);
  });
});

describe("WorktreeTaskQueue — concurrency, worktrees, persistence", () => {
  it("runs tasks under maxConcurrency with isolated real git worktrees", async () => {
    const root = initGitRepo();
    const statePath = join(root, ".projectos", "worktree-queue.json");
    const worktreeRoot = join(root, ".projectos", "worktree-queue");
    const seen = new Map<string, string>();
    const concurrent: number[] = [];
    let inflight = 0;

    const queue = new WorktreeTaskQueue({
      repoRoot: root,
      maxConcurrency: 2,
      statePath,
      worktreeRoot,
      runTask: async ({ task, workspaceDir, worktree }) => {
        inflight += 1;
        concurrent.push(inflight);
        expect(worktree.path).toBe(workspaceDir);
        expect(existsSync(workspaceDir)).toBe(true);
        // Confirm this is a real linked worktree (not the main checkout).
        expect(workspaceDir).not.toBe(root);
        const wtList = runGit(root, ["worktree", "list", "--porcelain"]);
        expect(wtList.stdout).toContain(workspaceDir);
        seen.set(task.id, workspaceDir);
        writeFileSync(
          join(workspaceDir, task.ownedPaths[0]!, "marker.txt"),
          `${task.id}\n`,
          "utf8",
        );
        await new Promise((r) => setTimeout(r, 50));
        inflight -= 1;
        return `ok:${task.id}`;
      },
    });

    queue.enqueue({
      id: "t1",
      title: "touch a",
      ownedPaths: ["src/a"],
    });
    queue.enqueue({
      id: "t2",
      title: "touch b",
      ownedPaths: ["src/b"],
    });
    queue.enqueue({
      id: "t3",
      title: "touch c",
      ownedPaths: ["src/c"],
    });

    await queue.idle();
    expect(Math.max(...concurrent)).toBeLessThanOrEqual(2);
    expect(Math.max(...concurrent)).toBeGreaterThanOrEqual(2);
    expect(queue.getTask("t1")?.status).toBe("completed");
    expect(queue.getTask("t2")?.status).toBe("completed");
    expect(queue.getTask("t3")?.status).toBe("completed");

    // Persistence file written.
    expect(existsSync(statePath)).toBe(true);
    const persisted = JSON.parse(readFileSync(statePath, "utf8")) as {
      version: string;
      tasks: Array<{ id: string; status: string }>;
    };
    expect(persisted.version).toBe("0.1.0");
    expect(persisted.tasks.every((t) => t.status === "completed")).toBe(true);

    // Worktrees cleaned after completion.
    for (const dir of seen.values()) {
      expect(existsSync(dir)).toBe(false);
    }
    expect(runGit(root, ["worktree", "list"]).stdout).not.toMatch(/task_t/);

    await queue.close();
  });

  it("blocks enqueue when predictConflicts finds ownership overlap", () => {
    const root = initGitRepo();
    const queue = new WorktreeTaskQueue({
      repoRoot: root,
      maxConcurrency: 1,
      statePath: join(root, ".projectos", "worktree-queue.json"),
      worktreeRoot: join(root, ".projectos", "worktree-queue"),
      runTask: async () => {
        await new Promise((r) => setTimeout(r, 200));
      },
    });

    queue.enqueue({
      id: "owner-a",
      title: "a",
      ownedPaths: ["src/a"],
    });

    expect(() =>
      queue.enqueue({
        id: "overlap-a",
        title: "overlap",
        ownedPaths: ["src/a/one.ts"],
      }),
    ).toThrow(WorktreeOrchestratorError);

    // Non-overlapping still accepted.
    expect(() =>
      queue.enqueue({
        id: "owner-b",
        title: "b",
        ownedPaths: ["src/b"],
      }),
    ).not.toThrow();
  });

  it("supports cancel and retry lifecycle with event callbacks", async () => {
    const root = initGitRepo();
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const queue = new WorktreeTaskQueue({
      repoRoot: root,
      maxConcurrency: 1,
      statePath: join(root, ".projectos", "worktree-queue.json"),
      worktreeRoot: join(root, ".projectos", "worktree-queue"),
      events: {
        onEnqueue: (t) => events.push(`enqueue:${t.id}`),
        onStart: (t) => events.push(`start:${t.id}`),
        onComplete: (t) => events.push(`complete:${t.id}`),
        onFail: (t) => events.push(`fail:${t.id}`),
        onCancel: (t) => events.push(`cancel:${t.id}`),
        onRetry: (t) => events.push(`retry:${t.id}`),
      },
      runTask: async ({ task, signal }) => {
        if (task.id === "slow") {
          await Promise.race([
            gate,
            new Promise<void>((_, reject) => {
              signal.addEventListener(
                "abort",
                () => reject(new Error("aborted")),
                { once: true },
              );
            }),
          ]);
        }
        if (task.id === "flaky" && task.attempts <= 1) {
          throw new Error("flaky boom");
        }
        return "done";
      },
    });

    queue.enqueue({ id: "slow", title: "slow", ownedPaths: ["src/a"] });
    // Wait until running.
    for (let i = 0; i < 50; i += 1) {
      if (queue.getTask("slow")?.status === "running") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(queue.getTask("slow")?.status).toBe("running");
    queue.cancel("slow");
    release();
    await queue.idle();
    expect(queue.getTask("slow")?.status).toBe("cancelled");
    expect(events).toContain("cancel:slow");

    queue.enqueue({
      id: "flaky",
      title: "flaky",
      ownedPaths: ["src/b"],
      maxAttempts: 1,
    });
    await queue.idle();
    expect(queue.getTask("flaky")?.status).toBe("failed");
    expect(events).toContain("fail:flaky");

    queue.retry("flaky");
    expect(events).toContain("retry:flaky");
    await queue.idle();
    expect(queue.getTask("flaky")?.status).toBe("completed");
    expect(events).toContain("complete:flaky");

    await queue.close();
  });

  it("persists state across queue instances", async () => {
    const root = initGitRepo();
    const statePath = join(root, ".projectos", "worktree-queue.json");
    const worktreeRoot = join(root, ".projectos", "worktree-queue");

    const q1 = new WorktreeTaskQueue({
      repoRoot: root,
      maxConcurrency: 1,
      statePath,
      worktreeRoot,
      runTask: async () => "ok",
    });
    q1.enqueue({ id: "persist-me", title: "p", ownedPaths: ["src/c"] });
    await q1.idle();
    await q1.close();

    const q2 = new WorktreeTaskQueue({
      repoRoot: root,
      maxConcurrency: 1,
      statePath,
      worktreeRoot,
      runTask: async () => "ok",
    });
    expect(q2.getTask("persist-me")?.status).toBe("completed");
    await q2.close();
  });
});
