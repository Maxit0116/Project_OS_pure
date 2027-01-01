/**
 * X5-A — Keep agent-tool-loop scratch / apply-backups OUT of the target git tree.
 *
 * RecoverableWriteTransactionKernel requires `projectOSRoot === workspace/.projectos`
 * (realpath), so we keep that contract and redirect only the heavy scratch dirs
 * (`apply-backups`, optional `tmp`) via symlinks into
 * `os.tmpdir()/projectos-apply-backups/<repo-hash>/…`.
 *
 * Result: target-repo `git status` / `changedPaths` never inflate with
 * `.projectos/apply-backups/<uuid>/…` files.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const DEFAULT_EXTERNAL_SCRATCH_DIRNAME = "projectos-apply-backups";

export function hashWorkspaceRoot(workspaceRoot: string): string {
  return createHash("sha256")
    .update(resolve(workspaceRoot))
    .digest("hex")
    .slice(0, 16);
}

/**
 * External scratch root for a workspace (or an explicit override).
 */
export function resolveExternalScratchRoot(
  workspaceRoot: string,
  override?: string,
): string {
  if (override && override.trim()) {
    return resolve(override.trim());
  }
  return join(
    tmpdir(),
    DEFAULT_EXTERNAL_SCRATCH_DIRNAME,
    hashWorkspaceRoot(workspaceRoot),
  );
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function ensureSymlinkDir(linkPath: string, targetPath: string): void {
  mkdirSync(targetPath, { recursive: true });
  mkdirSync(resolve(linkPath, ".."), { recursive: true });

  if (existsSync(linkPath) || isSymlink(linkPath)) {
    if (isSymlink(linkPath)) {
      try {
        const current = readlinkSync(linkPath);
        const currentAbs = resolve(resolve(linkPath, ".."), current);
        if (resolve(currentAbs) === resolve(targetPath)) {
          return;
        }
      } catch {
        // fall through and replace
      }
      rmSync(linkPath, { force: true });
    } else {
      // Real directory: migrate children into the external target, then replace.
      try {
        for (const name of readdirSync(linkPath)) {
          const from = join(linkPath, name);
          const to = join(targetPath, name);
          if (existsSync(to)) continue;
          try {
            renameSync(from, to);
          } catch {
            // Best-effort; leftovers are removed with the directory.
          }
        }
      } catch {
        // ignore
      }
      rmSync(linkPath, { recursive: true, force: true });
    }
  }

  symlinkSync(targetPath, linkPath, "dir");
}

export interface EnsureExternalScratchResult {
  externalRoot: string;
  applyBackupsDir: string;
  projectOSRoot: string;
}

/**
 * Ensure `workspace/.projectos/apply-backups` points outside the git working
 * tree. Idempotent.
 *
 * Note: `.projectos/tmp` stays in-tree by default — linux-bwrap overlays a
 * private `/tmp`, so sandboxed node --check copies must remain under the
 * bound workspace path (see diagnostics.ts).
 */
export function ensureExternalAgentScratch(input: {
  workspaceRoot: string;
  /** Optional override for the external scratch root. */
  applyBackupsRoot?: string;
  /**
   * Also redirect `.projectos/tmp` outside the tree.
   * Default false (sandbox-visible in-tree tmp required for node --check).
   */
  redirectTmp?: boolean;
}): EnsureExternalScratchResult {
  const workspaceRoot = resolve(input.workspaceRoot);
  const externalRoot = resolveExternalScratchRoot(
    workspaceRoot,
    input.applyBackupsRoot,
  );
  const applyBackupsDir = join(externalRoot, "apply-backups");
  mkdirSync(applyBackupsDir, { recursive: true });

  const projectOSRoot = join(workspaceRoot, ".projectos");
  mkdirSync(projectOSRoot, { recursive: true });

  ensureSymlinkDir(join(projectOSRoot, "apply-backups"), applyBackupsDir);
  if (input.redirectTmp === true) {
    const tmpDir = join(externalRoot, "tmp");
    mkdirSync(tmpDir, { recursive: true });
    ensureSymlinkDir(join(projectOSRoot, "tmp"), tmpDir);
  }

  return {
    externalRoot,
    applyBackupsDir,
    projectOSRoot,
  };
}
