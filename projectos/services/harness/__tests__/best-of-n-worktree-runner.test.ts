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
import { afterEach, describe, expect, it, vi } from "vitest";

import type { VerificationReport } from "../../agent-tool-loop/verifier/index.js";
import {
  BestOfNWorktreeRunner,
  buildPriorFailureBrief,
  countDiffLinePenalty,
  formatPriorFailureBriefForPrompt,
  isGitRepository,
  scoreBestOfNCandidate,
  type PriorFailureBrief,
} from "../best-of-n-worktree-runner.js";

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

function initGitRepo(contents: Record<string, string> = { "README.md": "hello\n" }): string {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-bon-git-")));
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "test@example.com"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "Test"], {
    cwd: root,
    encoding: "utf8",
  });
  for (const [rel, body] of Object.entries(contents)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
    spawnSync("git", ["add", rel], { cwd: root, encoding: "utf8" });
  }
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

function initPlainWorkspace(
  contents: Record<string, string> = { "README.md": "hello\n" },
): string {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-bon-plain-")));
  for (const [rel, body] of Object.entries(contents)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, "utf8");
  }
  return root;
}

function report(partial: Partial<VerificationReport> & { passed: boolean }): VerificationReport {
  return {
    passed: partial.passed,
    typecheckErrors: partial.typecheckErrors ?? [],
    testFailures: partial.testFailures ?? [],
    diffSummary: partial.diffSummary ?? {
      changedFiles: [],
      unifiedDiff: "",
      truncated: false,
      source: "git",
    },
    durationMs: partial.durationMs ?? 10,
    ...(partial.typecheckSkipped ? { typecheckSkipped: true } : {}),
    ...(partial.testsSkipped ? { testsSkipped: true } : {}),
    ...(partial.notes ? { notes: partial.notes } : {}),
  };
}

describe("scoreBestOfNCandidate / priorFailureBrief", () => {
  it("scores verified pass highest, then tscClean, then tests, then minimal diff", () => {
    const pass = scoreBestOfNCandidate(
      report({
        passed: true,
        diffSummary: {
          changedFiles: ["a.ts"],
          unifiedDiff: "--- a\n+++ b\n@@\n-line\n+line2\n",
          truncated: false,
          source: "git",
        },
      }),
    );
    const failManyTests = scoreBestOfNCandidate(
      report({
        passed: false,
        testFailures: [{ message: "boom" }, { message: "boom2" }],
      }),
    );
    const failTscAndTests = scoreBestOfNCandidate(
      report({
        passed: false,
        typecheckErrors: [
          {
            path: "a.ts",
            line: 1,
            column: 1,
            message: "err",
            severity: "error",
          },
        ],
        testFailures: [{ message: "boom" }, { message: "boom2" }],
      }),
    );
    expect(pass).toBeGreaterThan(failManyTests);
    // tscClean (+200) beats dirty tsc when test failure counts match.
    expect(failManyTests).toBeGreaterThan(failTscAndTests);
    expect(countDiffLinePenalty("--- a\n+++ b\n@@\n-x\n+y\n")).toBe(2);
  });

  it("builds a concise priorFailureBrief without trajectories", () => {
    const brief = buildPriorFailureBrief(
      1,
      report({
        passed: false,
        typecheckErrors: [
          {
            path: "src/x.ts",
            line: 4,
            column: 2,
            code: "TS2322",
            message: "Type mismatch",
            severity: "error",
          },
        ],
        testFailures: [{ name: "adds", message: "expected 2" }],
        diffSummary: {
          changedFiles: ["src/x.ts"],
          unifiedDiff: "",
          truncated: false,
          source: "git",
        },
      }),
    );
    expect(brief.failedChecks).toEqual(["tsc", "tests"]);
    expect(brief.modifiedFiles).toEqual(["src/x.ts"]);
    expect(brief.avoidRepeating.length).toBeGreaterThan(0);
    const prompt = formatPriorFailureBriefForPrompt(brief);
    expect(prompt).toContain("Typecheck errors");
    expect(prompt).not.toContain("tool_call");
    expect(prompt).not.toContain("toolCalls");
    expect(prompt).not.toContain("\"role\"");
  });
});

describe("BestOfNWorktreeRunner — git worktree integration", () => {
  it("fast path: Attempt 1 passes -> Attempt 2 NEVER called, diff promoted, worktree cleaned", async () => {
    const root = initGitRepo({ "src/app.ts": "export const n = 1;\n" });
    const calls: number[] = [];
    const workspaces: string[] = [];

    const runner = new BestOfNWorktreeRunner();
    const result = await runner.run({
      targetWorkspace: root,
      maxAttempts: 2,
      mode: "conditional",
      runAttempt: async ({ attempt, workspaceDir }) => {
        calls.push(attempt);
        workspaces.push(workspaceDir);
        writeFileSync(
          join(workspaceDir, "src/app.ts"),
          "export const n = 2;\n",
          "utf8",
        );
      },
      verify: async () =>
        report({
          passed: true,
          diffSummary: {
            changedFiles: ["src/app.ts"],
            unifiedDiff: "--- a\n+++ b\n@@\n-export const n = 1;\n+export const n = 2;\n",
            truncated: false,
            source: "git",
          },
        }),
    });

    expect(calls).toEqual([1]);
    expect(result.attemptsRun).toBe(1);
    expect(result.escalated).toBe(false);
    expect(result.promoted).toBe(true);
    expect(result.winnerIndex).toBe(0);
    expect(result.candidates[0]?.passed).toBe(true);
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toBe(
      "export const n = 2;\n",
    );
    // Isolated worktree paths must be gone after finally cleanup.
    for (const ws of workspaces) {
      expect(existsSync(ws)).toBe(false);
    }
  });

  it("escalation path: Attempt 1 fails -> Attempt 2 receives priorFailureBrief and is promoted", async () => {
    const root = initGitRepo({
      "src/app.ts": "export const n = 0;\n",
      "test.ts": "export {};\n",
    });
    const briefs: Array<PriorFailureBrief | undefined> = [];
    const workspaces: string[] = [];

    const runner = new BestOfNWorktreeRunner();
    const result = await runner.run({
      targetWorkspace: root,
      maxAttempts: 2,
      mode: "conditional",
      runAttempt: async ({ attempt, workspaceDir, priorFailureBrief }) => {
        briefs.push(priorFailureBrief);
        workspaces.push(workspaceDir);
        if (attempt === 1) {
          writeFileSync(
            join(workspaceDir, "src/app.ts"),
            "export const n = 'bad';\n",
            "utf8",
          );
          return;
        }
        expect(priorFailureBrief).toBeDefined();
        expect(priorFailureBrief!.failedChecks).toContain("tests");
        expect(priorFailureBrief!.modifiedFiles).toContain("src/app.ts");
        writeFileSync(
          join(workspaceDir, "src/app.ts"),
          "export const n = 42;\n",
          "utf8",
        );
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "src/app.ts"), "utf8");
        if (body.includes("42")) {
          return report({
            passed: true,
            diffSummary: {
              changedFiles: ["src/app.ts"],
              unifiedDiff: "+export const n = 42;\n",
              truncated: false,
              source: "git",
            },
          });
        }
        return report({
          passed: false,
          testFailures: [{ name: "n", message: "expected number" }],
          diffSummary: {
            changedFiles: ["src/app.ts"],
            unifiedDiff: "+export const n = 'bad';\n",
            truncated: false,
            source: "git",
          },
        });
      },
    });

    expect(briefs[0]).toBeUndefined();
    expect(briefs[1]).toBeDefined();
    expect(result.attemptsRun).toBe(2);
    expect(result.escalated).toBe(true);
    expect(result.promoted).toBe(true);
    expect(result.candidates[result.winnerIndex]?.attempt).toBe(2);
    expect(result.candidates[result.winnerIndex]?.passed).toBe(true);
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toBe(
      "export const n = 42;\n",
    );
    for (const ws of workspaces) {
      expect(existsSync(ws)).toBe(false);
    }
  });

  it("partial scoring path: both fail -> highest-scoring candidate selected deterministically", async () => {
    const root = initGitRepo({ "a.ts": "export {};\n" });

    const runner = new BestOfNWorktreeRunner();
    const result = await runner.run({
      targetWorkspace: root,
      maxAttempts: 2,
      mode: "conditional",
      runAttempt: async ({ attempt, workspaceDir }) => {
        writeFileSync(
          join(workspaceDir, "a.ts"),
          `export const attempt = ${attempt};\n`,
          "utf8",
        );
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "a.ts"), "utf8");
        if (body.includes("attempt = 1")) {
          // Worse: tsc dirty + 2 test failures + fat diff
          return report({
            passed: false,
            typecheckErrors: [
              {
                path: "a.ts",
                line: 1,
                column: 1,
                message: "err",
                severity: "error",
              },
            ],
            testFailures: [{ message: "t1" }, { message: "t2" }],
            diffSummary: {
              changedFiles: ["a.ts"],
              unifiedDiff: "+a\n+b\n+c\n+d\n+e\n+f\n+g\n+h\n",
              truncated: false,
              source: "git",
            },
          });
        }
        // Better: tsc clean, only 1 test failure, smaller diff
        return report({
          passed: false,
          testFailures: [{ message: "t1" }],
          diffSummary: {
            changedFiles: ["a.ts"],
            unifiedDiff: "+x\n",
            truncated: false,
            source: "git",
          },
        });
      },
    });

    expect(result.attemptsRun).toBe(2);
    expect(result.escalated).toBe(true);
    expect(result.candidates[0]!.score).toBeLessThan(result.candidates[1]!.score);
    expect(result.winnerIndex).toBe(1);
    expect(result.candidates[result.winnerIndex]?.attempt).toBe(2);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toContain("attempt = 2");
  });

  it("parallel mode: runs N candidates concurrently and promotes the verified winner", async () => {
    const root = initGitRepo({ "v.ts": "export const v = 0;\n" });
    const started: number[] = [];
    let concurrent = 0;
    let maxConcurrent = 0;

    const runner = new BestOfNWorktreeRunner();
    const result = await runner.run({
      targetWorkspace: root,
      maxAttempts: 3,
      mode: "parallel",
      runAttempt: async ({ attempt, workspaceDir }) => {
        started.push(attempt);
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((r) => setTimeout(r, 40));
        concurrent -= 1;
        writeFileSync(
          join(workspaceDir, "v.ts"),
          `export const v = ${attempt};\n`,
          "utf8",
        );
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "v.ts"), "utf8");
        const pass = body.includes("v = 2");
        return report({
          passed: pass,
          ...(pass
            ? {}
            : { testFailures: [{ message: `not winner: ${body.trim()}` }] }),
          diffSummary: {
            changedFiles: ["v.ts"],
            unifiedDiff: body,
            truncated: false,
            source: "git",
          },
        });
      },
    });

    expect(started.sort()).toEqual([1, 2, 3]);
    expect(maxConcurrent).toBeGreaterThan(1);
    expect(result.attemptsRun).toBe(3);
    expect(result.escalated).toBe(true);
    expect(result.candidates[result.winnerIndex]?.attempt).toBe(2);
    expect(result.candidates[result.winnerIndex]?.passed).toBe(true);
    expect(readFileSync(join(root, "v.ts"), "utf8")).toBe(
      "export const v = 2;\n",
    );
  });
});

describe("BestOfNWorktreeRunner — non-git temp workspace fallback", () => {
  it("works identically for non-git targets via isolated temp copies", async () => {
    const root = initPlainWorkspace({ "note.txt": "base\n" });
    expect(isGitRepository(root)).toBe(false);

    const briefs: Array<PriorFailureBrief | undefined> = [];
    const workspaces: string[] = [];

    const runner = new BestOfNWorktreeRunner();
    const result = await runner.run({
      targetWorkspace: root,
      maxAttempts: 2,
      mode: "conditional",
      runAttempt: async ({ attempt, workspaceDir, priorFailureBrief }) => {
        briefs.push(priorFailureBrief);
        workspaces.push(workspaceDir);
        expect(existsSync(join(workspaceDir, "note.txt"))).toBe(true);
        if (attempt === 1) {
          writeFileSync(join(workspaceDir, "note.txt"), "wrong\n", "utf8");
          return;
        }
        expect(priorFailureBrief?.failedChecks.length).toBeGreaterThan(0);
        writeFileSync(join(workspaceDir, "note.txt"), "fixed\n", "utf8");
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "note.txt"), "utf8");
        if (body === "fixed\n") {
          return report({
            passed: true,
            diffSummary: {
              changedFiles: ["note.txt"],
              unifiedDiff: "+fixed\n",
              truncated: false,
              source: "workspace_fallback",
            },
          });
        }
        return report({
          passed: false,
          testFailures: [{ message: "still wrong" }],
          diffSummary: {
            changedFiles: ["note.txt"],
            unifiedDiff: "+wrong\n",
            truncated: false,
            source: "workspace_fallback",
          },
        });
      },
    });

    expect(result.escalated).toBe(true);
    expect(result.promoted).toBe(true);
    expect(readFileSync(join(root, "note.txt"), "utf8")).toBe("fixed\n");
    for (const ws of workspaces) {
      expect(existsSync(ws)).toBe(false);
    }
  });

  it("cleans up workspaces even when runAttempt throws", async () => {
    const root = initGitRepo();
    const workspaces: string[] = [];
    const runner = new BestOfNWorktreeRunner();
    await expect(
      runner.run({
        targetWorkspace: root,
        maxAttempts: 1,
        runAttempt: async ({ workspaceDir }) => {
          workspaces.push(workspaceDir);
          throw new Error("boom");
        },
        verify: async () => report({ passed: true }),
      }),
    ).rejects.toThrow("boom");
    for (const ws of workspaces) {
      expect(existsSync(ws)).toBe(false);
    }
  });
});

describe("BestOfNWorktreeRunner — maxAttempts=1 stays single-shot", () => {
  it("never escalates when maxAttempts is 1 even if verification fails", async () => {
    const root = initGitRepo({ "x.ts": "export {};\n" });
    const runAttempt = vi.fn(async ({ workspaceDir }: { workspaceDir: string }) => {
      writeFileSync(join(workspaceDir, "x.ts"), "export const x = 1;\n", "utf8");
    });

    const runner = new BestOfNWorktreeRunner();
    const result = await runner.run({
      targetWorkspace: root,
      maxAttempts: 1,
      runAttempt,
      verify: async () =>
        report({
          passed: false,
          testFailures: [{ message: "nope" }],
          diffSummary: {
            changedFiles: ["x.ts"],
            unifiedDiff: "+x\n",
            truncated: false,
            source: "git",
          },
        }),
    });

    expect(runAttempt).toHaveBeenCalledTimes(1);
    expect(result.escalated).toBe(false);
    expect(result.attemptsRun).toBe(1);
  });
});

describe("BestOfNWorktreeRunner — V11-2 timeout salvage promotion", () => {
  it("promotes an already-verified worktree when attempt times out after edits", async () => {
    const root = initGitRepo({
      "src/circuit.ts": "export const ready = false;\n",
    });
    const controller = new AbortController();
    let hungResolve: (() => void) | undefined;
    const hung = new Promise<void>((resolve) => {
      hungResolve = resolve;
    });

    const runner = new BestOfNWorktreeRunner();
    const resultPromise = runner.run({
      targetWorkspace: root,
      maxAttempts: 1,
      signal: controller.signal,
      runAttempt: async ({ workspaceDir, signal }) => {
        // Agent already fixed the bug (official tests would pass).
        writeFileSync(
          join(workspaceDir, "src/circuit.ts"),
          "export const ready = true;\n",
          "utf8",
        );
        // Then an ad-hoc `node --test` hangs until outer wall-clock abort.
        await new Promise<void>((resolve) => {
          const onAbort = (): void => resolve();
          if (signal?.aborted) {
            resolve();
            return;
          }
          signal?.addEventListener("abort", onAbort, { once: true });
          void hung.then(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          });
        });
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(
          join(workspaceRoot, "src/circuit.ts"),
          "utf8",
        );
        const pass = body.includes("ready = true");
        return report({
          passed: pass,
          ...(pass
            ? {}
            : { testFailures: [{ message: "circuit not ready" }] }),
          diffSummary: {
            changedFiles: ["src/circuit.ts"],
            unifiedDiff: body,
            truncated: false,
            source: "git",
          },
        });
      },
    });

    // Let the attempt write files, then fire wall-clock abort mid-flight.
    await new Promise((r) => setTimeout(r, 30));
    controller.abort("Exceeded task timeout (90000 ms)");

    const result = await resultPromise;
    hungResolve?.();

    expect(result.attemptsRun).toBe(1);
    expect(result.candidates[0]?.passed).toBe(true);
    expect(result.promoted).toBe(true);
    expect(result.winnerIndex).toBe(0);
    expect(readFileSync(join(root, "src/circuit.ts"), "utf8")).toBe(
      "export const ready = true;\n",
    );
  });

  it("does not promote on timeout when the worktree has no edits", async () => {
    const root = initGitRepo({ "a.ts": "export {};\n" });
    const controller = new AbortController();

    const runner = new BestOfNWorktreeRunner();
    const resultPromise = runner.run({
      targetWorkspace: root,
      maxAttempts: 1,
      signal: controller.signal,
      runAttempt: async ({ signal }) => {
        await new Promise<void>((resolve) => {
          if (signal?.aborted) {
            resolve();
            return;
          }
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
      },
      verify: async () =>
        report({
          passed: true,
          diffSummary: {
            changedFiles: [],
            unifiedDiff: "",
            truncated: false,
            source: "git",
          },
        }),
    });

    await new Promise((r) => setTimeout(r, 20));
    controller.abort("timeout");
    const result = await resultPromise;

    expect(result.candidates[0]?.passed).toBe(false);
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("export {};\n");
  });
});
