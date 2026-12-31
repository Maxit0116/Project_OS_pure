/**
 * Path C V17 — lightweight workspace-dirty verification dedupe.
 *
 * Skips redundant back-to-back `tsc` / test re-execution when the workspace
 * fingerprint and verification command signature are unchanged since the last
 * **passing** identical check. Failures are never cached (always re-run).
 */

import { createHash } from "node:crypto";
import { resolve } from "node:path";

import {
  snapshotWorkspaceFiles,
  type WorkspaceFileFingerprint,
} from "./workspace-verification.js";
import type { VerificationReport } from "./types.js";

export const VERIFICATION_CACHE_HIT_NOTE =
  "verification_cache_hit: unchanged workspace since last identical passing check";

export interface VerificationCacheKeyInput {
  workspaceRoot: string;
  /** Stable digest of workspace file fingerprints. */
  fingerprintDigest: string;
  /** Stable digest of typecheck/test command shape. */
  commandDigest: string;
}

export interface VerificationCacheEntry {
  key: string;
  fingerprintDigest: string;
  commandDigest: string;
  report: VerificationReport;
  savedAtMs: number;
}

export function digestWorkspaceFingerprint(
  fingerprint: WorkspaceFileFingerprint,
): string {
  const hash = createHash("sha1");
  const paths = [...fingerprint.keys()].sort();
  for (const path of paths) {
    hash.update(path);
    hash.update("\0");
    hash.update(fingerprint.get(path) ?? "");
    hash.update("\n");
  }
  hash.update(`count=${paths.length}`);
  return hash.digest("hex");
}

export function digestVerificationCommands(input: {
  typecheck: boolean;
  runTests: boolean;
  testCommand?: readonly string[];
  tscProjects?: readonly string[];
}): string {
  const hash = createHash("sha1");
  hash.update(`typecheck=${input.typecheck ? 1 : 0}\n`);
  hash.update(`runTests=${input.runTests ? 1 : 0}\n`);
  if (input.tscProjects && input.tscProjects.length > 0) {
    for (const project of [...input.tscProjects].sort()) {
      hash.update(`tsc:${project}\n`);
    }
  } else {
    hash.update("tsc:none\n");
  }
  if (input.testCommand && input.testCommand.length > 0) {
    hash.update(`test:${JSON.stringify([...input.testCommand])}\n`);
  } else {
    hash.update("test:auto-or-none\n");
  }
  return hash.digest("hex");
}

function cacheKey(input: VerificationCacheKeyInput): string {
  return createHash("sha1")
    .update(resolve(input.workspaceRoot))
    .update("\0")
    .update(input.fingerprintDigest)
    .update("\0")
    .update(input.commandDigest)
    .digest("hex");
}

/**
 * Process-local cache keyed by absolute workspace + fingerprint + commands.
 * Soft-bounded so long eval suites cannot grow unboundedly.
 */
export class WorkspaceVerificationCache {
  private readonly entries = new Map<string, VerificationCacheEntry>();
  private readonly maxEntries: number;

  constructor(options: { maxEntries?: number } = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 64);
  }

  clear(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }

  /**
   * Lookup a prior **passing** report for an identical workspace+command shape.
   * Returns null on miss (or if the cached report failed — should not happen).
   */
  lookup(
    input: VerificationCacheKeyInput,
  ): VerificationReport | null {
    const key = cacheKey(input);
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (!hit.report.passed) {
      this.entries.delete(key);
      return null;
    }
    // Refresh LRU order.
    this.entries.delete(key);
    this.entries.set(key, hit);
    const notes = [
      ...(hit.report.notes ?? []),
      VERIFICATION_CACHE_HIT_NOTE,
    ];
    return {
      ...hit.report,
      // Cache hits are effectively free — keep a tiny positive duration for telemetry.
      durationMs: 0,
      typecheckSkipped: true,
      notes,
    };
  }

  /**
   * Store a passing report. Failures are ignored (must re-run after edits).
   */
  save(input: VerificationCacheKeyInput, report: VerificationReport): void {
    if (!report.passed) return;
    const key = cacheKey(input);
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, {
      key,
      fingerprintDigest: input.fingerprintDigest,
      commandDigest: input.commandDigest,
      report: {
        ...report,
        notes: [...(report.notes ?? [])],
      },
      savedAtMs: Date.now(),
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

/** Shared default cache used by DiffVerifier / Best-of-N verify paths. */
export const sharedWorkspaceVerificationCache =
  new WorkspaceVerificationCache();

export function clearSharedWorkspaceVerificationCache(): void {
  sharedWorkspaceVerificationCache.clear();
}

/**
 * Snapshot + digest helpers for call sites that want to key the cache without
 * re-implementing fingerprint walks.
 */
export function workspaceVerificationFingerprints(workspaceRoot: string): {
  fingerprint: WorkspaceFileFingerprint;
  fingerprintDigest: string;
} {
  const fingerprint = snapshotWorkspaceFiles(workspaceRoot);
  return {
    fingerprint,
    fingerprintDigest: digestWorkspaceFingerprint(fingerprint),
  };
}
