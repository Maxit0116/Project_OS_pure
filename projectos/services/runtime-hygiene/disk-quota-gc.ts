/**
 * DiskQuotaGc — retention & quota cleaner for `.projectos/` local caches.
 *
 * Defaults: maxAgeDays=14, maxTotalBytes=2 GiB. Supports dryRun and never
 * touches protectedPaths / activeRunIds.
 */

import {
  existsSync,
  lstatSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export const DEFAULT_DISK_QUOTA_MAX_AGE_DAYS = 14;
export const DEFAULT_DISK_QUOTA_MAX_TOTAL_BYTES = 2 * 1024 ** 3;
export const DEFAULT_DISK_QUOTA_SUBDIRS = [
  "caches",
  "trajectories",
  "worktree-cache",
] as const;

export type DiskQuotaGcOptions = {
  /** Absolute path to the `.projectos` (or equivalent) root. */
  rootDir: string;
  maxAgeDays?: number;
  maxTotalBytes?: number;
  dryRun?: boolean;
  /** Absolute or root-relative paths that must never be deleted. */
  protectedPaths?: readonly string[];
  /** Active run IDs — any path segment equal to one of these is skipped. */
  activeRunIds?: readonly string[];
  /** Subdirectories under rootDir to scan. */
  targetSubdirs?: readonly string[];
  /** Injected clock (ms). */
  now?: () => number;
};

export type DiskQuotaGcEntry = {
  path: string;
  bytes: number;
  mtimeMs: number;
};

export type DiskQuotaGcReport = {
  rootDir: string;
  dryRun: boolean;
  scannedEntries: number;
  scannedBytes: number;
  deletedEntries: number;
  deletedBytes: number;
  deletedPaths: string[];
  skippedPaths: string[];
  remainingBytes: number;
};

type MutableEntry = DiskQuotaGcEntry & { deleteCandidate: boolean };

function normalizeAbs(path: string): string {
  return resolve(path);
}

function isWithin(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(".."));
}

function pathHasSegment(absPath: string, segment: string): boolean {
  if (!segment) return false;
  const parts = absPath.split(/[\\/]/u);
  return parts.includes(segment);
}

function collectFiles(dir: string, out: DiskQuotaGcEntry[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const abs = join(dir, name);
    let st;
    try {
      // bigint lstatSync: symlink-aware (statSync omits isSymbolicLink in
      // workbench node-compat.d.ts) and exposes mtimeNs for age GC.
      st = lstatSync(abs, { bigint: true });
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      collectFiles(abs, out);
      continue;
    }
    if (st.isFile() || st.isSymbolicLink()) {
      out.push({
        path: abs,
        bytes: Number(st.size),
        mtimeMs: Number(st.mtimeNs / 1_000_000n),
      });
    }
  }
}

function isProtected(
  absPath: string,
  protectedAbs: readonly string[],
  activeRunIds: ReadonlySet<string>,
): boolean {
  for (const protectedPath of protectedAbs) {
    if (absPath === protectedPath || isWithin(protectedPath, absPath)) {
      return true;
    }
  }
  for (const runId of activeRunIds) {
    if (pathHasSegment(absPath, runId)) return true;
  }
  return false;
}

/**
 * Scan retention targets under `rootDir` and delete aged / over-quota files.
 * Active runs and protected paths are never touched.
 */
export function runDiskQuotaGc(options: DiskQuotaGcOptions): DiskQuotaGcReport {
  const rootDir = normalizeAbs(options.rootDir);
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_DISK_QUOTA_MAX_AGE_DAYS;
  const maxTotalBytes =
    options.maxTotalBytes ?? DEFAULT_DISK_QUOTA_MAX_TOTAL_BYTES;
  const dryRun = options.dryRun === true;
  const now = options.now ?? Date.now;
  const targetSubdirs = options.targetSubdirs ?? DEFAULT_DISK_QUOTA_SUBDIRS;
  const activeRunIds = new Set(
    (options.activeRunIds ?? []).filter((id) => id.trim().length > 0),
  );
  const protectedAbs = (options.protectedPaths ?? []).map((p) =>
    p.startsWith(sep) || /^[A-Za-z]:[\\/]/u.test(p)
      ? normalizeAbs(p)
      : normalizeAbs(join(rootDir, p)),
  );

  const ageCutoffMs = now() - Math.max(0, maxAgeDays) * 24 * 60 * 60 * 1000;
  const scanned: MutableEntry[] = [];
  const skippedPaths: string[] = [];

  for (const sub of targetSubdirs) {
    const dir = join(rootDir, sub);
    if (!existsSync(dir)) continue;
    const files: DiskQuotaGcEntry[] = [];
    collectFiles(dir, files);
    for (const file of files) {
      if (isProtected(file.path, protectedAbs, activeRunIds)) {
        skippedPaths.push(file.path);
        scanned.push({ ...file, deleteCandidate: false });
        continue;
      }
      scanned.push({
        ...file,
        deleteCandidate: file.mtimeMs < ageCutoffMs,
      });
    }
  }

  const deletedPaths: string[] = [];
  let deletedBytes = 0;

  const deleteOne = (entry: MutableEntry): void => {
    if (!dryRun) {
      try {
        rmSync(entry.path, { force: true });
      } catch {
        skippedPaths.push(entry.path);
        return;
      }
    }
    deletedPaths.push(entry.path);
    deletedBytes += entry.bytes;
    entry.deleteCandidate = false;
    entry.bytes = 0;
  };

  // Pass 1: age-based deletion.
  for (const entry of scanned) {
    if (entry.deleteCandidate) deleteOne(entry);
  }

  // Pass 2: quota — delete oldest remaining non-protected files first.
  const remaining = scanned.filter((entry) => entry.bytes > 0);
  let remainingBytes = remaining.reduce((sum, entry) => sum + entry.bytes, 0);
  if (remainingBytes > maxTotalBytes) {
    const victims = remaining
      .slice()
      .sort((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
    for (const entry of victims) {
      if (remainingBytes <= maxTotalBytes) break;
      if (entry.bytes <= 0) continue;
      if (isProtected(entry.path, protectedAbs, activeRunIds)) continue;
      const before = entry.bytes;
      deleteOne(entry);
      if (entry.bytes === 0) {
        remainingBytes -= before;
      }
    }
  }

  const scannedBytes = scanned.reduce(
    (sum, entry) => sum + (deletedPaths.includes(entry.path) ? 0 : entry.bytes),
    0,
  ) + deletedBytes;

  return {
    rootDir,
    dryRun,
    scannedEntries: scanned.length,
    scannedBytes,
    deletedEntries: deletedPaths.length,
    deletedBytes,
    deletedPaths,
    skippedPaths: [...new Set(skippedPaths)],
    remainingBytes: scanned
      .filter((entry) => !deletedPaths.includes(entry.path))
      .reduce((sum, entry) => sum + entry.bytes, 0),
  };
}
