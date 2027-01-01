/**
 * Milestone X3-D — Failure-Triggered Escalation Pipeline tests.
 *
 * Deterministic / offline: real temporary git repos + worktrees, no API keys.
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
  ESCALATION_ROLES,
  buildRootCauseFailureBrief,
  createFailureEscalationPipelineRunner,
  mapEscalationKindToPrimaryOutcome,
  planOrthogonalCandidateStrategies,
  runFailureEscalationPipeline,
  scoreEscalationCandidate,
  shouldEscalateFailure,
} from "../escalation-pipeline.js";
import type { CandidateVerification } from "../best-of-n.js";
import { runGit } from "../git-utils.js";
import { estimateTokens } from "../scout-subagent.js";
import type { EngineHealthSnapshot } from "../../harness/role-model-router.js";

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
  const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-esc-")));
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

const ROUTER_TIERS = {
  reasoning: "reasoner-r1",
  fast_coding: "coder-fast",
  lightweight: "lite",
} as const;

const HEALTHY_ENGINES: EngineHealthSnapshot[] = [
  { id: "native-loop", available: true, health: 0.9 },
  { id: "claude-code", available: true, health: 1 },
  { id: "codex-cli", available: true, health: 0.8 },
];

describe("escalation policy helpers", () => {
  it("never escalates on success; escalates on verify / dead-end / stall / error", () => {
    expect(shouldEscalateFailure({ kind: "success" })).toBe(false);
    expect(shouldEscalateFailure({ kind: "verification_failed" })).toBe(true);
    expect(shouldEscalateFailure({ kind: "dead_end_breaker" })).toBe(true);
    expect(shouldEscalateFailure({ kind: "stall" })).toBe(true);
    expect(shouldEscalateFailure({ kind: "rollback_dead_end" })).toBe(true);
    expect(shouldEscalateFailure({ kind: "error" })).toBe(true);
  });

  it("maps dead_end_breaker onto Best-of-N rollback_dead_end compatibility", () => {
    expect(mapEscalationKindToPrimaryOutcome("dead_end_breaker")).toBe(
      "rollback_dead_end",
    );
    expect(mapEscalationKindToPrimaryOutcome("verification_failed")).toBe(
      "verification_failed",
    );
    expect(mapEscalationKindToPrimaryOutcome("success")).toBe("success");
  });

  it("builds a SemanticDiffCI root-cause brief from CI logs + primary diff", () => {
    const failureLog = [
      "src/app.ts(4,3): error TS2322: Type 'string' is not assignable to type 'number'.",
      " FAIL  src/app.test.ts",
      " ✕ returns doubled value",
      "AssertionError: expected 3 to be 4",
    ].join("\n");
    const primaryDiff = [
      "diff --git a/src/app.ts b/src/app.ts",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -1,3 +1,3 @@",
      "-export function double(n: number): number {",
      "+export function double(n: number): string {",
      "   return n * 2;",
      " }",
    ].join("\n");

    const brief = buildRootCauseFailureBrief({
      kind: "verification_failed",
      message: "tests red",
      failureLog,
      primaryDiff,
      verification: redVerify("expected 4"),
    });

    expect(brief.title).toMatch(/CI auto-fix/i);
    expect(brief.fixPrompt).toContain("smallest correct patch");
    expect(brief.sourcesDetected).toEqual(
      expect.arrayContaining(["typescript", "vitest"]),
    );
    expect(brief.focusPaths.some((path) => path.includes("app"))).toBe(true);
    expect(brief.riskFlags).toEqual(
      expect.arrayContaining(["public-api-break"]),
    );
    expect(brief.tokenEstimate).toBe(estimateTokens(brief.text));
    expect(brief.tokenEstimate).toBeGreaterThan(0);
    expect(brief.tokenEstimate).toBeLessThanOrEqual(200);
    expect(brief.text).toContain("verification_failed");
    expect(brief.antiPattern.tokenEstimate).toBeLessThanOrEqual(200);
    expect(brief.text).toBe(brief.antiPattern.text);
    expect(brief.text).not.toMatch(/sk-[a-zA-Z0-9]{10,}/u);
  });

  it("plans 2–3 orthogonal strategies with diagnoser/executor/verifier roles", () => {
    const planned = planOrthogonalCandidateStrategies({
      count: 3,
      primary: {
        kind: "dead_end_breaker",
        consecutiveDeadEnds: 3,
        currentEngine: "native-loop",
      },
      roleRouter: { tiers: ROUTER_TIERS },
      availableEngines: HEALTHY_ENGINES,
      taskProfile: { estimatedFileCount: 2, languageCount: 1 },
    });

    expect(planned).toHaveLength(3);
    const seeds = new Set(planned.map((entry) => entry.strategy.seed));
    expect(seeds.size).toBe(3);

    for (const entry of planned) {
      const roles = entry.roles.map((role) => role.role);
      expect(roles).toEqual([...ESCALATION_ROLES]);
      expect(entry.roles.find((role) => role.role === "executor")?.decision.model).toBe(
        "coder-fast",
      );
      expect(
        entry.roles.find((role) => role.role === "root_cause_diagnoser")
          ?.decision.selectedTier,
      ).toBe("reasoning");
      expect(
        entry.roles.find((role) => role.role === "verifier")?.decision.model,
      ).toBe("reasoner-r1");
      expect(entry.engine.engine).toBeTruthy();
    }

    expect(planned[0]?.failoverBrief).toMatch(/failover:/);
  });

  it("scores risk flags + pass rate + diff minimality", () => {
    const clean = scoreEscalationCandidate(
      {
        checks: [
          { name: "tests", passed: true },
          { name: "typecheck", passed: true },
        ],
        lintClean: true,
        typecheckClean: true,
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
          { name: "typecheck", passed: false },
        ],
        lintClean: false,
        typecheckClean: false,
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
    expect(risky.riskFlags.length).toBeGreaterThan(0);
    expect(risky.riskPenalty).toBeGreaterThan(0);
    expect(clean.passRate).toBe(1);
  });
});

describe("runFailureEscalationPipeline — short-circuit & real worktrees", () => {
  it("short-circuits on primary success with zero worktrees and zero candidate calls", async () => {
    const root = initGitRepo({ "src/app.ts": "export const n = 1;\n" });
    let candidateCalls = 0;
    let worktreeParentCreated = false;

    const result = await runFailureEscalationPipeline({
      repoRoot: root,
      primary: { kind: "success", changedFiles: ["src/app.ts"] },
      candidateCount: 3,
      roleRouter: { tiers: ROUTER_TIERS },
      runCandidate: async () => {
        candidateCalls += 1;
        worktreeParentCreated = true;
      },
      verify: async () => greenVerify(),
    });

    expect(result.shortCircuited).toBe(true);
    expect(result.escalated).toBe(false);
    expect(result.candidateCount).toBe(0);
    expect(result.winnerStrategy).toBeNull();
    expect(result.rolesUsed).toEqual([]);
    expect(result.failureBriefTokens).toBe(0);
    expect(result.cleanedWorktrees).toBe(true);
    expect(result.promoted).toBe(true);
    expect(candidateCalls).toBe(0);
    expect(worktreeParentCreated).toBe(false);

    const listed = runGit(root, ["worktree", "list", "--porcelain"]);
    expect(listed.stdout).not.toMatch(/esc_/);
    expect(runGit(root, ["branch"]).stdout).not.toMatch(/projectos\/wo-esc/);
  });

  it("verification_failed: fans out N=2 worktrees, roles, promotes minimal winner, cleans up", async () => {
    const root = initGitRepo({ "src/app.ts": "export const n = 1;\n" });
    const worktreeParent = trackTemp(
      mkdtempSync(join(tmpdir(), "pos-wo-esc-wt-")),
    );
    const candidateDirs: string[] = [];
    const seenRoles: string[][] = [];

    const failureLog = [
      " FAIL  src/app.test.ts",
      " ✕ n equals 2",
      "AssertionError: expected 1 to be 2",
    ].join("\n");

    const result = await runFailureEscalationPipeline({
      repoRoot: root,
      worktreeRoot: worktreeParent,
      candidateCount: 2,
      primary: {
        kind: "verification_failed",
        message: "tests red",
        failureLog,
        verification: redVerify("expected 2"),
        primaryDiff: [
          "diff --git a/src/app.ts b/src/app.ts",
          "--- a/src/app.ts",
          "+++ b/src/app.ts",
          "@@ -1 +1 @@",
          "-export const n = 0;",
          "+export const n = 1;",
        ].join("\n"),
      },
      roleRouter: { tiers: ROUTER_TIERS },
      availableEngines: HEALTHY_ENGINES,
      runCandidate: async ({
        index,
        workspaceDir,
        strategy,
        failureBrief,
        roles,
        engine,
      }) => {
        candidateDirs.push(workspaceDir);
        expect(existsSync(workspaceDir)).toBe(true);
        expect(failureBrief.text).toContain("verification_failed");
        expect(failureBrief.tokenEstimate).toBeLessThanOrEqual(200);
        expect(failureBrief.antiPattern.text).toBe(failureBrief.text);
        expect(failureBrief.fixPrompt.length).toBeGreaterThan(20);
        expect(strategy.seed).toBeTypeOf("number");
        expect(roles.map((role) => role.role)).toEqual([...ESCALATION_ROLES]);
        expect(engine.engine).toBeTruthy();
        seenRoles.push(roles.map((role) => role.role));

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
            ? [
                "diff --git a/src/app.ts b/src/app.ts",
                "--- a/src/app.ts",
                "+++ b/src/app.ts",
                "@@ -1 +1,2 @@",
                "-export const n = 1;",
                "+export const n = 99;",
                "+export const noise = 1;",
              ].join("\n")
            : [
                "diff --git a/src/app.ts b/src/app.ts",
                "--- a/src/app.ts",
                "+++ b/src/app.ts",
                "@@ -1 +1 @@",
                "-export const n = 1;",
                "+export const n = 2;",
              ].join("\n"),
        };
      },
    });

    expect(result.shortCircuited).toBe(false);
    expect(result.escalated).toBe(true);
    expect(result.candidateCount).toBe(2);
    expect(result.rolesUsed).toEqual([...ESCALATION_ROLES]);
    expect(result.failureBriefTokens).toBeGreaterThan(0);
    expect(result.failureBrief?.sourcesDetected).toEqual(
      expect.arrayContaining(["vitest"]),
    );
    expect(result.winnerIndex).toBeGreaterThanOrEqual(0);
    expect(result.winnerStrategy).toBeTruthy();
    expect(result.promoted).toBe(true);
    expect(result.cleanedWorktrees).toBe(true);
    expect(readFileSync(join(root, "src/app.ts"), "utf8")).toBe(
      "export const n = 2;\n",
    );
    expect(seenRoles).toHaveLength(2);

    for (const dir of candidateDirs) {
      expect(existsSync(dir)).toBe(false);
    }
    expect(runGit(root, ["worktree", "list"]).stdout).not.toMatch(/esc_/);
    expect(runGit(root, ["branch"]).stdout).not.toMatch(/projectos\/wo-esc/);
    expect(existsSync(join(worktreeParent, ".cleaned"))).toBe(true);
  });

  it("dead_end_breaker pivots engines and still cleans worktrees when a candidate throws", async () => {
    const root = initGitRepo({ "x.txt": "x\n" });
    const parent = trackTemp(mkdtempSync(join(tmpdir(), "pos-wo-esc-dead-")));
    const seen: string[] = [];
    const enginesSeen: string[] = [];

    const result = await runFailureEscalationPipeline({
      repoRoot: root,
      worktreeRoot: parent,
      candidateCount: 2,
      primary: {
        kind: "dead_end_breaker",
        consecutiveDeadEnds: 3,
        rollbackCount: 1,
        currentEngine: "native-loop",
        message: "breaker pivoted",
      },
      roleRouter: { tiers: ROUTER_TIERS },
      availableEngines: HEALTHY_ENGINES,
      runCandidate: async ({ workspaceDir, index, engine, failureBrief }) => {
        seen.push(workspaceDir);
        enginesSeen.push(engine.engine);
        expect(failureBrief.text).toContain("dead_end_breaker");
        writeFileSync(join(workspaceDir, "x.txt"), `c${index}\n`, "utf8");
        if (index === 0) throw new Error("candidate crashed");
      },
      verify: async () => greenVerify(["x.txt"]),
    });

    expect(result.escalated).toBe(true);
    expect(result.primaryKind).toBe("dead_end_breaker");
    expect(result.plannedStrategies[0]?.failoverBrief).toMatch(/failover:/);
    expect(enginesSeen.length).toBe(2);
    expect(result.cleanedWorktrees).toBe(true);
    for (const dir of seen) {
      expect(existsSync(dir)).toBe(false);
    }
  });

  it("factory runner matches the free function", async () => {
    const root = initGitRepo();
    const runner = createFailureEscalationPipelineRunner();
    const result = await runner.run({
      repoRoot: root,
      primary: { kind: "success" },
      runCandidate: async () => {
        throw new Error("should not run");
      },
      verify: async () => greenVerify(),
    });
    expect(result.shortCircuited).toBe(true);
    expect(result.escalated).toBe(false);
  });
});
