/**
 * Milestone X10-C (#6) — Worktree incremental build/test cache sharing.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildWorktreeCacheEnv,
  ensureRealCacheDir,
  isBwrapSafeCachePath,
  isPathInsideRoot,
  listWorktreeCacheBindMounts,
  repoCacheNamespace,
} from "../worktree-cache-sharing.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempRoot(prefix = "pos-x10c-cache-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

describe("X10-C worktree-cache-sharing", () => {
  it("builds shared-rw cache env with bwrap-safe real directories (no symlinks)", () => {
    const host = tempRoot();
    const repo = join(host, "repo-a");
    mkdirSync(repo, { recursive: true });

    const result = buildWorktreeCacheEnv({
      repoRoot: repo,
      hostCacheRoot: join(host, "caches"),
      worktreeId: "wt_one",
      preferredMode: "shared-rw",
      baseEnv: { PATH: "/usr/bin" },
    });

    expect(result.usedSymlinks).toBe(false);
    expect(result.bwrapSafe).toBe(true);
    expect(result.mode).toBe("shared-rw");
    expect(result.env.GOCACHE).toBe(result.paths.goCache);
    expect(result.env.CARGO_TARGET_DIR).toBe(result.paths.cargoTargetDir);
    expect(result.env.PYTEST_CACHE_DIR).toBe(result.paths.pytestCacheDir);
    expect(result.env.TSBUILDINFO).toBe(result.paths.tsBuildInfo);
    expect(result.env.npm_config_cache).toBe(result.paths.npmCache);
    expect(result.env.NPM_CONFIG_CACHE).toBe(result.paths.npmCache);
    expect(result.env.PATH).toBe("/usr/bin");

    for (const dir of [
      result.paths.root,
      result.paths.goCache,
      result.paths.cargoTargetDir,
      result.paths.pytestCacheDir,
      result.paths.tsBuildInfoDir,
      result.paths.npmCache,
    ]) {
      expect(existsSync(dir)).toBe(true);
      expect(lstatSync(dir).isSymbolicLink()).toBe(false);
      expect(isBwrapSafeCachePath(dir)).toBe(true);
      expect(isPathInsideRoot(dir, join(host, "caches"))).toBe(true);
    }

    const mounts = listWorktreeCacheBindMounts(result);
    expect(mounts.length).toBeGreaterThan(0);
    expect(mounts.every((m) => m.writable)).toBe(true);
    expect(mounts.every((m) => isBwrapSafeCachePath(m.path))).toBe(true);
  });

  it("namespaces distinct repos separately under the same host root", () => {
    const host = tempRoot();
    const caches = join(host, "caches");
    const repoA = join(host, "alpha");
    const repoB = join(host, "beta");
    mkdirSync(repoA, { recursive: true });
    mkdirSync(repoB, { recursive: true });

    const a = buildWorktreeCacheEnv({
      repoRoot: repoA,
      hostCacheRoot: caches,
      preferredMode: "shared-rw",
    });
    const b = buildWorktreeCacheEnv({
      repoRoot: repoB,
      hostCacheRoot: caches,
      preferredMode: "shared-rw",
    });

    expect(a.paths.repoNamespace).not.toBe(b.paths.repoNamespace);
    expect(a.paths.root).not.toBe(b.paths.root);
    expect(repoCacheNamespace(repoA)).toBe(a.paths.repoNamespace);
  });

  it("falls back to isolated real dirs when a symlink poisons the shared root", () => {
    const host = tempRoot();
    const realCaches = join(host, "real-caches");
    mkdirSync(realCaches, { recursive: true });
    const symlinkRoot = join(host, "symlink-caches");
    symlinkSync(realCaches, symlinkRoot);

    expect(isBwrapSafeCachePath(symlinkRoot)).toBe(false);
    expect(ensureRealCacheDir(symlinkRoot)).toBe(false);

    const repo = join(host, "repo");
    mkdirSync(repo, { recursive: true });

    const result = buildWorktreeCacheEnv({
      repoRoot: repo,
      hostCacheRoot: symlinkRoot,
      worktreeId: "wt_fallback",
      preferredMode: "shared-rw",
    });

    // Host root itself is a symlink → shared mode must not win; isolated
    // caches relocate off the unsafe root so paths stay bwrap-safe.
    expect(result.mode).toBe("fallback-isolated");
    expect(result.usedSymlinks).toBe(false);
    expect(result.bwrapSafe).toBe(true);
    expect(result.notes.join(" ")).toMatch(/fallback|unsafe|uncreatable|relocated/i);
    expect(lstatSync(result.paths.goCache).isSymbolicLink()).toBe(false);
    expect(isBwrapSafeCachePath(result.paths.goCache)).toBe(true);
  });

  it("isolated mode keeps per-worktree namespaces without symlinks", () => {
    const host = tempRoot();
    const repo = join(host, "repo");
    mkdirSync(repo, { recursive: true });

    const a = buildWorktreeCacheEnv({
      repoRoot: repo,
      hostCacheRoot: join(host, "caches"),
      worktreeId: "wt_a",
      preferredMode: "isolated",
    });
    const b = buildWorktreeCacheEnv({
      repoRoot: repo,
      hostCacheRoot: join(host, "caches"),
      worktreeId: "wt_b",
      preferredMode: "isolated",
    });

    expect(a.mode).toBe("isolated");
    expect(b.mode).toBe("isolated");
    expect(a.paths.root).not.toBe(b.paths.root);
    expect(a.bwrapSafe).toBe(true);
    expect(b.bwrapSafe).toBe(true);
    expect(lstatSync(a.paths.npmCache).isSymbolicLink()).toBe(false);
  });

  it("shared-ro sets prefer-offline npm knobs and RO bind mounts", () => {
    const host = tempRoot();
    const repo = join(host, "repo");
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, "README"), "x\n", "utf8");

    const result = buildWorktreeCacheEnv({
      repoRoot: repo,
      hostCacheRoot: join(host, "caches"),
      preferredMode: "shared-ro",
    });

    expect(result.mode).toBe("shared-ro");
    expect(result.env.npm_config_prefer_offline).toBe("true");
    const mounts = listWorktreeCacheBindMounts(result);
    expect(mounts.every((m) => m.writable === false)).toBe(true);
  });
});
