import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  diffRealRepoReplayChangedPaths,
  isRealRepoReplayFixtureDir,
  materializeRealRepoReplayWorkspace,
  readRealRepoReplayMarker,
} from "./suites/real-repo-replay/snapshot-engine.js";

/**
 * V25: Initialize a clean local git repo inside a materialized eval workspace
 * so Path C dead-end rollback / `git write-tree` / `git status` work identically
 * to production repos. No-ops when `.git` already exists.
 */
export function ensureFixtureGitRepo(workspaceDir: string): void {
  const root = resolve(workspaceDir);
  if (!existsSync(root)) {
    throw new Error(`ensureFixtureGitRepo: missing workspace ${root}`);
  }
  if (existsSync(join(root, ".git"))) return;

  const run = (args: string[]): void => {
    const result = spawnSync("git", args, {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Project OS Eval",
        GIT_AUTHOR_EMAIL: "eval@projectos.local",
        GIT_COMMITTER_NAME: "Project OS Eval",
        GIT_COMMITTER_EMAIL: "eval@projectos.local",
      },
    });
    if (result.status !== 0 || result.error) {
      throw new Error(
        `ensureFixtureGitRepo git ${args.join(" ")} failed: ` +
          `${result.stderr || result.error?.message || "unknown"}`,
      );
    }
  };

  run(["init"]);
  run(["config", "user.email", "eval@projectos.local"]);
  run(["config", "user.name", "Project OS Eval"]);
  run(["add", "-A"]);
  // Empty fixtures still get an empty commit so HEAD exists for write-tree.
  run(["commit", "--allow-empty", "-m", "init fixture"]);
}

const EVALS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)));

export function evalsRootDir(): string {
  return EVALS_ROOT;
}

export function fixtureDirFor(fixtureId: string): string {
  return join(EVALS_ROOT, "tasks", "fixtures", fixtureId);
}

export function expectedDirFor(expectedId: string): string {
  return join(EVALS_ROOT, "tasks", "expected", expectedId);
}

/** Recursively list relative file paths under `root` (files only). */
export function listFilesRecursive(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        out.push(relative(root, abs).split(sep).join("/"));
      }
    }
  };
  walk(root);
  return out.sort();
}

export function readWorkspaceFile(workspaceDir: string, relPath: string): string | null {
  const abs = resolve(workspaceDir, relPath);
  if (!abs.startsWith(resolve(workspaceDir) + sep) && abs !== resolve(workspaceDir)) {
    throw new Error(`Path escapes workspace: ${relPath}`);
  }
  if (!existsSync(abs) || !statSync(abs).isFile()) return null;
  return readFileSync(abs, "utf8");
}

export function writeWorkspaceFile(workspaceDir: string, relPath: string, content: string): void {
  const abs = resolve(workspaceDir, relPath);
  if (!abs.startsWith(resolve(workspaceDir) + sep) && abs !== resolve(workspaceDir)) {
    throw new Error(`Path escapes workspace: ${relPath}`);
  }
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

/**
 * Copy fixture into a unique temp workspace. Caller should dispose when done.
 *
 * V13-1: fixtures that contain `.real-repo-replay.json` are expanded into an
 * isolated full-repo snapshot of `projectos/` with deterministic bug injection
 * (see `suites/real-repo-replay/snapshot-engine.ts`).
 */
export function materializeFixture(fixtureId: string): {
  workspaceDir: string;
  dispose: () => void;
} {
  const src = fixtureDirFor(fixtureId);
  if (!existsSync(src)) {
    throw new Error(`Missing fixture directory: ${src}`);
  }
  if (isRealRepoReplayFixtureDir(src)) {
    const marker = readRealRepoReplayMarker(src);
    if (!marker) {
      throw new Error(`Invalid real-repo-replay marker in ${src}`);
    }
    const snap = materializeRealRepoReplayWorkspace(marker.taskId);
    // Real-repo-replay snapshots intentionally exclude `.git`; init one so
    // dead-end rollback uses the git backend inside the eval sandbox.
    ensureFixtureGitRepo(snap.workspaceDir);
    return { workspaceDir: snap.workspaceDir, dispose: snap.dispose };
  }
  const workspaceDir = mkdtempSync(join(tmpdir(), `projectos-eval-${fixtureId}-`));
  cpSync(src, workspaceDir, { recursive: true });
  ensureFixtureGitRepo(workspaceDir);
  return {
    workspaceDir,
    dispose: () => {
      rmSync(workspaceDir, { recursive: true, force: true });
    },
  };
}

/** Apply every file from `expected/` onto the workspace (mock-reference helper). */
export function applyExpectedOverlay(workspaceDir: string, expectedId: string): string[] {
  const src = expectedDirFor(expectedId);
  if (!existsSync(src)) {
    throw new Error(`Missing expected directory: ${src}`);
  }
  const written: string[] = [];
  for (const rel of listFilesRecursive(src)) {
    const content = readFileSync(join(src, rel), "utf8");
    writeWorkspaceFile(workspaceDir, rel, content);
    written.push(rel);
  }
  return written;
}

/** Diff workspace vs original fixture; returns changed relative paths. */
export function diffChangedPaths(workspaceDir: string, fixtureId: string): string[] {
  const fixtureRoot = fixtureDirFor(fixtureId);
  if (isRealRepoReplayFixtureDir(fixtureRoot)) {
    const marker = readRealRepoReplayMarker(fixtureRoot);
    if (!marker) {
      throw new Error(`Invalid real-repo-replay marker in ${fixtureRoot}`);
    }
    return diffRealRepoReplayChangedPaths(workspaceDir, marker.taskId);
  }
  const fixtureFiles = new Set(listFilesRecursive(fixtureRoot));
  const workspaceFiles = listFilesRecursive(workspaceDir);
  const changed: string[] = [];

  for (const rel of workspaceFiles) {
    const before = fixtureFiles.has(rel)
      ? readFileSync(join(fixtureRoot, rel), "utf8")
      : null;
    const after = readFileSync(join(workspaceDir, rel), "utf8");
    if (before === null || before !== after) {
      changed.push(rel);
    }
  }
  for (const rel of fixtureFiles) {
    if (!existsSync(join(workspaceDir, rel))) {
      changed.push(rel);
    }
  }
  return [...new Set(changed)].sort();
}
