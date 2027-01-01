import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bootstrapRuntimeHygiene,
  resetRuntimeHygieneBootstrapForTests,
} from "../process-bootstrap.js";

afterEach(() => {
  resetRuntimeHygieneBootstrapForTests();
  vi.unstubAllEnvs();
});

describe("bootstrapRuntimeHygiene", () => {
  it("canonicalizes proxy env, migrates hygiene state, and dry-runs GC by default", async () => {
    vi.stubEnv("https_proxy", "http://proxy.corp:8080");
    vi.stubEnv("no_proxy", "localhost");

    const root = mkdtempSync(join(tmpdir(), "pos-hygiene-"));
    const cacheDir = join(root, "caches");
    mkdirSync(cacheDir, { recursive: true });
    const stale = join(cacheDir, "old.bin");
    writeFileSync(stale, "x".repeat(32));

    const events: string[] = [];
    const handle = bootstrapRuntimeHygiene({
      rootDir: root,
      installSignals: false,
      onEvent: (event) => events.push(event.type),
    });

    const report = await handle.runStartupHygieneNow();

    expect(process.env.HTTPS_PROXY).toBe("http://proxy.corp:8080");
    expect(process.env.NO_PROXY).toBe("localhost");
    expect(report.proxyKeys).toEqual(
      expect.arrayContaining(["HTTPS_PROXY", "NO_PROXY"]),
    );
    expect(report.migration?.toVersion).toBe(1);
    expect(report.migration?.applied).toContain("init-runtime-hygiene-state");
    expect(existsSync(join(root, "runtime-hygiene", "state.json"))).toBe(true);
    expect(report.gc?.dryRun).toBe(true);
    // Dry-run must not delete files.
    expect(existsSync(stale)).toBe(true);
    expect(events).toEqual(
      expect.arrayContaining(["proxy_env", "migrate", "gc"]),
    );
  });

  it("skips protected active run paths during project GC", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-hygiene-run-"));
    const runId = "run_active_1";
    const traj = join(root, "trajectories", runId);
    mkdirSync(traj, { recursive: true });
    const protectedFile = join(traj, "events.jsonl");
    writeFileSync(protectedFile, "alive\n");

    const handle = bootstrapRuntimeHygiene({
      rootDir: root,
      installSignals: false,
      wetGc: true,
      activeRunIds: [runId],
    });

    const report = await handle.runStartupHygieneNow();
    expect(report.gc?.skippedPaths.some((p) => p.includes(runId))).toBe(true);
    expect(existsSync(protectedFile)).toBe(true);
  });

  it("is a process singleton and registers additional shutdown hooks", async () => {
    const first = bootstrapRuntimeHygiene({ installSignals: false });
    const second = bootstrapRuntimeHygiene({
      installSignals: false,
      shutdownHooks: [{ name: "extra", run: () => undefined }],
    });
    expect(second).toBe(first);

    const result = await first.shutdown.shutdown("test");
    expect(result.completedHooks).toContain("extra");
  });

  it("scheduleStartupHygiene is deferred and idempotent", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-hygiene-defer-"));
    const queued: Array<() => void> = [];
    const handle = bootstrapRuntimeHygiene({
      rootDir: root,
      installSignals: false,
      defer: (fn) => queued.push(fn),
    });

    handle.scheduleStartupHygiene();
    handle.scheduleStartupHygiene();
    expect(queued).toHaveLength(1);
    await queued[0]!();
    const state = JSON.parse(
      readFileSync(join(root, "runtime-hygiene", "state.json"), "utf8"),
    ) as { schemaVersion: number };
    expect(state.schemaVersion).toBe(1);
  });
});
