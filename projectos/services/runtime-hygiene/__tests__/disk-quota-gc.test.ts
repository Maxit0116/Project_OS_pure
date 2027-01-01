import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  DEFAULT_DISK_QUOTA_MAX_AGE_DAYS,
  DEFAULT_DISK_QUOTA_MAX_TOTAL_BYTES,
  runDiskQuotaGc,
} from "../disk-quota-gc.js";

const tempRoots: string[] = [];

function trackTemp(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-disk-gc-"));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const root = tempRoots.pop()!;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function touch(
  abs: string,
  contents: string,
  mtimeMs: number,
): void {
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, contents);
  const seconds = mtimeMs / 1000;
  utimesSync(abs, seconds, seconds);
}

describe("DiskQuotaGc", () => {
  it("exposes the documented defaults", () => {
    expect(DEFAULT_DISK_QUOTA_MAX_AGE_DAYS).toBe(14);
    expect(DEFAULT_DISK_QUOTA_MAX_TOTAL_BYTES).toBe(2 * 1024 ** 3);
  });

  it("deletes aged cache files but never touches active runs or protected paths", () => {
    const root = trackTemp();
    const now = Date.UTC(2026, 0, 15, 12, 0, 0);
    const day = 24 * 60 * 60 * 1000;

    touch(join(root, "caches", "old.bin"), "old", now - 20 * day);
    touch(join(root, "caches", "fresh.bin"), "fresh", now - 2 * day);
    touch(
      join(root, "trajectories", "run-active", "events.jsonl"),
      "alive",
      now - 30 * day,
    );
    touch(join(root, "worktree-cache", "keep-me", "x"), "keep", now - 40 * day);
    touch(join(root, "trajectories", "run-old", "events.jsonl"), "gone", now - 30 * day);

    const report = runDiskQuotaGc({
      rootDir: root,
      now: () => now,
      activeRunIds: ["run-active"],
      protectedPaths: ["worktree-cache/keep-me"],
      dryRun: false,
    });

    expect(report.deletedPaths.some((p) => p.endsWith("old.bin"))).toBe(true);
    expect(report.deletedPaths.some((p) => p.endsWith("run-old/events.jsonl"))).toBe(
      true,
    );
    expect(readFileSync(join(root, "caches", "fresh.bin"), "utf8")).toBe("fresh");
    expect(
      readFileSync(join(root, "trajectories", "run-active", "events.jsonl"), "utf8"),
    ).toBe("alive");
    expect(
      readFileSync(join(root, "worktree-cache", "keep-me", "x"), "utf8"),
    ).toBe("keep");
    expect(report.skippedPaths.length).toBeGreaterThan(0);
  });

  it("supports dryRun and quota eviction of oldest files", () => {
    const root = trackTemp();
    const now = Date.UTC(2026, 0, 15, 12, 0, 0);

    touch(join(root, "caches", "a.bin"), "aaaa", now - 1000);
    touch(join(root, "caches", "b.bin"), "bbbbbbbb", now - 500);
    touch(join(root, "caches", "c.bin"), "cccccccccccc", now - 100);

    const dry = runDiskQuotaGc({
      rootDir: root,
      now: () => now,
      maxAgeDays: 3650,
      maxTotalBytes: 10,
      dryRun: true,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.deletedEntries).toBeGreaterThan(0);
    expect(readFileSync(join(root, "caches", "a.bin"), "utf8")).toBe("aaaa");

    const wet = runDiskQuotaGc({
      rootDir: root,
      now: () => now,
      maxAgeDays: 3650,
      maxTotalBytes: 10,
      dryRun: false,
    });
    expect(wet.remainingBytes).toBeLessThanOrEqual(10);
    expect(wet.deletedEntries).toBeGreaterThan(0);
  });
});
