/**
 * Milestone X6-C — Anti-Pattern Brief + candidate ranking / cleanup tests.
 *
 * Deterministic / offline: no network, no API keys.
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
  ANTI_PATTERN_BRIEF_MAX_TOKENS,
  buildAntiPatternBrief,
  buildStrategyDiversityDirective,
  clampTextToTokens,
  inferAntiPatternFailureClass,
} from "../anti-pattern-brief.js";
import {
  FailureTriggeredBestOfNRunner,
  buildFailureAntiPatternBrief,
  buildFailureBrief,
  pickWinnerIndex,
  scoreCandidate,
  type BestOfNCandidateSummary,
  type CandidateVerification,
} from "../best-of-n.js";
import {
  buildRootCauseFailureBrief,
  pickEscalationWinnerIndex,
  runFailureEscalationPipeline,
  scoreEscalationCandidate,
} from "../escalation-pipeline.js";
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
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-x6c-")));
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

function greenVerify(
  changedFiles: string[] = [],
  extras: Partial<CandidateVerification> = {},
): CandidateVerification {
  return {
    checks: [
      { name: "tests", passed: true },
      { name: "typecheck", passed: true },
    ],
    lintClean: true,
    typecheckClean: true,
    changedFiles,
    ...extras,
  };
}

describe("Anti-Pattern Brief — token cap & content", () => {
  it("builds a ≤200-token brief with modified vs untouched, assertions, class, directive", () => {
    const brief = buildAntiPatternBrief({
      failureClass: "edit_oscillation",
      modifiedFiles: ["src/lock.ts"],
      requiredFiles: ["src/lock.ts", "src/pool.ts"],
      oscillatedFiles: ["src/lock.ts"],
      failingAssertions: [
        { signature: "expected 2 to be 4", path: "src/pool.test.ts" },
      ],
      message: "oscillated on lock without touching pool",
    });

    expect(brief.failureClass).toBe("edit_oscillation");
    expect(brief.modifiedFiles).toEqual(["src/lock.ts"]);
    expect(brief.untouchedRequiredFiles).toEqual(["src/pool.ts"]);
    expect(brief.failingAssertionSignatures[0]).toContain("expected 2 to be 4");
    expect(brief.strategyDiversityDirective).toMatch(/oscillating on/i);
    expect(brief.strategyDiversityDirective).toContain("src/pool.ts");
    expect(brief.strategyDiversityDirective).toMatch(
      /structurally different approach/i,
    );
    expect(brief.text).toContain("failure_class=edit_oscillation");
    expect(brief.text).toContain("Clean worktree only");
    expect(brief.text).not.toMatch(/tool trajectory|transcript dump/i);
    expect(brief.tokenEstimate).toBe(estimateTokens(brief.text));
    expect(brief.tokenEstimate).toBeLessThanOrEqual(ANTI_PATTERN_BRIEF_MAX_TOKENS);
  });

  it("enforces the ≤200-token cap even with huge modified / assertion lists", () => {
    const modified = Array.from({ length: 80 }, (_, i) => `src/mod_${i}.ts`);
    const required = [
      ...modified,
      ...Array.from({ length: 40 }, (_, i) => `src/req_${i}.ts`),
    ];
    const assertions = Array.from({ length: 30 }, (_, i) => ({
      signature: `expected value_${"x".repeat(40)}_${i} to equal other_${"y".repeat(40)}`,
      path: `tests/case_${i}.test.ts`,
    }));

    const brief = buildAntiPatternBrief({
      failureClass: "stuck_loop",
      modifiedFiles: modified,
      requiredFiles: required,
      failingAssertions: assertions,
      message: "stuck_loop after thrashing many files ".repeat(20),
    });

    expect(brief.tokenEstimate).toBeLessThanOrEqual(ANTI_PATTERN_BRIEF_MAX_TOKENS);
    expect(estimateTokens(brief.text)).toBeLessThanOrEqual(
      ANTI_PATTERN_BRIEF_MAX_TOKENS,
    );
    expect(clampTextToTokens(brief.text, ANTI_PATTERN_BRIEF_MAX_TOKENS)).toBe(
      brief.text,
    );
  });

  it("infers failure classes from message / protected / oscillation cues", () => {
    expect(
      inferAntiPatternFailureClass({ message: "halted: stuck_loop" }),
    ).toBe("stuck_loop");
    expect(
      inferAntiPatternFailureClass({ message: "stopReason=max_turns" }),
    ).toBe("max_turns");
    expect(
      inferAntiPatternFailureClass({
        oscillatedFiles: ["a.ts"],
        primaryKind: "verification_failed",
      }),
    ).toBe("edit_oscillation");
    expect(
      inferAntiPatternFailureClass({
        protectedPathViolations: ["package.json"],
      }),
    ).toBe("protected_file_violation");
    expect(
      inferAntiPatternFailureClass({
        message: "test_regression on suite",
      }),
    ).toBe("test_regression");
  });

  it("emits protected_file_violation diversity directive", () => {
    const directive = buildStrategyDiversityDirective({
      failureClass: "protected_file_violation",
      modifiedFiles: ["package.json", "src/app.ts"],
      untouchedRequiredFiles: ["src/pool.ts"],
      protectedPathViolations: ["package.json"],
    });
    expect(directive).toMatch(/protected path/i);
    expect(directive).toContain("package.json");
    expect(directive).toContain("src/pool.ts");
  });
});

describe("Candidate scoring & selection (X6-C)", () => {
  it("ranks full pass + zero protected + clean semantic above partial pass", () => {
    const fullPass = scoreCandidate(
      {
        checks: [
          { name: "tests", passed: true },
          { name: "typecheck", passed: true },
        ],
        lintClean: true,
        typecheckClean: true,
        protectedPathViolations: [],
        tokenCost: 800,
      },
      "--- a\n+++ b\n@@\n-x\n+y\n",
    );
    const partial = scoreCandidate(
      {
        checks: [
          { name: "tests", passed: true },
          { name: "typecheck", passed: false },
        ],
        lintClean: true,
        typecheckClean: false,
        protectedPathViolations: [],
        tokenCost: 100,
      },
      "--- a\n+++ b\n@@\n-x\n+y\n",
    );
    const protectedHit = scoreCandidate(
      {
        checks: [
          { name: "tests", passed: true },
          { name: "typecheck", passed: true },
        ],
        lintClean: true,
        typecheckClean: true,
        protectedPathViolations: ["package.json"],
        tokenCost: 50,
      },
      "--- a\n+++ b\n@@\n-x\n+y\n",
    );

    expect(fullPass.allPassed).toBe(true);
    expect(fullPass.semanticDiffClean).toBe(true);
    expect(fullPass.score).toBeGreaterThan(partial.score);
    expect(fullPass.score).toBeGreaterThan(protectedHit.score);
    expect(protectedHit.protectedPathViolations).toBe(1);
  });

  it("prefers lower token cost when pass / protected / semantic signals tie", () => {
    const cheap: BestOfNCandidateSummary = {
      index: 1,
      strategy: { id: "cheap", seed: 1, label: "cheap" },
      scoring: scoreCandidate(
        {
          checks: [
            { name: "tests", passed: true },
            { name: "typecheck", passed: true },
          ],
          lintClean: true,
          typecheckClean: true,
          tokenCost: 200,
        },
        "--- a\n+++ b\n@@\n-x\n+y\n",
      ),
      durationMs: 10,
      patch: "",
      changedFiles: ["a.ts"],
    };
    const expensive: BestOfNCandidateSummary = {
      index: 0,
      strategy: { id: "expensive", seed: 2, label: "expensive" },
      scoring: scoreCandidate(
        {
          checks: [
            { name: "tests", passed: true },
            { name: "typecheck", passed: true },
          ],
          lintClean: true,
          typecheckClean: true,
          tokenCost: 4000,
        },
        "--- a\n+++ b\n@@\n-x\n+y\n",
      ),
      durationMs: 10,
      patch: "",
      changedFiles: ["a.ts"],
    };

    expect(pickWinnerIndex([expensive, cheap])).toBe(1);
    expect(cheap.scoring.score).toBeGreaterThan(expensive.scoring.score);
  });

  it("escalation scoring penalizes semantic risk and prefers clean diffs", () => {
    const clean = scoreEscalationCandidate(
      {
        checks: [
          { name: "tests", passed: true },
          { name: "typecheck", passed: true },
        ],
        lintClean: true,
        typecheckClean: true,
        tokenCost: 300,
      },
      [
        "diff --git a/src/app.ts b/src/app.ts",
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -1 +1 @@",
        "-export const n = 1;",
        "+export const n = 2;",
      ].join("\n"),
    );
    const risky = scoreEscalationCandidate(
      {
        checks: [
          { name: "tests", passed: true },
          { name: "typecheck", passed: true },
        ],
        lintClean: true,
        typecheckClean: true,
        protectedPathViolations: [],
        tokenCost: 50,
      },
      [
        "diff --git a/contracts/api.ts b/contracts/api.ts",
        "--- a/contracts/api.ts",
        "+++ b/contracts/api.ts",
        "@@ -1,3 +1,3 @@",
        "-export type PublicApi = { ok: true }",
        "+export type PublicApi = { ok: false }",
        "diff --git a/src/api.test.ts b/src/api.test.ts",
        "deleted file mode 100644",
        "--- a/src/api.test.ts",
        "+++ /dev/null",
        "@@ -1,2 +0,0 @@",
        "-test('x', () => {})",
        "-",
      ].join("\n"),
    );
    expect(clean.escalationScore).toBeGreaterThan(risky.escalationScore);

    const winner = pickEscalationWinnerIndex([
      {
        index: 0,
        strategy: { id: "risky", seed: 1, label: "risky" },
        scoring: risky,
        durationMs: 1,
        patch: "",
        changedFiles: [],
        roles: [],
        engine: {
          engine: "native-loop",
          reason: "native_loop_fallback",
          considered: ["native-loop"],
        },
      },
      {
        index: 1,
        strategy: { id: "clean", seed: 2, label: "clean" },
        scoring: clean,
        durationMs: 1,
        patch: "",
        changedFiles: [],
        roles: [],
        engine: {
          engine: "native-loop",
          reason: "native_loop_fallback",
          considered: ["native-loop"],
        },
      },
    ]);
    expect(winner).toBe(1);
  });
});

describe("Best-of-N — clean worktree isolation + Anti-Pattern Brief", () => {
  it("feeds Candidate 2+ only the ≤200-token brief (never a transcript dump)", async () => {
    const root = initGitRepo({
      "src/lock.ts": "export const lock = 1;\n",
      "src/pool.ts": "export const pool = 1;\n",
    });
    const parent = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-x6c-bon-")));
    const seenBriefs: string[] = [];
    const seenDirs: string[] = [];
    const runner = new FailureTriggeredBestOfNRunner();

    const result = await runner.run({
      repoRoot: root,
      worktreeRoot: parent,
      candidateCount: 2,
      runPrimary: async () => ({
        kind: "verification_failed",
        failureClass: "edit_oscillation",
        message: "oscillated on lock.ts",
        changedFiles: ["src/lock.ts"],
        requiredFiles: ["src/lock.ts", "src/pool.ts"],
        oscillatedFiles: ["src/lock.ts"],
        failingAssertions: [
          { signature: "expected pool=2", path: "src/pool.test.ts" },
        ],
        verification: {
          checks: [{ name: "tests", passed: false, detail: "expected pool=2" }],
          lintClean: true,
          typecheckClean: true,
          changedFiles: ["src/lock.ts"],
        },
      }),
      runCandidate: async ({
        workspaceDir,
        failureBrief,
        antiPatternBrief,
        index,
      }) => {
        seenDirs.push(workspaceDir);
        seenBriefs.push(failureBrief);
        expect(antiPatternBrief.tokenEstimate).toBeLessThanOrEqual(
          ANTI_PATTERN_BRIEF_MAX_TOKENS,
        );
        expect(failureBrief).toBe(antiPatternBrief.text);
        expect(failureBrief).toContain("failure_class=edit_oscillation");
        expect(failureBrief).toContain("src/pool.ts");
        expect(failureBrief.length).toBeLessThan(2000);
        // Isolation: candidate worktree still has pristine pool.ts from base.
        expect(readFileSync(join(workspaceDir, "src/pool.ts"), "utf8")).toBe(
          "export const pool = 1;\n",
        );
        writeFileSync(
          join(workspaceDir, "src/pool.ts"),
          `export const pool = ${index + 2};\n`,
          "utf8",
        );
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "src/pool.ts"), "utf8");
        const passed = body.includes("pool = 2");
        return greenVerify(["src/pool.ts"], {
          tokenCost: passed ? 200 : 900,
          unifiedDiff: body.includes("pool = 2")
            ? "--- a\n+++ b\n@@\n-export const pool = 1;\n+export const pool = 2;\n"
            : "--- a\n+++ b\n@@\n-export const pool = 1;\n+export const pool = 3;\n",
        });
      },
    });

    expect(result.escalated).toBe(true);
    expect(result.antiPatternBrief?.tokenEstimate).toBeLessThanOrEqual(
      ANTI_PATTERN_BRIEF_MAX_TOKENS,
    );
    expect(result.cleanedWorktrees).toBe(true);
    expect(seenBriefs).toHaveLength(2);
    expect(seenBriefs[0]).toBe(seenBriefs[1]);
    for (const dir of seenDirs) {
      expect(existsSync(dir)).toBe(false);
    }
    expect(runGit(root, ["worktree", "list"]).stdout).not.toMatch(/cand_/);
  });

  it("buildFailureBrief stays within the Anti-Pattern token budget", () => {
    const text = buildFailureBrief({
      kind: "stall",
      failureClass: "stuck_loop",
      message: "stuck_loop ".repeat(100),
      changedFiles: Array.from({ length: 50 }, (_, i) => `f${i}.ts`),
      requiredFiles: Array.from({ length: 50 }, (_, i) => `r${i}.ts`),
      verification: {
        checks: Array.from({ length: 20 }, (_, i) => ({
          name: `check_${i}`,
          passed: false,
          detail: `expected ${i} `.repeat(10),
        })),
        lintClean: false,
        typecheckClean: false,
      },
    });
    expect(estimateTokens(text)).toBeLessThanOrEqual(ANTI_PATTERN_BRIEF_MAX_TOKENS);
    expect(buildFailureAntiPatternBrief({
      kind: "error",
      failureClass: "max_turns",
      message: "max_turns",
      requiredFiles: ["a.ts"],
      changedFiles: [],
    }).strategyDiversityDirective).toMatch(/max_turns/);
  });

  it("cleans losing worktrees on error paths (verify throws / candidate throws)", async () => {
    const root = initGitRepo({ "x.ts": "1\n" });
    const parent = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-x6c-err-")));
    const seen: string[] = [];
    const runner = new FailureTriggeredBestOfNRunner();

    const result = await runner.run({
      repoRoot: root,
      worktreeRoot: parent,
      candidateCount: 2,
      runPrimary: async () => ({
        kind: "error",
        failureClass: "max_turns",
        message: "max_turns exhausted",
        requiredFiles: ["x.ts", "y.ts"],
        changedFiles: ["x.ts"],
      }),
      runCandidate: async ({ workspaceDir, index, antiPatternBrief }) => {
        seen.push(workspaceDir);
        expect(antiPatternBrief.failureClass).toBe("max_turns");
        writeFileSync(join(workspaceDir, "x.ts"), `c${index}\n`, "utf8");
        if (index === 0) throw new Error("candidate crashed");
      },
      verify: async (workspaceRoot) => {
        if (workspaceRoot.includes("cand_1_")) {
          throw new Error("verify exploded");
        }
        return greenVerify(["x.ts"], { tokenCost: 100 });
      },
    });

    expect(result.cleanedWorktrees).toBe(true);
    for (const dir of seen) {
      expect(existsSync(dir)).toBe(false);
    }
    expect(existsSync(join(parent, ".cleaned"))).toBe(true);
    expect(runGit(root, ["branch"]).stdout).not.toMatch(/projectos\/wo-bon/);
  });
});

describe("Escalation pipeline — Anti-Pattern Brief isolation + cleanup", () => {
  it("caps RootCauseFailureBrief.text at ≤200 tokens and isolates candidates", async () => {
    const root = initGitRepo({
      "src/lock.ts": "export const lock = 1;\n",
      "src/pool.ts": "export const pool = 1;\n",
    });
    const parent = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-x6c-esc-")));
    const seen: string[] = [];

    const failureLog = [
      " FAIL  src/pool.test.ts",
      " ✕ pool equals 2",
      "AssertionError: expected 1 to be 2",
      "sk-thisIsNotARealSecretKeyValue1234567890",
    ].join("\n");

    const rootCause = buildRootCauseFailureBrief({
      kind: "verification_failed",
      failureClass: "test_regression",
      message: "test_regression after editing lock",
      failureLog,
      changedFiles: ["src/lock.ts"],
      requiredFiles: ["src/lock.ts", "src/pool.ts"],
      oscillatedFiles: ["src/lock.ts"],
      verification: {
        checks: [{ name: "tests", passed: false, detail: "expected 1 to be 2" }],
        lintClean: true,
        typecheckClean: true,
        changedFiles: ["src/lock.ts"],
      },
    });

    expect(rootCause.tokenEstimate).toBeLessThanOrEqual(
      ANTI_PATTERN_BRIEF_MAX_TOKENS,
    );
    expect(rootCause.text).toBe(rootCause.antiPattern.text);
    expect(rootCause.antiPattern.failureClass).toBe("test_regression");
    expect(rootCause.antiPattern.untouchedRequiredFiles).toContain("src/pool.ts");
    expect(rootCause.fixPrompt.length).toBeGreaterThan(20);

    const result = await runFailureEscalationPipeline({
      repoRoot: root,
      worktreeRoot: parent,
      candidateCount: 2,
      primary: {
        kind: "verification_failed",
        failureClass: "test_regression",
        message: "test_regression after editing lock",
        failureLog,
        changedFiles: ["src/lock.ts"],
        requiredFiles: ["src/lock.ts", "src/pool.ts"],
        verification: {
          checks: [
            { name: "tests", passed: false, detail: "expected 1 to be 2" },
          ],
          lintClean: true,
          typecheckClean: true,
          changedFiles: ["src/lock.ts"],
        },
      },
      roleRouter: {
        tiers: {
          reasoning: "reasoner-r1",
          fast_coding: "coder-fast",
          lightweight: "lite",
        },
      },
      runCandidate: async ({
        workspaceDir,
        failureBrief,
        antiPatternBrief,
        index,
      }) => {
        seen.push(workspaceDir);
        expect(failureBrief.tokenEstimate).toBeLessThanOrEqual(
          ANTI_PATTERN_BRIEF_MAX_TOKENS,
        );
        expect(antiPatternBrief.text).toBe(failureBrief.text);
        expect(failureBrief.text).not.toContain(
          "sk-thisIsNotARealSecretKeyValue1234567890",
        );
        writeFileSync(
          join(workspaceDir, "src/pool.ts"),
          `export const pool = ${index === 0 ? 99 : 2};\n`,
          "utf8",
        );
      },
      verify: async (workspaceRoot) => {
        const body = readFileSync(join(workspaceRoot, "src/pool.ts"), "utf8");
        const passed = body.includes("pool = 2");
        return {
          checks: [
            { name: "tests", passed },
            { name: "typecheck", passed: true },
          ],
          lintClean: true,
          typecheckClean: true,
          changedFiles: ["src/pool.ts"],
          tokenCost: passed ? 150 : 2000,
          unifiedDiff: passed
            ? "--- a\n+++ b\n@@\n-export const pool = 1;\n+export const pool = 2;\n"
            : "--- a\n+++ b\n@@\n-export const pool = 1;\n+export const pool = 99;\n",
        };
      },
    });

    expect(result.escalated).toBe(true);
    expect(result.failureBriefTokens).toBeLessThanOrEqual(
      ANTI_PATTERN_BRIEF_MAX_TOKENS,
    );
    expect(result.cleanedWorktrees).toBe(true);
    expect(result.promoted).toBe(true);
    expect(readFileSync(join(root, "src/pool.ts"), "utf8")).toBe(
      "export const pool = 2;\n",
    );
    for (const dir of seen) {
      expect(existsSync(dir)).toBe(false);
    }
  });

  it("guarantees worktree cleanup when a candidate and verify both fail", async () => {
    const root = initGitRepo({ "a.txt": "1\n" });
    const parent = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-x6c-esc-err-")));
    const seen: string[] = [];

    const result = await runFailureEscalationPipeline({
      repoRoot: root,
      worktreeRoot: parent,
      candidateCount: 2,
      primary: {
        kind: "stall",
        failureClass: "stuck_loop",
        message: "stuck_loop",
        requiredFiles: ["a.txt", "b.txt"],
        changedFiles: ["a.txt"],
      },
      roleRouter: {
        tiers: {
          reasoning: "r",
          fast_coding: "c",
          lightweight: "l",
        },
      },
      runCandidate: async ({ workspaceDir, index, antiPatternBrief }) => {
        seen.push(workspaceDir);
        expect(antiPatternBrief.failureClass).toBe("stuck_loop");
        writeFileSync(join(workspaceDir, "a.txt"), `c${index}\n`, "utf8");
        throw new Error("boom");
      },
      verify: async () => {
        throw new Error("verify boom");
      },
    });

    expect(result.cleanedWorktrees).toBe(true);
    expect(result.candidates).toHaveLength(0);
    for (const dir of seen) {
      expect(existsSync(dir)).toBe(false);
    }
    expect(existsSync(join(parent, ".cleaned"))).toBe(true);
  });
});
