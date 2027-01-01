/**
 * V27 Track D — zero-cost `--offline-verify` pre-flight gate.
 *
 * Deterministic, 0-LLM-call checks:
 * 1. All registered suites/tasks load with valid schemas
 * 2. materializeFixture yields clean git workspaces (porcelain empty)
 * 3. X3-B/X4-B: multi-lang-commit-replay catalog (8 fixtures) + gold replay
 * 4. On Linux with bwrap: sibling hide overlays cover /workspace/local-secrets
 *    and /tmp, and tsc --version resolves inside the sandbox PATH
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  buildBwrapArgv,
  bwrapHideOverlayPaths,
  computeBwrapSiblingHideOverlays,
  resolveOsSandboxCapability,
} from "../services/agent-tool-loop/sandbox/index.js";
import { materializeFixture } from "./fixtures.js";
import {
  getCommitReplayFixture,
  isTestPath,
  listMultiLangCommitReplayFixtureIds,
  materializeCommitReplayFixture,
  missingBinaries,
  MULTI_LANG_COMMIT_REPLAY_FIXTURES,
  runFixtureVerify,
} from "./multi-lang-commit-replay/index.js";
import { resolveTscBinaryForOfflineVerify } from "./offline-verify-tsc.js";
import {
  EVAL_SUITE_IDS,
  filterCodingTasksBySuite,
  type EvalSuiteId,
} from "./suites.js";
import { STRESS_SCENARIOS, listStressScenarioIds } from "./stress/index.js";
import { EVAL_TASKS } from "./tasks/index.js";
import type { EvalTaskDefinition } from "./types.js";

export type OfflineVerifyCheck = {
  id: string;
  name: string;
  passed: boolean;
  skipped?: boolean;
  detail: string;
};

export type OfflineVerifyReport = {
  ok: boolean;
  checks: OfflineVerifyCheck[];
  summary: string;
};

export type OfflineVerifyOptions = {
  /** Sample fixture ids for git porcelain checks (defaults to a small set). */
  fixtureSampleIds?: readonly string[];
  /** Force platform for tests (`linux` / other). Defaults to process.platform. */
  platform?: NodeJS.Platform;
  /** Override bwrap presence probe. */
  bwrapAvailable?: boolean;
  /** Override capability mode probe. */
  sandboxMode?: string;
};

const TASK_SUITES = new Set([
  "core",
  "endurance",
  "realworld",
  "self-repo",
  "large-repo",
  "real-repo-replay",
  "runtime-fullstack",
  "hard-engineering",
  "tier3-engineering",
  "x5b-hard-regressions",
  "hard-runtime-regressions",
  "hard-architecture-refactor",
  "hard-polyglot-and-spec-contract",
  "multi-lang-commit-replay",
]);

const CATEGORIES = new Set([
  "bugfix",
  "feature",
  "refactor",
  "self_heal",
  "multi_turn",
  "tool_use",
  "endurance",
  "fault_injection",
  "adversarial",
  "worktree_stress",
]);

function validateTaskSchema(task: EvalTaskDefinition): string | null {
  if (!task.id || typeof task.id !== "string") return "missing id";
  if (!task.name || typeof task.name !== "string") {
    return `task ${task.id}: missing name`;
  }
  if (!CATEGORIES.has(task.category)) {
    return `task ${task.id}: invalid category ${task.category}`;
  }
  if (!task.prompt || typeof task.prompt !== "string") {
    return `task ${task.id}: missing prompt`;
  }
  if (!task.grading || typeof task.grading !== "object") {
    return `task ${task.id}: missing grading`;
  }
  if (task.suites) {
    for (const s of task.suites) {
      if (!TASK_SUITES.has(s)) {
        return `task ${task.id}: unknown suite ${s}`;
      }
    }
  }
  if (task.grading.commands) {
    for (const cmd of task.grading.commands) {
      if (!cmd.command || !cmd.kind) {
        return `task ${task.id}: invalid command spec`;
      }
    }
  }
  return null;
}

function checkSuitesLoad(): OfflineVerifyCheck {
  const problems: string[] = [];
  const catalogSeen = new Set<string>();

  for (const suite of EVAL_SUITE_IDS) {
    if (suite === "stress") {
      const ids = listStressScenarioIds();
      if (ids.length === 0) problems.push("stress suite has zero scenarios");
      if (STRESS_SCENARIOS.length !== ids.length) {
        problems.push("stress scenario catalog mismatch");
      }
      continue;
    }
    if (suite === "multi-lang-commit-replay") {
      const ids = listMultiLangCommitReplayFixtureIds();
      if (ids.length === 0) {
        problems.push("multi-lang-commit-replay suite has zero fixtures");
      }
      if (MULTI_LANG_COMMIT_REPLAY_FIXTURES.length !== ids.length) {
        problems.push("multi-lang-commit-replay fixture catalog mismatch");
      }
      continue;
    }
    if (suite === "all") {
      if (EVAL_TASKS.length === 0) problems.push("all suite: EVAL_TASKS empty");
      continue;
    }
    const tasks = filterCodingTasksBySuite(suite as EvalSuiteId);
    if (tasks.length === 0) {
      problems.push(`suite ${suite} has zero tasks`);
    }
    // Dual-tagged tasks (e.g. x5b ∩ hard-runtime) may appear in multiple
    // suites; only reject duplicate ids within a single suite filter result.
    const suiteSeen = new Set<string>();
    for (const task of tasks) {
      const err = validateTaskSchema(task);
      if (err) problems.push(err);
      if (suiteSeen.has(task.id)) {
        problems.push(`duplicate task id ${task.id} in suite ${suite}`);
      }
      suiteSeen.add(task.id);
    }
  }

  for (const task of EVAL_TASKS) {
    const err = validateTaskSchema(task);
    if (err) problems.push(err);
    if (catalogSeen.has(task.id)) {
      problems.push(`duplicate task id ${task.id} in EVAL_TASKS catalog`);
    }
    catalogSeen.add(task.id);
  }

  return {
    id: "suites-schema",
    name: "Suites load with valid task schemas",
    passed: problems.length === 0,
    detail:
      problems.length === 0
        ? `${EVAL_TASKS.length} coding tasks across ${EVAL_SUITE_IDS.length} suites`
        : problems.slice(0, 8).join("; "),
  };
}

function defaultFixtureSample(): string[] {
  const prefer = [
    "bugfix-typo-constant",
    "tier3-circular-dep-barrel-refactor",
    "tier3-wal-crash-recovery",
    "feature-add-sum",
  ];
  const available = prefer.filter((id) =>
    EVAL_TASKS.some((t) => (t.fixtureId ?? t.id) === id || t.id === id),
  );
  if (available.length > 0) return available;
  return EVAL_TASKS.slice(0, 3).map((t) => t.fixtureId ?? t.id);
}

function checkMaterializeGit(
  fixtureSampleIds: readonly string[],
): OfflineVerifyCheck {
  const problems: string[] = [];
  for (const fixtureId of fixtureSampleIds) {
    let dispose: (() => void) | undefined;
    try {
      const mat = materializeFixture(fixtureId);
      dispose = mat.dispose;
      const porcelain = spawnSync("git", ["status", "--porcelain"], {
        cwd: mat.workspaceDir,
        encoding: "utf8",
      });
      if (porcelain.status !== 0) {
        problems.push(`${fixtureId}: git status failed`);
        continue;
      }
      if (porcelain.stdout.trim() !== "") {
        problems.push(`${fixtureId}: porcelain not empty`);
      }
    } catch (err) {
      problems.push(
        `${fixtureId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      try {
        dispose?.();
      } catch {
        // ignore
      }
    }
  }
  return {
    id: "materialize-git",
    name: "materializeFixture initializes clean git workspaces",
    passed: problems.length === 0,
    detail:
      problems.length === 0
        ? `porcelain empty for ${fixtureSampleIds.join(", ")}`
        : problems.join("; "),
  };
}

/**
 * X3-B / X4-B: deterministic offline check for multi-lang commit-replay.
 * Catalog must be 8 fixtures (2 TS / 2 Py / 2 Go / 2 Rust). For each fixture
 * with a present toolchain: buggy baseline fails, gold overlay passes.
 * Missing language binaries skip gracefully (not a failure).
 */
function checkMultiLangCommitReplay(): OfflineVerifyCheck {
  const problems: string[] = [];
  const ids = listMultiLangCommitReplayFixtureIds();
  if (ids.length !== 8) {
    problems.push(`expected 8 fixtures, found ${ids.length}`);
  }
  if (MULTI_LANG_COMMIT_REPLAY_FIXTURES.length !== ids.length) {
    problems.push("fixture catalog length mismatch");
  }

  let verified = 0;
  let skipped = 0;

  for (const fixture of MULTI_LANG_COMMIT_REPLAY_FIXTURES) {
    const missing = missingBinaries(fixture.requiredBinaries);
    if (missing.length > 0) {
      skipped += 1;
      continue;
    }

    let dispose: (() => void) | undefined;
    try {
      const materialize = materializeCommitReplayFixture(fixture);
      dispose = materialize.dispose;
      const baseline = runFixtureVerify(fixture, materialize.workspaceDir);
      if (baseline.skipped) {
        problems.push(`${fixture.id}: baseline skipped: ${baseline.stderr}`);
      } else if (baseline.ok) {
        problems.push(
          `${fixture.id}: baseline unexpectedly passed on buggy replay tree`,
        );
      }

      for (const [relPath, contents] of Object.entries(fixture.fixFiles)) {
        if (isTestPath(relPath, fixture.testPathGlobs)) continue;
        const absolute = join(materialize.workspaceDir, relPath);
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, contents, "utf8");
      }
      const afterGold = runFixtureVerify(fixture, materialize.workspaceDir);
      if (afterGold.skipped) {
        problems.push(
          `${fixture.id}: post-gold verify skipped: ${afterGold.stderr}`,
        );
      } else if (!afterGold.ok) {
        problems.push(
          `${fixture.id}: post-gold verify failed (exit ${afterGold.exitCode}): ${(afterGold.stderr || afterGold.stdout).slice(0, 200)}`,
        );
      } else {
        verified += 1;
      }
    } catch (err) {
      problems.push(
        `${fixture.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      try {
        dispose?.();
      } catch {
        // ignore
      }
    }
  }

  if (verified === 0 && problems.length === 0) {
    problems.push(
      `no fixtures available to verify (all ${skipped} skipped — missing toolchains?)`,
    );
  }

  return {
    id: "multi-lang-commit-replay",
    name: "multi-lang-commit-replay fixtures offline-verify",
    passed: problems.length === 0,
    detail:
      problems.length === 0
        ? `catalog=${ids.length}; gold replay green for ${verified}/${ids.length}` +
          (skipped > 0 ? ` (${skipped} skipped)` : "")
        : problems.join("; "),
  };
}

function checkBwrapIsolation(options: OfflineVerifyOptions): OfflineVerifyCheck {
  const platform = options.platform ?? process.platform;
  const capability =
    options.sandboxMode !== undefined
      ? {
          mode: options.sandboxMode,
          softOnly: options.sandboxMode !== "linux-bwrap",
          bwrapPath: "/usr/bin/bwrap",
        }
      : resolveOsSandboxCapability();

  const bwrapPath =
    "bwrapPath" in capability && typeof capability.bwrapPath === "string"
      ? capability.bwrapPath
      : "/usr/bin/bwrap";
  const bwrapAvailable =
    options.bwrapAvailable ??
    (platform === "linux" &&
      (capability.mode === "linux-bwrap" || existsSync(bwrapPath)));

  if (platform !== "linux" || !bwrapAvailable) {
    return {
      id: "linux-bwrap",
      name: "linux-bwrap isolates local-secrets + /tmp; tsc on PATH",
      passed: true,
      skipped: true,
      detail:
        platform !== "linux"
          ? `skipped (platform=${platform})`
          : "skipped (bwrap unavailable)",
    };
  }

  const problems: string[] = [];

  const overlays = computeBwrapSiblingHideOverlays({
    workspaceRoot: "/workspace/eval-sandbox/active",
    pathExists: (p) =>
      p === "/workspace" ||
      p === "/workspace/eval-sandbox" ||
      p === "/workspace/eval-sandbox/active" ||
      p === "/workspace/eval-sandbox/peer" ||
      p === "/workspace/local-secrets",
    listDir: (p) => (p === "/workspace/eval-sandbox" ? ["active", "peer"] : []),
    lstat: (p) => {
      if (
        p === "/workspace/eval-sandbox/active" ||
        p === "/workspace/eval-sandbox/peer" ||
        p === "/workspace/local-secrets"
      ) {
        return {
          isDirectory: () => true,
          isSymbolicLink: () => false,
          isFile: () => false,
        };
      }
      return null;
    },
  });
  const hidePaths = bwrapHideOverlayPaths(overlays);
  if (!hidePaths.includes("/workspace/local-secrets")) {
    problems.push("sibling overlays missing /workspace/local-secrets");
  }

  const host = mkdtempSync(join(tmpdir(), "pos-offline-verify-"));
  const hostBin = join(host, "node_modules", ".bin");
  mkdirSync(hostBin, { recursive: true });
  writeFileSync(join(hostBin, "tsc"), "#!/bin/sh\necho Version 5.0.0\n", {
    mode: 0o755,
  });
  const evalWs = mkdtempSync(join(tmpdir(), "pos-offline-ws-"));
  writeFileSync(join(evalWs, "x.ts"), "export {}\n", "utf8");

  try {
    const built = buildBwrapArgv({
      command: "tsc",
      args: ["--version"],
      workspaceRoot: evalWs,
      bwrapPath: existsSync(bwrapPath) ? bwrapPath : "/usr/bin/bwrap",
      allowNetwork: false,
      extraReadOnlyBinDirs: [hostBin],
      env: { PATH: "/usr/bin:/bin" },
      homeDir: host,
      siblingHideOverlays: overlays,
    });

    const tmpfsTargets: string[] = [];
    for (let i = 0; i < built.args.length - 1; i += 1) {
      if (built.args[i] === "--tmpfs") tmpfsTargets.push(built.args[i + 1]!);
    }
    if (!tmpfsTargets.includes("/tmp")) {
      problems.push("bwrap argv missing --tmpfs /tmp");
    }
    if (!tmpfsTargets.includes("/workspace/local-secrets")) {
      problems.push("bwrap argv missing --tmpfs /workspace/local-secrets");
    }

    const pathOk =
      (built.env.PATH?.includes(hostBin) ?? false) ||
      built.args.some((a) => a.includes(hostBin));
    if (!pathOk) {
      problems.push("tsc bin dir not on sandbox PATH");
    }

    if (existsSync(bwrapPath) && capability.mode === "linux-bwrap") {
      const realTsc = resolveTscBinaryForOfflineVerify();
      if (realTsc) {
        const probe = spawnSync(
          bwrapPath,
          [
            "--ro-bind",
            "/",
            "/",
            "--tmpfs",
            "/tmp",
            "--bind",
            evalWs,
            evalWs,
            "--tmpfs",
            "/workspace/local-secrets",
            "--chdir",
            evalWs,
            "--",
            realTsc,
            "--version",
          ],
          { encoding: "utf8", timeout: 15_000 },
        );
        if (probe.status !== 0 && probe.stderr && !/bwrap|permission|operation not permitted/i.test(probe.stderr)) {
          problems.push(
            `live tsc --version under bwrap failed: ${(probe.stderr || probe.stdout || String(probe.status)).slice(0, 200)}`,
          );
        }
      }
    }
  } finally {
    rmSync(host, { recursive: true, force: true });
    rmSync(evalWs, { recursive: true, force: true });
  }

  return {
    id: "linux-bwrap",
    name: "linux-bwrap isolates local-secrets + /tmp; tsc on PATH",
    passed: problems.length === 0,
    detail:
      problems.length === 0
        ? "overlays hide local-secrets; /tmp private; tsc on PATH"
        : problems.join("; "),
  };
}

export function runOfflineVerify(
  options: OfflineVerifyOptions = {},
): OfflineVerifyReport {
  const sample = options.fixtureSampleIds ?? defaultFixtureSample();
  const checks: OfflineVerifyCheck[] = [
    checkSuitesLoad(),
    checkMaterializeGit(sample),
    checkMultiLangCommitReplay(),
    checkBwrapIsolation(options),
  ];
  const failed = checks.filter((c) => !c.passed && !c.skipped);
  const skipped = checks.filter((c) => c.skipped);
  const ok = failed.length === 0;
  const summary = ok
    ? `offline-verify PASS (${checks.length - skipped.length} checks, ${skipped.length} skipped)`
    : `offline-verify FAIL (${failed.map((c) => c.id).join(", ")})`;
  return { ok, checks, summary };
}

export function formatOfflineVerifyMarkdown(
  report: OfflineVerifyReport,
): string {
  const lines = [
    `# Offline verify`,
    "",
    report.ok ? "**PASS**" : "**FAIL**",
    "",
    `| Check | Result | Detail |`,
    `|---|---|---|`,
  ];
  for (const c of report.checks) {
    const result = c.skipped ? "SKIP" : c.passed ? "PASS" : "FAIL";
    lines.push(`| ${c.name} | ${result} | ${c.detail.replace(/\|/g, "/")} |`);
  }
  lines.push("", report.summary, "");
  return lines.join("\n");
}

export function formatOfflineVerifyJson(report: OfflineVerifyReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
