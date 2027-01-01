/**
 * Milestone X10-C (#6) — Worktree Incremental Build/Test Cache Sharing.
 *
 * Wires language toolchain cache env vars (Go / Cargo / pytest / TypeScript /
 * npm) so parallel git worktrees can share a host cache root under a
 * per-repo namespace — without ever planting symlinks that break
 * `linux-bwrap` sandboxing (`--tmpfs` / bind mounts refuse symlink targets).
 *
 * Safety model:
 *   - All cache paths are real directories created with `mkdirSync` (no symlinks).
 *   - Path chains are verified with `lstat` so a symlink anywhere in the
 *     ancestry is rejected / rewritten under an isolated fallback root.
 *   - Shared writable mode uses per-tool lock files when available
 *     (`GOFLAGS=-modcacherw` style is out of scope; we only isolate env).
 *   - When the shared root is not writable or fails the bwrap-safety check,
 *     fall back to a per-worktree isolated root (still real dirs, never links).
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type WorktreeCacheMode =
  | "shared-rw"
  | "shared-ro"
  | "isolated"
  | "fallback-isolated";

export interface WorktreeCacheSharingInput {
  /** Absolute or relative git repo / primary checkout root. */
  repoRoot: string;
  /** Stable worktree / attempt id used for isolated fallback namespaces. */
  worktreeId?: string;
  /**
   * Host cache root. Defaults to `$PROJECTOS_WORKTREE_CACHE_ROOT` or
   * `~/.cache/projectos/worktree-caches`.
   */
  hostCacheRoot?: string;
  /**
   * Preferred mode. `shared-ro` points env at the shared tree but marks
   * tools that honor a RO hint (npm cache prefer-offline). When the shared
   * root fails safety/writability checks, mode becomes `fallback-isolated`.
   */
  preferredMode?: Exclude<WorktreeCacheMode, "fallback-isolated">;
  /** Optional base env to clone (defaults to `process.env`). */
  baseEnv?: NodeJS.ProcessEnv;
  /** Create missing directories (default true). */
  createDirs?: boolean;
  /** Override home dir (tests). */
  homeDir?: string;
}

export interface WorktreeCachePaths {
  root: string;
  repoNamespace: string;
  goCache: string;
  cargoTargetDir: string;
  pytestCacheDir: string;
  tsBuildInfoDir: string;
  /** Explicit `.tsbuildinfo` file path (TSBUILDINFO). */
  tsBuildInfo: string;
  npmCache: string;
}

export interface WorktreeCacheEnvResult {
  mode: WorktreeCacheMode;
  /** Absolute paths actually selected (never symlinks). */
  paths: WorktreeCachePaths;
  /** Env vars safe to merge into a sandboxed spawn. */
  env: Record<string, string>;
  /** Always false — this module never creates or relies on symlinks. */
  usedSymlinks: false;
  /** True when every selected path passes {@link isBwrapSafeCachePath}. */
  bwrapSafe: boolean;
  /** Human-readable reason when falling back or rejecting shared mode. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// Path safety (bwrap)
// ---------------------------------------------------------------------------

/**
 * Return true iff every *existing* ancestor of `path` is a real directory
 * (never a symlink). When `allowMissingLeaf` is true, missing path segments
 * (leaf and intermediates) are allowed so the caller can
 * `mkdirSync(..., { recursive: true })` under a real ancestor.
 */
export function isBwrapSafeCachePath(
  path: string,
  options: { allowMissingLeaf?: boolean } = {},
): boolean {
  const absolute = resolve(path);
  if (!isAbsolute(absolute)) return false;

  let current = absolute;
  const chain: string[] = [];
  for (;;) {
    chain.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  // Walk root → leaf. Existing nodes must be real dirs (or a real leaf file);
  // missing nodes are OK only when allowMissingLeaf is set (mkdir target).
  let seenMissing = false;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const segment = chain[i]!;
    if (!existsSync(segment)) {
      if (!options.allowMissingLeaf) return false;
      seenMissing = true;
      continue;
    }
    if (seenMissing) {
      // An existing node appeared below a missing ancestor — inconsistent FS
      // view; treat as unsafe rather than guessing.
      return false;
    }
    try {
      const st = lstatSync(segment);
      if (st.isSymbolicLink()) return false;
      // Non-leaf existing nodes must be directories.
      if (i !== 0 && !st.isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Ensure a real directory exists at `path`. Refuses to create through or
 * replace a symlink. Returns false when the path is unsafe.
 */
export function ensureRealCacheDir(path: string): boolean {
  const absolute = resolve(path);
  if (existsSync(absolute)) {
    try {
      const st = lstatSync(absolute);
      if (st.isSymbolicLink()) return false;
      if (!st.isDirectory()) return false;
      return isBwrapSafeCachePath(absolute);
    } catch {
      return false;
    }
  }
  if (!isBwrapSafeCachePath(absolute, { allowMissingLeaf: true })) {
    return false;
  }
  try {
    mkdirSync(absolute, { recursive: true });
  } catch {
    return false;
  }
  // Re-check after create (TOCTOU + weird FS).
  return isBwrapSafeCachePath(absolute);
}

function defaultHostCacheRoot(homeDir: string): string {
  const fromEnv = process.env.PROJECTOS_WORKTREE_CACHE_ROOT?.trim();
  if (fromEnv) return resolve(fromEnv);
  return join(homeDir, ".cache", "projectos", "worktree-caches");
}

/**
 * Stable per-repo namespace: basename + short sha of the absolute root so
 * similarly named repos do not collide.
 */
export function repoCacheNamespace(repoRoot: string): string {
  const absolute = resolve(repoRoot);
  let real = absolute;
  try {
    if (existsSync(absolute)) real = realpathSync(absolute);
  } catch {
    // keep absolute
  }
  const hash = createHash("sha256").update(real).digest("hex").slice(0, 12);
  const base = basename(real).replace(/[^a-zA-Z0-9._-]+/gu, "_") || "repo";
  return `${base}-${hash}`;
}

function buildPaths(root: string, repoNamespace: string): WorktreeCachePaths {
  const nsRoot = join(root, repoNamespace);
  const tsBuildInfoDir = join(nsRoot, "tsbuildinfo");
  return {
    root: nsRoot,
    repoNamespace,
    goCache: join(nsRoot, "go-build"),
    cargoTargetDir: join(nsRoot, "cargo-target"),
    pytestCacheDir: join(nsRoot, "pytest"),
    tsBuildInfoDir,
    tsBuildInfo: join(tsBuildInfoDir, "incremental.tsbuildinfo"),
    npmCache: join(nsRoot, "npm"),
  };
}

function dirWritable(path: string): boolean {
  const probe = join(path, `.projectos-cache-write-${process.pid}`);
  try {
    writeFileSync(probe, "ok", { flag: "w" });
    // Best-effort cleanup; ignore failures.
    try {
      unlinkSync(probe);
    } catch {
      // ignore
    }
    return true;
  } catch {
    return false;
  }
}

function ensureAllDirs(paths: WorktreeCachePaths): boolean {
  const dirs = [
    paths.root,
    paths.goCache,
    paths.cargoTargetDir,
    paths.pytestCacheDir,
    paths.tsBuildInfoDir,
    paths.npmCache,
  ];
  for (const dir of dirs) {
    if (!ensureRealCacheDir(dir)) return false;
  }
  return true;
}

function envFromPaths(
  paths: WorktreeCachePaths,
  mode: WorktreeCacheMode,
  baseEnv: NodeJS.ProcessEnv,
): Record<string, string> {
  const env: Record<string, string> = {};
  // Copy only string values from base so callers can spread into spawn env.
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === "string") env[key] = value;
  }

  env.GOCACHE = paths.goCache;
  env.CARGO_TARGET_DIR = paths.cargoTargetDir;
  env.PYTEST_CACHE_DIR = paths.pytestCacheDir;
  env.TSBUILDINFO = paths.tsBuildInfo;
  // TypeScript also honors composite incremental via tsBuildInfoFile in
  // config; exposing the directory helps harness wrappers.
  env.PROJECTOS_TSBUILDINFO_DIR = paths.tsBuildInfoDir;
  env.npm_config_cache = paths.npmCache;
  // npm_config_* is the canonical spawn-time override; also set NPM_CONFIG_CACHE
  // for tools that only read the uppercase form.
  env.NPM_CONFIG_CACHE = paths.npmCache;
  env.PROJECTOS_WORKTREE_CACHE_ROOT = paths.root;
  env.PROJECTOS_WORKTREE_CACHE_MODE = mode;

  if (mode === "shared-ro") {
    // Prefer offline / avoid mutating registry metadata aggressively.
    env.npm_config_prefer_offline = "true";
    env.NPM_CONFIG_PREFER_OFFLINE = "true";
  }

  return env;
}

/**
 * Build bwrap-safe cache env for a worktree run.
 *
 * Never returns symlink paths. On shared-root failure, transparently
 * switches to an isolated per-worktree directory under the host root.
 */
export function buildWorktreeCacheEnv(
  input: WorktreeCacheSharingInput,
): WorktreeCacheEnvResult {
  const notes: string[] = [];
  const homeDir = resolve(input.homeDir ?? homedir());
  const hostRoot = resolve(
    input.hostCacheRoot ?? defaultHostCacheRoot(homeDir),
  );
  const preferred = input.preferredMode ?? "shared-rw";
  const createDirs = input.createDirs !== false;
  const repoNamespace = repoCacheNamespace(input.repoRoot);
  const worktreeId = (input.worktreeId ?? `wt_${process.pid}`).replace(
    /[^a-zA-Z0-9._-]+/gu, "_",
  );
  const baseEnv = input.baseEnv ?? process.env;

  const tryShared = (): WorktreeCacheEnvResult | null => {
    if (!createDirs) {
      const paths = buildPaths(hostRoot, repoNamespace);
      const safe =
        isBwrapSafeCachePath(paths.root, { allowMissingLeaf: true }) &&
        [
          paths.goCache,
          paths.cargoTargetDir,
          paths.pytestCacheDir,
          paths.tsBuildInfoDir,
          paths.npmCache,
        ].every((p) => isBwrapSafeCachePath(p, { allowMissingLeaf: true }));
      if (!safe) {
        notes.push("shared_paths_not_bwrap_safe");
        return null;
      }
      const mode: WorktreeCacheMode =
        preferred === "isolated" ? "isolated" : preferred;
      return {
        mode,
        paths,
        env: envFromPaths(paths, mode, baseEnv),
        usedSymlinks: false,
        bwrapSafe: true,
        notes: [...notes],
      };
    }

    if (!ensureRealCacheDir(hostRoot)) {
      notes.push("host_cache_root_unsafe_or_uncreatable");
      return null;
    }
    const paths = buildPaths(hostRoot, repoNamespace);
    if (!ensureAllDirs(paths)) {
      notes.push("shared_namespace_dirs_unsafe_or_uncreatable");
      return null;
    }
    if (preferred === "shared-rw" && !dirWritable(paths.root)) {
      notes.push("shared_namespace_not_writable");
      return null;
    }
    const mode: WorktreeCacheMode =
      preferred === "isolated" ? "isolated" : preferred;
    // Even when preferred is isolated we may still land here if caller
    // passed preferredMode=isolated — handled below.
    if (preferred === "isolated") return null;
    return {
      mode,
      paths,
      env: envFromPaths(paths, mode, baseEnv),
      usedSymlinks: false,
      bwrapSafe: true,
      notes: [...notes],
    };
  };

  const buildIsolated = (asFallback: boolean): WorktreeCacheEnvResult => {
    // Prefer `<host>/_isolated` when the host root itself is bwrap-safe.
    // If the configured host root is a symlink (or otherwise unsafe), park
    // isolated caches under a real temp directory instead — never under a
    // symlink ancestry that would break linux-bwrap binds.
    let isolatedHost = join(hostRoot, "_isolated");
    const hostSafe = isBwrapSafeCachePath(hostRoot, { allowMissingLeaf: true });
    if (!hostSafe) {
      isolatedHost = join(
        tmpdir(),
        "projectos-worktree-caches-isolated",
        repoNamespace,
      );
      notes.push("isolated_host_relocated_off_unsafe_root");
    }
    if (createDirs) {
      if (hostSafe) ensureRealCacheDir(hostRoot);
      ensureRealCacheDir(isolatedHost);
    }
    const paths = buildPaths(isolatedHost, `${repoNamespace}--${worktreeId}`);
    if (createDirs) {
      if (!ensureAllDirs(paths)) {
        notes.push("isolated_dirs_partial_failure");
      }
    }
    const mode: WorktreeCacheMode = asFallback
      ? "fallback-isolated"
      : "isolated";
    const bwrapSafe =
      isBwrapSafeCachePath(paths.root, { allowMissingLeaf: !createDirs }) &&
      [
        paths.goCache,
        paths.cargoTargetDir,
        paths.pytestCacheDir,
        paths.tsBuildInfoDir,
        paths.npmCache,
      ].every((p) =>
        isBwrapSafeCachePath(p, { allowMissingLeaf: !createDirs }),
      );
    if (!bwrapSafe) notes.push("isolated_paths_failed_bwrap_safety");
    return {
      mode,
      paths,
      env: envFromPaths(paths, mode, baseEnv),
      usedSymlinks: false,
      bwrapSafe,
      notes: [...notes],
    };
  };

  if (preferred === "isolated") {
    return buildIsolated(false);
  }

  const shared = tryShared();
  if (shared) return shared;
  notes.push("falling_back_to_isolated");
  return buildIsolated(true);
}

/**
 * List absolute cache directories that a linux-bwrap spawn should `--bind`
 * (RW) or `--ro-bind` (shared-ro). Never includes symlink paths.
 */
export function listWorktreeCacheBindMounts(
  result: WorktreeCacheEnvResult,
): { path: string; writable: boolean }[] {
  const writable = result.mode === "shared-rw" ||
    result.mode === "isolated" ||
    result.mode === "fallback-isolated";
  const paths = [
    result.paths.root,
    result.paths.goCache,
    result.paths.cargoTargetDir,
    result.paths.pytestCacheDir,
    result.paths.tsBuildInfoDir,
    result.paths.npmCache,
  ];
  const seen = new Set<string>();
  const out: { path: string; writable: boolean }[] = [];
  for (const p of paths) {
    const absolute = resolve(p);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    if (!isBwrapSafeCachePath(absolute, { allowMissingLeaf: true })) continue;
    out.push({ path: absolute, writable });
  }
  return out;
}

/** Test helper: assert a path string never uses `..` escape after resolve. */
export function isPathInsideRoot(path: string, root: string): boolean {
  const abs = resolve(path);
  const absRoot = resolve(root);
  return abs === absRoot || abs.startsWith(absRoot + sep);
}
