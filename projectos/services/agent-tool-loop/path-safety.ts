import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  resolveContainedDestinationPath,
  resolveContainedPath,
} from "../../utils/path-containment.js";

const SKIP_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  ".projectos",
  ".codegraph",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
]);

export function normalizeWorkspaceRelative(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

export function assertWorkspaceRelative(path: string): string {
  const normalized = normalizeWorkspaceRelative(path);
  if (
    !normalized ||
    normalized.includes("\0") ||
    isAbsolute(normalized) ||
    normalized.split("/").includes("..")
  ) {
    throw new Error(`Path must be a contained workspace-relative path: '${path}'`);
  }
  return normalized;
}

export function resolveWorkspaceFile(
  workspaceRoot: string,
  relativePath: string,
): string {
  return resolveContainedPath(workspaceRoot, assertWorkspaceRelative(relativePath));
}

export function resolveWorkspaceDestination(
  workspaceRoot: string,
  relativePath: string,
): string {
  return resolveContainedDestinationPath(
    workspaceRoot,
    assertWorkspaceRelative(relativePath),
  );
}

export function toWorkspaceRelative(
  workspaceRoot: string,
  absolutePath: string,
): string {
  const root = realpathSync(workspaceRoot);
  const absolute = resolve(absolutePath);
  const rel = relative(root, absolute).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("Resolved path escapes workspace root");
  }
  return rel;
}

export function pathWithinAllowed(
  path: string,
  allowed: readonly string[],
): boolean {
  if (allowed.length === 0) return false;
  const target = normalizeWorkspaceRelative(path);
  return allowed.some((entry) => {
    const allowedPath = normalizeWorkspaceRelative(entry);
    return target === allowedPath || target.startsWith(`${allowedPath}/`);
  });
}

/** Recursively list files under a workspace-relative directory (safe + bounded). */
export function walkWorkspaceFiles(input: {
  workspaceRoot: string;
  relativeDir?: string;
  maxEntries?: number;
  includeDirectories?: boolean;
}): string[] {
  const root = realpathSync(input.workspaceRoot);
  const startRel = input.relativeDir
    ? assertWorkspaceRelative(input.relativeDir)
    : "";
  const startAbs = startRel ? resolveContainedPath(root, startRel) : root;
  const maxEntries = input.maxEntries ?? 2_000;
  const out: string[] = [];

  const visit = (absDir: string, relDir: string): void => {
    if (out.length >= maxEntries) return;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= maxEntries) return;
      if (entry.name === "." || entry.name === "..") continue;
      if (SKIP_DIR_NAMES.has(entry.name) || entry.name.startsWith(".codegraph")) {
        continue;
      }
      const childRel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const childAbs = join(absDir, entry.name);
      let stats;
      try {
        stats = lstatSync(childAbs);
      } catch {
        continue;
      }
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        if (input.includeDirectories) out.push(`${childRel}/`);
        visit(childAbs, childRel);
        continue;
      }
      if (stats.isFile()) out.push(childRel);
    }
  };

  if (!existsSync(startAbs)) return [];
  const startStats = lstatSync(startAbs);
  if (startStats.isFile()) {
    return startRel ? [startRel] : [];
  }
  if (!startStats.isDirectory() || startStats.isSymbolicLink()) return [];
  visit(startAbs, startRel);
  return out;
}

export function ensureParentDirectoryExists(
  workspaceRoot: string,
  relativePath: string,
): string {
  const dest = resolveWorkspaceDestination(workspaceRoot, relativePath);
  const parent = dirname(dest);
  const root = realpathSync(workspaceRoot);
  if (parent !== root && !parent.startsWith(`${root}${sep}`)) {
    throw new Error("Parent directory escapes workspace root");
  }
  return dest;
}

export { SKIP_DIR_NAMES };
