/**
 * V13-1 Path C — Isolated Full-Repo Snapshot Engine for `--suite real-repo-replay`.
 *
 * Creates a fast temp workspace of the real `projectos/` TypeScript tree
 * (hundreds of sources + real vitest/tsconfig), injects a deterministic bug
 * patch, and exposes helpers used by `materializeFixture` / the grader.
 *
 * node_modules: NEVER relative-symlink into the host tree (breaks bwrap RO
 * binds). We hardlink-copy from a process-local cache that was itself a real
 * `cp -a` of the host node_modules (symlink-free directory entries).
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import {
  REAL_REPO_REPLAY_BUGS,
  REAL_REPO_REPLAY_EXTRA_BUGS,
  isRealRepoReplayTaskId,
  type RealRepoReplayTaskId,
} from "./bugs.js";

const SUITE_DIR = dirname(fileURLToPath(import.meta.url));
const EVALS_DIR = resolve(SUITE_DIR, "../..");
const PROJECTOS_ROOT = resolve(EVALS_DIR, "..");

/** Marker filename written into tasks/fixtures/<id>/. */
export const REAL_REPO_REPLAY_MARKER = ".real-repo-replay.json";

const SNAPSHOT_EXCLUDE_DIRS = new Set([
  ".git",
  "evals",
  "coverage",
  "node_modules",
  "workbench",
  "desktop",
  "dist",
  "eval-output",
]);

/** Process-local caches: shared node_modules hardlink source + per-task baselines. */
let sharedNodeModulesCache: string | null = null;
const baselineCache = new Map<string, string>();
const workspaceMeta = new Map<string, { taskId: RealRepoReplayTaskId; baselineDir: string }>();

export function projectosRootForReplay(): string {
  return PROJECTOS_ROOT;
}

export function isRealRepoReplayFixtureDir(fixtureDir: string): boolean {
  return existsSync(join(fixtureDir, REAL_REPO_REPLAY_MARKER));
}

export function readRealRepoReplayMarker(
  fixtureDir: string,
): { taskId: RealRepoReplayTaskId } | null {
  const markerPath = join(fixtureDir, REAL_REPO_REPLAY_MARKER);
  if (!existsSync(markerPath)) return null;
  const raw = JSON.parse(readFileSync(markerPath, "utf8")) as { taskId?: string };
  if (!raw.taskId || !isRealRepoReplayTaskId(raw.taskId)) return null;
  return { taskId: raw.taskId };
}

function ensureSharedNodeModulesCache(): string {
  if (sharedNodeModulesCache && existsSync(sharedNodeModulesCache)) {
    return sharedNodeModulesCache;
  }
  const hostNm = join(PROJECTOS_ROOT, "node_modules");
  if (!existsSync(hostNm)) {
    throw new Error(
      `real-repo-replay: missing host node_modules at ${hostNm} (run npm install)`,
    );
  }
  const cacheRoot = mkdtempSync(join(tmpdir(), "pos-rrr-nm-"));
  // Real copy (not symlink) so bwrap --ro-bind / hardlink fans stay coherent.
  cpSync(hostNm, join(cacheRoot, "node_modules"), { recursive: true });
  sharedNodeModulesCache = join(cacheRoot, "node_modules");
  return sharedNodeModulesCache;
}

function shouldSkipEntry(name: string): boolean {
  if (SNAPSHOT_EXCLUDE_DIRS.has(name)) return true;
  if (name.startsWith("eval-output")) return true;
  return false;
}

/** Fast source copy of projectos/ excluding heavy / sensitive trees. */
export function copyProjectOsSources(destRoot: string): void {
  mkdirSync(destRoot, { recursive: true });
  const walk = (srcDir: string, destDir: string): void => {
    mkdirSync(destDir, { recursive: true });
    for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
      if (shouldSkipEntry(entry.name)) continue;
      const from = join(srcDir, entry.name);
      const to = join(destDir, entry.name);
      if (entry.isDirectory()) {
        walk(from, to);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        // Copy file bytes; do not preserve dangling relative symlinks into host.
        if (entry.isSymbolicLink()) {
          try {
            cpSync(from, to);
          } catch {
            // Skip unreadable / dangling links.
          }
        } else {
          cpSync(from, to);
        }
      }
    }
  };
  walk(PROJECTOS_ROOT, destRoot);
}

function hardlinkNodeModules(destRoot: string): void {
  const nmCache = ensureSharedNodeModulesCache();
  const destNm = join(destRoot, "node_modules");
  if (existsSync(destNm)) {
    rmSync(destNm, { recursive: true, force: true });
  }
  // Hardlink tree: fast, not a symlink (safe for bwrap extraReadOnlyBinDirs).
  // Hardlink tree (-al): fast, preserves in-tree relative .bin symlinks as
  // symlinks (valid within node_modules), and is NOT a symlink to the host.
  const result = spawnSync("cp", ["-al", nmCache, destNm], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    // Fallback: plain recursive copy if hardlink unsupported.
    cpSync(nmCache, destNm, { recursive: true });
  }
}

function applyPatchToFile(
  absPath: string,
  search: string,
  replacement: string,
  label: string,
): void {
  const before = readFileSync(absPath, "utf8");
  const count = before.split(search).length - 1;
  if (count !== 1) {
    throw new Error(
      `real-repo-replay patch ${label} expected 1 match in ${absPath}, got ${count}`,
    );
  }
  writeFileSync(absPath, before.replace(search, replacement), "utf8");
}

export function applyBugInjection(
  workspaceRoot: string,
  taskId: RealRepoReplayTaskId,
): string[] {
  const bug = REAL_REPO_REPLAY_BUGS[taskId];
  const target = join(workspaceRoot, bug.targetPath);
  if (!existsSync(target)) {
    throw new Error(`real-repo-replay missing target ${bug.targetPath}`);
  }
  applyPatchToFile(target, bug.search, bug.replacement, `${taskId}:primary`);
  const touched = [bug.targetPath];
  for (const [index, extra] of (REAL_REPO_REPLAY_EXTRA_BUGS[taskId] ?? []).entries()) {
    applyPatchToFile(
      target,
      extra.search,
      extra.replacement,
      `${taskId}:extra${index}`,
    );
  }
  return touched;
}

function focusedTsconfig(taskId: RealRepoReplayTaskId): Record<string, unknown> {
  const bug = REAL_REPO_REPLAY_BUGS[taskId];
  // Relax exactOptionalPropertyTypes for the grade project only: the live
  // projectos tree currently has unrelated EOPT errors on import edges
  // (e.g. os-sandbox-wrapper) that would false-fail every module that pulls
  // them in. Behavioral vitest remains the correctness bar.
  return {
    extends: "./tsconfig.projectos.json",
    compilerOptions: {
      exactOptionalPropertyTypes: false,
      noUnusedLocals: false,
      noUnusedParameters: false,
    },
    include: [...bug.typecheckInclude],
    exclude: [
      "node_modules",
      "dist",
      "workbench",
      "desktop",
      "validation",
      "e2e",
      "evals",
      "coverage",
      "**/*.test.ts",
    ],
  };
}

/**
 * Keep hundreds of real sources for blind discovery, but make the snapshot's
 * default `tsconfig.json` / verifier test entry focused so post-edit
 * DiffVerifier does not run the entire projectos suite (CI timeout).
 */
function writeGradeTsconfig(
  workspaceRoot: string,
  taskId: RealRepoReplayTaskId,
): string {
  const original = join(workspaceRoot, "tsconfig.json");
  const preserved = join(workspaceRoot, "tsconfig.projectos.json");
  if (existsSync(original) && !existsSync(preserved)) {
    writeFileSync(preserved, readFileSync(original, "utf8"), "utf8");
  }
  const config = focusedTsconfig(taskId);
  const body = `${JSON.stringify(config, null, 2)}\n`;
  writeFileSync(join(workspaceRoot, "tsconfig.real-repo-replay.json"), body, "utf8");
  // Post-edit verifier always typechecks `tsconfig.json` when present.
  writeFileSync(original, body, "utf8");
  return "tsconfig.real-repo-replay.json";
}

/**
 * DiffVerifier auto-detects `test.mjs` before falling through to a full
 * `vitest run`. Point that entry at the task's real module suite.
 */
function writeVerifierTestShim(
  workspaceRoot: string,
  taskId: RealRepoReplayTaskId,
): void {
  const bug = REAL_REPO_REPLAY_BUGS[taskId];
  const filesLiteral = JSON.stringify([...bug.testFiles]);
  const source = `import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const vitest = require.resolve("vitest/vitest.mjs");
const result = spawnSync(
  process.execPath,
  [vitest, "run", ...${filesLiteral}, "--maxWorkers=1", "--minWorkers=1"],
  { stdio: "inherit", env: process.env },
);
process.exit(result.status ?? 1);
`;
  writeFileSync(join(workspaceRoot, "test.mjs"), source, "utf8");
}

/**
 * Build (or reuse) the buggy full-repo baseline for a task.
 * Creation target: <2s on a warm host (source copy + hardlinked node_modules).
 */
export function ensureRealRepoReplayBaseline(
  taskId: RealRepoReplayTaskId,
): string {
  const cached = baselineCache.get(taskId);
  if (cached && existsSync(cached)) return cached;

  const started = Date.now();
  // Path must include "projectos" so resolveProjectOsPackageRoot() still works
  // inside the snapshot (sandbox-toolchain tests assert that).
  const baselineDir = mkdtempSync(
    join(tmpdir(), `pos-rrr-base-projectos-${taskId}-`),
  );
  copyProjectOsSources(baselineDir);
  hardlinkNodeModules(baselineDir);
  applyBugInjection(baselineDir, taskId);
  writeGradeTsconfig(baselineDir, taskId);
  writeVerifierTestShim(baselineDir, taskId);

  const elapsed = Date.now() - started;
  if (elapsed > 2_500) {
    console.warn(
      `[real-repo-replay] baseline ${taskId} took ${elapsed}ms (budget ~2000ms)`,
    );
  }

  baselineCache.set(taskId, baselineDir);
  return baselineDir;
}

/**
 * Materialize an isolated buggy workspace for one task (fixture replacement).
 */
export function materializeRealRepoReplayWorkspace(taskId: RealRepoReplayTaskId): {
  workspaceDir: string;
  baselineDir: string;
  dispose: () => void;
} {
  const baselineDir = ensureRealRepoReplayBaseline(taskId);
  const workspaceDir = mkdtempSync(
    join(tmpdir(), `pos-rrr-ws-projectos-${taskId}-`),
  );
  // Clone baseline: sources via cp, node_modules via hardlink from baseline.
  const walkCopy = (src: string, dest: string): void => {
    mkdirSync(dest, { recursive: true });
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      const from = join(src, entry.name);
      const to = join(dest, entry.name);
      if (entry.name === "node_modules") {
        const hl = spawnSync("cp", ["-al", from, to], { encoding: "utf8" });
        if (hl.status !== 0) cpSync(from, to, { recursive: true });
        continue;
      }
      if (entry.isDirectory()) {
        walkCopy(from, to);
      } else if (entry.isFile()) {
        cpSync(from, to);
      }
    }
  };
  walkCopy(baselineDir, workspaceDir);

  workspaceMeta.set(workspaceDir, { taskId, baselineDir });

  return {
    workspaceDir,
    baselineDir,
    dispose: () => {
      workspaceMeta.delete(workspaceDir);
      rmSync(workspaceDir, { recursive: true, force: true });
    },
  };
}

/** Diff workspace against the buggy baseline (for minChangedPaths grading). */
export function diffRealRepoReplayChangedPaths(
  workspaceDir: string,
  taskId: RealRepoReplayTaskId,
): string[] {
  const baselineDir =
    workspaceMeta.get(workspaceDir)?.baselineDir ??
    ensureRealRepoReplayBaseline(taskId);

  const listFiles = (root: string): string[] => {
    const out: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        const abs = join(dir, entry.name);
        if (entry.isDirectory()) walk(abs);
        else if (entry.isFile()) {
          out.push(relative(root, abs).split(sep).join("/"));
        }
      }
    };
    walk(root);
    return out.sort();
  };

  const beforeFiles = new Set(listFiles(baselineDir));
  const afterFiles = listFiles(workspaceDir);
  const changed: string[] = [];

  for (const rel of afterFiles) {
    const before = beforeFiles.has(rel)
      ? readFileSync(join(baselineDir, rel), "utf8")
      : null;
    const after = readFileSync(join(workspaceDir, rel), "utf8");
    if (before === null || before !== after) changed.push(rel);
  }
  for (const rel of beforeFiles) {
    if (!existsSync(join(workspaceDir, rel))) changed.push(rel);
  }
  return [...new Set(changed)].sort();
}

/** Vitest + focused tsc command specs for a task. */
export function gradingCommandsForTask(taskId: RealRepoReplayTaskId): {
  testArgs: string[];
  typecheckArgs: string[];
} {
  const bug = REAL_REPO_REPLAY_BUGS[taskId];
  return {
    testArgs: [
      "node_modules/vitest/vitest.mjs",
      "run",
      ...bug.testFiles,
      "--maxWorkers=1",
      "--minWorkers=1",
    ],
    typecheckArgs: ["--noEmit", "-p", "tsconfig.real-repo-replay.json"],
  };
}

export function countSnapshotTsSources(root: string): number {
  let n = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === ".git" ||
        entry.name === "evals"
      ) {
        continue;
      }
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile() && entry.name.endsWith(".ts")) n += 1;
    }
  };
  walk(root);
  return n;
}

/** Gold file relative paths for the expected/ overlay. */
export function goldPathsForTask(taskId: RealRepoReplayTaskId): string[] {
  return [REAL_REPO_REPLAY_BUGS[taskId].targetPath];
}

export function readCleanGoldContent(relPath: string): string {
  const abs = resolve(PROJECTOS_ROOT, relPath);
  if (!abs.startsWith(PROJECTOS_ROOT + sep) && abs !== PROJECTOS_ROOT) {
    throw new Error(`gold path escapes projectos: ${relPath}`);
  }
  return readFileSync(abs, "utf8");
}

/** Quick sanity: inject bug, confirm vitest fails, apply gold, confirm passes. */
export function smokeBehavioralGrade(taskId: RealRepoReplayTaskId): {
  unpatchedFailed: boolean;
  patchedPassed: boolean;
  detail: string;
} {
  const { workspaceDir, dispose } = materializeRealRepoReplayWorkspace(taskId);
  try {
    const cmds = gradingCommandsForTask(taskId);
    const unpatched = spawnSync(process.execPath, cmds.testArgs, {
      cwd: workspaceDir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, CI: "1" },
    });
    const unpatchedFailed = unpatched.status !== 0;

    for (const rel of goldPathsForTask(taskId)) {
      writeFileSync(join(workspaceDir, rel), readCleanGoldContent(rel), "utf8");
    }

    const patched = spawnSync(process.execPath, cmds.testArgs, {
      cwd: workspaceDir,
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, CI: "1" },
    });
    const patchedPassed = patched.status === 0;

    const detail = [
      `unpatched exit=${unpatched.status}`,
      `patched exit=${patched.status}`,
      (unpatched.stderr || unpatched.stdout || "").slice(0, 400),
      (patched.stderr || patched.stdout || "").slice(0, 400),
    ].join("\n");

    return { unpatchedFailed, patchedPassed, detail };
  } finally {
    dispose();
  }
}
