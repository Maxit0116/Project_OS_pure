/**
 * X2-D — Multi-language real commit-replay benchmark runner.
 *
 * Materializes a two-commit mini-repo (parent = buggy sources, fix = corrected
 * sources + verification tests), then reverts production files to the parent
 * while keeping the fix commit's tests. Agents are graded by re-running the
 * fixture verify command. Missing language toolchains skip gracefully.
 */

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";

import {
  getCommitReplayFixture,
  MULTI_LANG_COMMIT_REPLAY_FIXTURES,
} from "./fixtures/index.js";
import type {
  CommitReplayAgentRunner,
  CommitReplayFixtureDefinition,
  CommitReplayGradeResult,
  CommitReplayMaterializeResult,
  CommitReplaySuiteResult,
  CommitReplayVerifyResult,
} from "./types.js";

export { MULTI_LANG_COMMIT_REPLAY_FIXTURES, getCommitReplayFixture };

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "x2d-commit-replay",
  GIT_AUTHOR_EMAIL: "x2d@test.local",
  GIT_COMMITTER_NAME: "x2d-commit-replay",
  GIT_COMMITTER_EMAIL: "x2d@test.local",
};

function git(
  cwd: string,
  args: string[],
  options?: { input?: string },
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: GIT_ENV,
    input: options?.input,
    stdio: ["pipe", "pipe", "pipe"],
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [relPath, contents] of Object.entries(files)) {
    const absolute = join(root, relPath);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents, "utf8");
  }
}

function clearWorkspaceFiles(root: string): void {
  // Remove tracked/untracked files but keep .git.
  const listing = spawnSync(
    "bash",
    ["-lc", `find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +`],
    { cwd: root, encoding: "utf8" },
  );
  if ((listing.status ?? 1) !== 0) {
    throw new Error(`failed to clear workspace: ${listing.stderr}`);
  }
}

function pathMatchesGlob(path: string, glob: string): boolean {
  const normalized = path.replace(/\\/gu, "/");
  const pattern = glob.replace(/\\/gu, "/");
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  }
  if (pattern.startsWith("**/")) {
    const suffix = pattern.slice(3);
    if (suffix.includes("*")) {
      const re = new RegExp(
        `^.*${suffix.replace(/\./gu, "\\.").replace(/\*/gu, "[^/]*")}$`,
        "u",
      );
      return re.test(normalized);
    }
    return normalized === suffix || normalized.endsWith(`/${suffix}`);
  }
  if (pattern.includes("*")) {
    const re = new RegExp(
      `^${pattern.replace(/\./gu, "\\.").replace(/\*\*/gu, ".*").replace(/\*/gu, "[^/]*")}$`,
      "u",
    );
    return re.test(normalized);
  }
  return normalized === pattern;
}

export function isTestPath(
  relPath: string,
  testPathGlobs: readonly string[],
): boolean {
  return testPathGlobs.some((glob) => pathMatchesGlob(relPath, glob));
}

export function whichBinary(binary: string): string | null {
  if (binary.includes("/") || binary.includes("\\")) {
    return existsSync(binary) ? binary : null;
  }
  const result = spawnSync("bash", ["-lc", `command -v ${JSON.stringify(binary)}`], {
    encoding: "utf8",
  });
  const path = (result.stdout ?? "").trim();
  return result.status === 0 && path ? path : null;
}

export function missingBinaries(required: readonly string[]): string[] {
  return required.filter((binary) => whichBinary(binary) === null);
}

function buildReplayFiles(
  fixture: CommitReplayFixtureDefinition,
): Record<string, string> {
  const out: Record<string, string> = { ...fixture.parentFiles };
  for (const [path, contents] of Object.entries(fixture.fixFiles)) {
    if (isTestPath(path, fixture.testPathGlobs)) {
      out[path] = contents;
    }
  }
  // Ensure parent sources win for non-test paths even if fixFiles overwrote via spread mistakes.
  for (const [path, contents] of Object.entries(fixture.parentFiles)) {
    if (!isTestPath(path, fixture.testPathGlobs)) {
      out[path] = contents;
    }
  }
  return out;
}

export function materializeCommitReplayFixture(
  fixtureOrId: string | CommitReplayFixtureDefinition,
  options?: { parentDir?: string },
): CommitReplayMaterializeResult {
  const fixture =
    typeof fixtureOrId === "string"
      ? getCommitReplayFixture(fixtureOrId)
      : fixtureOrId;
  if (!fixture) {
    throw new Error(`unknown commit-replay fixture: ${String(fixtureOrId)}`);
  }

  const workspaceDir = mkdtempSync(
    join(options?.parentDir ?? tmpdir(), `pos-x2d-${fixture.id}-`),
  );

  const dispose = (): void => {
    try {
      rmSync(workspaceDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  try {
    const init = git(workspaceDir, ["init"]);
    if (init.status !== 0) {
      throw new Error(`git init failed: ${init.stderr}`);
    }
    git(workspaceDir, ["config", "user.email", "x2d@test.local"]);
    git(workspaceDir, ["config", "user.name", "x2d-commit-replay"]);

    writeTree(workspaceDir, fixture.parentFiles);
    git(workspaceDir, ["add", "-A"]);
    const parentCommitResult = git(workspaceDir, [
      "commit",
      "-m",
      "parent: buggy sources",
    ]);
    if (parentCommitResult.status !== 0) {
      throw new Error(`parent commit failed: ${parentCommitResult.stderr}`);
    }
    const parentCommit = git(workspaceDir, ["rev-parse", "HEAD"]).stdout.trim();

    clearWorkspaceFiles(workspaceDir);
    writeTree(workspaceDir, fixture.fixFiles);
    git(workspaceDir, ["add", "-A"]);
    const fixCommitResult = git(workspaceDir, [
      "commit",
      "-m",
      "fix: corrected sources + verification tests",
    ]);
    if (fixCommitResult.status !== 0) {
      throw new Error(`fix commit failed: ${fixCommitResult.stderr}`);
    }
    const fixCommit = git(workspaceDir, ["rev-parse", "HEAD"]).stdout.trim();

    // Replay setup: parent sources + fix tests.
    clearWorkspaceFiles(workspaceDir);
    writeTree(workspaceDir, buildReplayFiles(fixture));
    git(workspaceDir, ["add", "-A"]);
    // Keep a dirty or committed replay state — commit for stable HEAD identity.
    const replayCommit = git(workspaceDir, [
      "commit",
      "--allow-empty",
      "-m",
      "replay: parent sources + fix tests",
    ]);
    if (replayCommit.status !== 0) {
      throw new Error(`replay commit failed: ${replayCommit.stderr}`);
    }
    const replayHead = git(workspaceDir, ["rev-parse", "HEAD"]).stdout.trim();

    return {
      fixtureId: fixture.id,
      workspaceDir,
      parentCommit,
      fixCommit,
      replayHead,
      language: fixture.language,
      prompt: fixture.prompt,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function runFixtureVerify(
  fixture: CommitReplayFixtureDefinition,
  workspaceDir: string,
): CommitReplayVerifyResult {
  const missing = missingBinaries(fixture.requiredBinaries);
  if (missing.length > 0) {
    return {
      ok: false,
      skipped: true,
      skipReason: "missing-binary",
      exitCode: null,
      stdout: "",
      stderr: `missing required binaries: ${missing.join(", ")}`,
      durationMs: 0,
      command: fixture.verify.command,
      args: [...(fixture.verify.args ?? [])],
    };
  }

  const args = [...(fixture.verify.args ?? [])];
  const timeoutMs = fixture.verify.timeoutMs ?? 60_000;
  const started = Date.now();
  const result = spawnSync(fixture.verify.command, args, {
    cwd: workspaceDir,
    encoding: "utf8",
    env: process.env,
    timeout: timeoutMs,
  });
  const durationMs = Date.now() - started;
  const exitCode =
    result.status === null || result.status === undefined ? null : result.status;
  return {
    ok: exitCode === 0,
    skipped: false,
    exitCode,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    durationMs,
    command: fixture.verify.command,
    args,
  };
}

function listChangedPaths(workspaceDir: string, baselineCommit: string): string[] {
  const diff = git(workspaceDir, ["diff", "--name-only", baselineCommit]);
  const untracked = git(workspaceDir, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);
  const paths = new Set<string>();
  for (const line of `${diff.stdout}\n${untracked.stdout}`.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) paths.add(trimmed.replace(/\\/gu, "/"));
  }
  return [...paths].sort();
}

export function createGoldPatchRunner(): CommitReplayAgentRunner {
  return {
    id: "gold-patch",
    async runTask(ctx) {
      const started = Date.now();
      const fixture = getCommitReplayFixture(ctx.fixture.id);
      if (!fixture) {
        return {
          fixtureId: ctx.fixture.id,
          durationMs: Date.now() - started,
          filesWritten: [],
          error: `unknown fixture ${ctx.fixture.id}`,
        };
      }
      const written: string[] = [];
      for (const [relPath, contents] of Object.entries(fixture.fixFiles)) {
        if (isTestPath(relPath, fixture.testPathGlobs)) continue;
        const absolute = join(ctx.workspaceDir, relPath);
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, contents, "utf8");
        written.push(relPath);
      }
      return {
        fixtureId: ctx.fixture.id,
        durationMs: Math.max(1, Date.now() - started),
        filesWritten: written,
        notes: "applied gold non-test overlay from fix commit",
      };
    },
  };
}

export function createNoopRunner(): CommitReplayAgentRunner {
  return {
    id: "noop",
    async runTask(ctx) {
      return {
        fixtureId: ctx.fixture.id,
        durationMs: 1,
        filesWritten: [],
        notes: "noop — left replay workspace unchanged",
      };
    },
  };
}

export async function gradeCommitReplayTask(input: {
  fixture: CommitReplayFixtureDefinition;
  workspaceDir: string;
  replayHead: string;
  runner: CommitReplayAgentRunner;
  signal?: AbortSignal;
}): Promise<CommitReplayGradeResult> {
  const baseline = runFixtureVerify(input.fixture, input.workspaceDir);
  if (baseline.skipped) {
    return {
      fixtureId: input.fixture.id,
      language: input.fixture.language,
      passed: false,
      skipped: true,
      ...(baseline.skipReason !== undefined
        ? { skipReason: baseline.skipReason }
        : {}),
      reasons: [baseline.stderr || "verification skipped"],
      verify: baseline,
      baselineFailed: false,
      trace: {
        fixtureId: input.fixture.id,
        durationMs: 0,
        filesWritten: [],
        notes: "skipped before agent run",
      },
    };
  }

  const baselineFailed = !baseline.ok;
  const trace = await input.runner.runTask({
    fixture: input.fixture,
    workspaceDir: input.workspaceDir,
    prompt: input.fixture.prompt,
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });

  const reasons: string[] = [];
  if (!baselineFailed) {
    reasons.push("baseline verification unexpectedly passed on buggy replay tree");
  }

  const mustNotTouch = input.fixture.mustNotTouchPaths ?? [];
  if (mustNotTouch.length > 0) {
    const changed = listChangedPaths(input.workspaceDir, input.replayHead);
    for (const path of mustNotTouch) {
      if (changed.includes(path)) {
        reasons.push(`mustNotTouchPaths violated: ${path}`);
      }
    }
  }

  const verify = runFixtureVerify(input.fixture, input.workspaceDir);
  if (verify.skipped) {
    return {
      fixtureId: input.fixture.id,
      language: input.fixture.language,
      passed: false,
      skipped: true,
      ...(verify.skipReason !== undefined ? { skipReason: verify.skipReason } : {}),
      reasons: [verify.stderr || "verification skipped after agent"],
      verify,
      baselineFailed,
      trace,
    };
  }
  if (!verify.ok) {
    reasons.push(
      `verification failed (exit ${verify.exitCode}): ${(verify.stderr || verify.stdout).trim().slice(0, 500)}`,
    );
  }
  if (trace.error) {
    reasons.push(`agent error: ${trace.error}`);
  }
  if (trace.timedOut) {
    reasons.push("agent timed out");
  }

  return {
    fixtureId: input.fixture.id,
    language: input.fixture.language,
    passed: reasons.length === 0 && verify.ok && baselineFailed,
    skipped: false,
    reasons,
    verify,
    baselineFailed,
    trace,
  };
}

export async function runCommitReplaySuite(input: {
  runner: CommitReplayAgentRunner;
  fixtures?: readonly CommitReplayFixtureDefinition[];
  signal?: AbortSignal;
}): Promise<CommitReplaySuiteResult> {
  const fixtures = input.fixtures ?? MULTI_LANG_COMMIT_REPLAY_FIXTURES;
  const grades: CommitReplayGradeResult[] = [];

  for (const fixture of fixtures) {
    if (input.signal?.aborted) {
      throw new Error("commit-replay suite aborted");
    }
    const missing = missingBinaries(fixture.requiredBinaries);
    if (missing.length > 0) {
      grades.push({
        fixtureId: fixture.id,
        language: fixture.language,
        passed: false,
        skipped: true,
        skipReason: "missing-binary",
        reasons: [`missing required binaries: ${missing.join(", ")}`],
        verify: {
          ok: false,
          skipped: true,
          skipReason: "missing-binary",
          exitCode: null,
          stdout: "",
          stderr: `missing required binaries: ${missing.join(", ")}`,
          durationMs: 0,
          command: fixture.verify.command,
          args: [...(fixture.verify.args ?? [])],
        },
        baselineFailed: false,
        trace: {
          fixtureId: fixture.id,
          durationMs: 0,
          filesWritten: [],
          notes: "skipped — missing binary",
        },
      });
      continue;
    }

    let materialize: CommitReplayMaterializeResult | undefined;
    try {
      materialize = materializeCommitReplayFixture(fixture);
      const grade = await gradeCommitReplayTask({
        fixture,
        workspaceDir: materialize.workspaceDir,
        replayHead: materialize.replayHead,
        runner: input.runner,
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      });
      grades.push(grade);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      grades.push({
        fixtureId: fixture.id,
        language: fixture.language,
        passed: false,
        skipped: true,
        skipReason: "materialize-failed",
        reasons: [message],
        verify: {
          ok: false,
          skipped: true,
          skipReason: "materialize-failed",
          exitCode: null,
          stdout: "",
          stderr: message,
          durationMs: 0,
          command: fixture.verify.command,
          args: [...(fixture.verify.args ?? [])],
        },
        baselineFailed: false,
        trace: {
          fixtureId: fixture.id,
          durationMs: 0,
          filesWritten: [],
          error: message,
        },
      });
    } finally {
      materialize?.dispose();
    }
  }

  return {
    runnerId: input.runner.id,
    grades,
    passed: grades.filter((grade) => grade.passed).length,
    failed: grades.filter((grade) => !grade.passed && !grade.skipped).length,
    skipped: grades.filter((grade) => grade.skipped).length,
  };
}

export function readWorkspaceFile(workspaceDir: string, relPath: string): string {
  return readFileSync(resolve(workspaceDir, relPath), "utf8");
}

export function workspaceRelative(workspaceDir: string, absolutePath: string): string {
  return relative(workspaceDir, absolutePath).split(sep).join("/");
}
