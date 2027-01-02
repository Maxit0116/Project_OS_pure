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
  FailureTriggeredBestOfNRunner,
  clampCandidateCount,
  defaultCandidateStrategies,
  scoreCandidate,
  shouldEscalateBestOfN,
  type CandidateVerification,
} from "../best-of-n.js";
import { ANTI_PATTERN_BRIEF_MAX_TOKENS } from "../anti-pattern-brief.js";
import { runGit } from "../git-utils.js";
import { estimateTokens } from "../scout-subagent.js";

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
  contents: Record<string, string> = { "README.md": "hello\n" },
): string {
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-bon-")));
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "test@example.com"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "Test"], {
    cwd: root,
    encoding: "utf8",
  });
  // Avoid flaky identity prompts on older git.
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

function greenVerify(changedFiles: string[] = []): CandidateVerification {
  return {
    checks: [
      { name: "tests", passed: true },
      { name: "typecheck", passed: true },
    ],
    lintClean: true,
    typecheckClean: true,
    changedFiles,
  };
}

function redVerify(detail = "fail"): CandidateVerification {
  return {
    checks: [
      { name: "tests", passed: false, detail },
      { name: "typecheck", passed: true },
    ],
    lintClean: true,
    typecheckClean: true,
    changedFiles: [],
  };
}

describe("Best-of-N scoring / escalation policy", () => {
  it("clamps candidate count to 2–3 and supplies distinct strategies", () => {
    expect(clampCandidateCount(1)).toBe(2);
    expect(clampCandidateCount(99)).toBe(3);
    expect(clampCandidateCount(undefined)).toBe(2);
    const strategies = defaultCandidateStrategies(3);
    expect(strategies).toHaveLength(3);
    const seeds = new Set(strategies.map((s) => s.seed));
    expect(seeds.size).toBe(3);
  });

  it("never escalates on success; escalates on stall / verify / dead-end / error", () => {
    expect(shouldEscalateBestOfN("success")).toBe(false);
    expect(shouldEscalateBestOfN("stall")).toBe(true);
    expect(shouldEscalateBestOfN("verification_failed")).toBe(true);
    expect(shouldEscalateBestOfN("rollback_dead_end")).toBe(true);
    expect(shouldEscalateBestOfN("error")).toBe(true);
  });

  it("scores pass count, typecheck/lint cleanliness, and penalizes diff size", () => {
    const compact = scoreCandidate(
      {
        checks: [
          { name: "a", passed: true },
          { name: "b", passed: true },
        ],
        lintClean: true,
        typecheckClean: true,
      },
      "--- a\n+++ b\n@@\n-x\n+y\n",
    );
    const dirty = scoreCandidate(
      {
        checks: [
          { name: "a", passed: true },
          { name: "b", passed: false },
        ],
        lintClean: false,
        typecheckClean: false,
      },
      "--- a\n+++ b\n@@\n-1\n-2\n-3\n+a\n+b\n+c\n+d\n",
    );
    expect(compact.score).toBeGreaterThan(dirty.score);
    expect(compact.diffLineCount).toBe(2);
  });
});

describe("FailureTriggeredBestOfNRunner — real git worktrees", () => {
  it("easy path: primary success NEVER fans out candidates; still cleans worktrees", async () => {
    const root = initGitRepo({ "src/app.ts": "export const n = 1;\n" });
    const worktreeParent = trackTemp(
      mkdtempSync(join(tmpdir(), "pos-wo-bon-wt-")),
    );
    let candidateCalls = 0;
    const runner = new FailureTriggeredBestOfNRunner();

    const result = await runner.run({
      repoRoot: root,
      worktreeRoot: worktreeParent,
      candidateCount: 3,
      runPrimary: async ({ workspaceDir }) => {
        writeFileSync(
          join(workspaceDir, "src/app.ts"),
          "export const n = 2;\n",
          "utf8",
        );
        return {
          kind: "success",
          changedFiles: ["src/app.ts"],
          verification: greenVerify(["src/app.ts"]),
        };
      },
      runCandidate: async () => {
        candidateCalls += 1;
      },
      verify: async () => greenVerify(),
    });

    expect(result.escalated).toBe(false);
    expect(result.escalationReason).toBe("none");
    expect(result.candidates).toHaveLength(0);
    expect(candidateCalls).toBe(0);
    expect(result.promoted).toBe(true);
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toContain("n = 2");

    // Temporary worktrees & branches must be gone.
    const listed = runGit(root, ["worktree", "list", "--porcelain"]);
    expect(listed.ok).toBe(true);
    expect(listed.stdout).not.toMatch(/primary_/);
    expect(listed.stdout).not.toMatch(/cand_/);
    const branches = runGit(root, ["branch"]);
    expect(branches.stdout).not.toMatch(/projectos\/wo-bon/);
  });

  it("failure path: verification_failed triggers N=2 candidates, promotes winner, cleans up", async () => {
    const root = initGitRepo({ "src/app.ts": "export const n = 1;\n" });
    const worktreeParent = trackTemp(
      mkdtempSync(join(tmpdir(), "pos-wo-bon-esc-")),
    );
    const candidateDirs: string[] = [];
    const runner = new FailureTriggeredBestOfNRunner();

    const result = await runner.run({
      repoRoot: root,
      worktreeRoot: worktreeParent,
      candidateCount: 2,
      runPrimary: async () => ({
        kind: "verification_failed",
        message: "tests red",
        verification: redVerify("expected 2"),
      }),
      runCandidate: async ({
        index,
        workspaceDir,
        strategy,
        failureBrief,
        antiPatternBrief,
      }) => {
        candidateDirs.push(workspaceDir);
        expect(existsSync(join(workspaceDir, ".git")) || existsSync(workspaceDir)).toBe(
          true,
        );
        expect(failureBrief).toContain("verification_failed");
        expect(estimateTokens(failureBrief)).toBeLessThanOrEqual(
          ANTI_PATTERN_BRIEF_MAX_TOKENS,
        );
        expect(antiPatternBrief.text).toBe(failureBrief);
        expect(strategy.seed).toBeTypeOf("number");
        // Candidate 0 writes a worse large diff; candidate 1 writes the minimal fix.
        if (index === 0) {
          writeFileSync(
            join(workspaceDir, "src/app.ts"),
            "export const n = 99;\nexport const noise = 1;\n",
            "utf8",
          );
        } else {
          writeFileSync(
            join(workspaceDir, "src/app.ts"),
            "export const n = 2;\n",
            "utf8",
          );
        }
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "src/app.ts"), "utf8");
        const passed = body.includes("n = 2") && !body.includes("noise");
        return {
          checks: [
            { name: "tests", passed },
            { name: "typecheck", passed: true },
          ],
          lintClean: true,
          typecheckClean: true,
          changedFiles: ["src/app.ts"],
          unifiedDiff: body.includes("noise")
            ? "--- a\n+++ b\n@@\n-export const n = 1;\n+export const n = 99;\n+export const noise = 1;\n"
            : "--- a\n+++ b\n@@\n-export const n = 1;\n+export const n = 2;\n",
        };
      },
    });

    expect(result.escalated).toBe(true);
    expect(result.escalationReason).toBe("verification_failed");
    expect(result.candidates).toHaveLength(2);
    expect(result.winnerIndex).toBeGreaterThanOrEqual(0);
    expect(result.promoted).toBe(true);
    expect(result.cleanedWorktrees).toBe(true);
    expect(result.antiPatternBrief?.tokenEstimate).toBeLessThanOrEqual(
      ANTI_PATTERN_BRIEF_MAX_TOKENS,
    );
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toBe(
      "export const n = 2;\n",
    );

    // Worktree dirs from candidates should be removed.
    for (const dir of candidateDirs) {
      expect(existsSync(dir)).toBe(false);
    }
    const listed = runGit(root, ["worktree", "list", "--porcelain"]);
    expect(listed.stdout).not.toMatch(/cand_/);
  });

  it("stall and rollback_dead_end also escalate", async () => {
    for (const kind of ["stall", "rollback_dead_end"] as const) {
      const root = initGitRepo({ "a.txt": "1\n" });
      const parent = trackTemp(mkdtempSync(join(tmpdir(), `pos-wo-${kind}-`)));
      let candidates = 0;
      const runner = new FailureTriggeredBestOfNRunner();
      const result = await runner.run({
        repoRoot: root,
        worktreeRoot: parent,
        candidateCount: 2,
        runPrimary: async () => ({ kind }),
        runCandidate: async ({ workspaceDir }) => {
          candidates += 1;
          writeFileSync(join(workspaceDir, "a.txt"), "2\n", "utf8");
        },
        verify: async () => greenVerify(["a.txt"]),
      });
      expect(result.escalated).toBe(true);
      expect(result.escalationReason).toBe(kind);
      expect(candidates).toBe(2);
    }
  });

  it("guarantees worktree removal even when a candidate throws", async () => {
    const root = initGitRepo({ "x.txt": "x\n" });
    const parent = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-throw-")));
    const seen: string[] = [];
    const runner = new FailureTriggeredBestOfNRunner();
    await runner.run({
      repoRoot: root,
      worktreeRoot: parent,
      candidateCount: 2,
      runPrimary: async () => ({ kind: "error", message: "boom" }),
      runCandidate: async ({ workspaceDir, index }) => {
        seen.push(workspaceDir);
        writeFileSync(join(workspaceDir, "x.txt"), `c${index}\n`, "utf8");
        if (index === 0) throw new Error("candidate crashed");
      },
      verify: async () => greenVerify(["x.txt"]),
    });
    for (const dir of seen) {
      expect(existsSync(dir)).toBe(false);
    }
    expect(runGit(root, ["worktree", "list"]).stdout).not.toMatch(/cand_/);
  });
});
