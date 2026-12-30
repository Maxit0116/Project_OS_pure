/**
 * V8-1: Offline-safe local toolchain injection for OS sandboxes.
 *
 * When network is denied (`--unshare-net` / Seatbelt deny-all), `npx` otherwise
 * hangs ~60s trying to reach the registry. Prepending host/workspace
 * `node_modules/.bin` onto PATH and setting npm offline knobs makes `tsc`,
 * `tsx`, `vitest`, and `npx --no-install …` resolve locally and fail fast.
 *
 * V9-1: When binding/allowing a `node_modules/.bin` dir read-only, also expand
 * to the parent `node_modules` and realpath parents of symlink targets so
 * shims like `.bin/tsc → ../typescript/bin/tsc` are not dangling inside
 * Seatbelt / bwrap confinement.
 */

import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  basename,
  dirname,
  delimiter,
  isAbsolute,
  join,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";

/** Cap how many `.bin` symlink entries we realpath per directory. */
export const DEFAULT_MAX_TOOLCHAIN_SYMLINK_ENTRIES = 64;

/** Standard prefixes already covered by Seatbelt / system RO mounts. */
export const SYSTEM_BIN_PREFIXES = [
  "/usr",
  "/bin",
  "/sbin",
  "/opt",
  "/opt/homebrew",
  "/Library",
  "/System",
  "/Applications",
] as const;

export interface DiscoverToolchainBinDirsInput {
  /** Active workspace / worktree root (may be a temp eval dir). */
  workspaceRoot: string;
  /** Explicit extra bin dirs (e.g. host `projectos/node_modules/.bin`). */
  extraReadOnlyBinDirs?: readonly string[];
  /**
   * Additional search roots for `<root>/node_modules/.bin`
   * (defaults include `process.cwd()` when distinct from workspace).
   */
  searchRoots?: readonly string[];
  /** When false, skip auto-resolving the Project OS package toolchain. Default true. */
  includeProjectOsToolchain?: boolean;
  /** Override Project OS package root (tests). */
  projectOsPackageRoot?: string;
}

/**
 * Locate the Project OS package root (`package.json` name `"projectos"`)
 * starting from this module, then optional overrides / cwd walk.
 */
export function resolveProjectOsPackageRoot(
  options: {
    startDirs?: readonly string[];
    explicitRoot?: string;
  } = {},
): string | undefined {
  if (options.explicitRoot) {
    const root = resolve(options.explicitRoot);
    if (isProjectOsPackageRoot(root)) return root;
  }

  const starts: string[] = [];
  try {
    starts.push(dirname(fileURLToPath(import.meta.url)));
  } catch {
    // ignore
  }
  for (const dir of options.startDirs ?? []) {
    starts.push(resolve(dir));
  }
  starts.push(process.cwd());

  const seen = new Set<string>();
  for (const start of starts) {
    let current = resolve(start);
    for (let i = 0; i < 12; i += 1) {
      if (seen.has(current)) break;
      seen.add(current);
      if (isProjectOsPackageRoot(current)) return current;
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  return undefined;
}

function isProjectOsPackageRoot(dir: string): boolean {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return false;
  try {
    const raw = readFileSync(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as { name?: unknown };
    return parsed.name === "projectos";
  } catch {
    return false;
  }
}

function isExistingDirectory(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * True when `dir` sits under a standard system prefix already RO-mounted /
 * Seatbelt-allowed, so an extra `--ro-bind` / read allow is unnecessary.
 */
export function isUnderSystemBinPrefix(dir: string): boolean {
  const absolute = resolve(dir);
  for (const prefix of SYSTEM_BIN_PREFIXES) {
    if (absolute === prefix || absolute.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

/**
 * Discover existing `node_modules/.bin` directories to inject as read-only
 * toolchain PATH entries for sandboxed commands.
 */
export function discoverToolchainBinDirs(
  input: DiscoverToolchainBinDirsInput,
): string[] {
  const candidates: string[] = [];

  for (const dir of input.extraReadOnlyBinDirs ?? []) {
    if (dir?.trim()) candidates.push(resolve(dir.trim()));
  }

  const workspaceBin = join(resolve(input.workspaceRoot), "node_modules", ".bin");
  candidates.push(workspaceBin);

  const searchRoots = new Set<string>();
  for (const root of input.searchRoots ?? []) {
    searchRoots.add(resolve(root));
  }
  const cwd = resolve(process.cwd());
  if (cwd !== resolve(input.workspaceRoot)) {
    searchRoots.add(cwd);
  }

  if (input.includeProjectOsToolchain !== false) {
    const packageRoot = resolveProjectOsPackageRoot({
      ...(input.projectOsPackageRoot
        ? { explicitRoot: input.projectOsPackageRoot }
        : {}),
      startDirs: [input.workspaceRoot, cwd],
    });
    if (packageRoot) searchRoots.add(packageRoot);
  }

  for (const root of searchRoots) {
    candidates.push(join(root, "node_modules", ".bin"));
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of candidates) {
    const absolute = resolve(candidate);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    if (!isExistingDirectory(absolute)) continue;
    out.push(absolute);
  }
  return out;
}

/** npm / npx knobs that fail fast when outbound network is denied. */
export function offlineNpmEnvVars(): Record<string, string> {
  return {
    npm_config_offline: "true",
    npm_config_update_notifier: "false",
    npm_config_audit: "false",
    npm_config_fund: "false",
  };
}

export interface BuildSandboxToolchainEnvInput {
  allowNetwork: boolean;
  binDirs: readonly string[];
  /** Base env to clone (defaults to `process.env`). */
  baseEnv?: NodeJS.ProcessEnv;
}

/**
 * Build spawn env with toolchain PATH prepended and offline npm knobs when
 * network is denied.
 */
export function buildSandboxToolchainEnv(
  input: BuildSandboxToolchainEnvInput,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(input.baseEnv ?? process.env) };
  const existingPath = env.PATH ?? env.Path ?? "";
  const prepend = input.binDirs.filter(Boolean);
  if (prepend.length > 0) {
    const merged = [...prepend, existingPath].filter(Boolean).join(delimiter);
    env.PATH = merged;
  }
  if (!input.allowNetwork) {
    Object.assign(env, offlineNpmEnvVars());
  }
  return env;
}

/**
 * Expand toolchain bin dirs into the full set of read-only roots needed so
 * symlink shims inside `node_modules/.bin` resolve offline inside sandboxes:
 * 1. the directory itself
 * 2. its parent `node_modules` when basename is `.bin`
 * 3. `realpath` parent dirs of symlink targets inside it (capped)
 */
export function expandToolchainReadOnlyRoots(
  dirs: readonly string[],
  options: { maxSymlinkEntries?: number } = {},
): string[] {
  const maxSymlinks =
    options.maxSymlinkEntries ?? DEFAULT_MAX_TOOLCHAIN_SYMLINK_ENTRIES;
  const seen = new Set<string>();
  const out: string[] = [];

  const add = (dir: string): void => {
    const absolute = resolve(dir);
    if (seen.has(absolute)) return;
    seen.add(absolute);
    if (!isExistingDirectory(absolute)) return;
    out.push(absolute);
  };

  for (const dir of dirs) {
    if (!dir?.trim()) continue;
    const absolute = resolve(dir.trim());
    add(absolute);

    if (basename(absolute) === ".bin") {
      const parent = dirname(absolute);
      if (basename(parent) === "node_modules") {
        add(parent);
      }
    }

    let entries: string[] = [];
    try {
      entries = readdirSync(absolute);
    } catch {
      continue;
    }

    let scanned = 0;
    for (const name of entries) {
      if (scanned >= maxSymlinks) break;
      const entryPath = join(absolute, name);
      let isLink = false;
      try {
        isLink = lstatSync(entryPath).isSymbolicLink();
      } catch {
        continue;
      }
      if (!isLink) continue;
      scanned += 1;
      try {
        const real = realpathSync(entryPath);
        add(dirname(real));
        // Walk up a few levels so package roots under node_modules are covered
        // (e.g. typescript/bin → typescript → node_modules).
        let cur = dirname(real);
        for (let i = 0; i < 4; i += 1) {
          if (basename(cur) === "node_modules") {
            add(cur);
            break;
          }
          const next = dirname(cur);
          if (next === cur) break;
          cur = next;
        }
      } catch {
        // Dangling / unreadable symlink — skip.
      }
    }
  }

  return out;
}

/**
 * Filter toolchain dirs that need an explicit bwrap `--ro-bind` (outside
 * standard system prefixes). With `--ro-bind / /` they are already readable;
 * the explicit bind documents intent and survives mount-policy changes.
 *
 * Automatically expands `.bin` → parent `node_modules` + symlink targets.
 */
export function toolchainDirsNeedingRoBind(
  binDirs: readonly string[],
): string[] {
  const expanded = expandToolchainReadOnlyRoots(binDirs);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const dir of expanded) {
    const absolute = resolve(dir);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    if (!isExistingDirectory(absolute)) continue;
    if (isUnderSystemBinPrefix(absolute)) continue;
    out.push(absolute);
  }
  return out;
}

/** Absolute path helper used by callers that only have a relative hint. */
export function resolveAbsoluteBinDir(dir: string): string {
  return isAbsolute(dir) ? resolve(dir) : resolve(process.cwd(), dir);
}
