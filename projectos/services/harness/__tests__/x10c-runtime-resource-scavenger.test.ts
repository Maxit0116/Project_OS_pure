/**
 * Milestone X10-C (#10) — Orphan process / port / tempdir scavenger.
 */

import { createServer } from "node:net";
import {
  existsSync,
  mkdtempSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  allocateEphemeralPort,
  createRuntimeResourceScavenger,
  isLocalPortInUse,
} from "../runtime-resource-scavenger.js";

const roots: string[] = [];
const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
  for (const root of roots.splice(0)) {
    try {
      const { rmSync } = await import("node:fs");
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempDir(prefix = "pos-x10c-scav-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("X10-C runtime-resource-scavenger", () => {
  it("spawns a real process group, reaps it with SIGTERM→SIGKILL, and frees temp dirs", async () => {
    const scratch = tempDir();
    writeFileSync(join(scratch, "marker.txt"), "alive\n", "utf8");

    const scavenger = createRuntimeResourceScavenger({ defaultGraceMs: 80 });
    scavenger.registerTempDir(scratch, { label: "run-scratch" });

    // Sleep ignores SIGTERM briefly? Use a bash loop that stays alive until KILL.
    // Actually we want SIGTERM to work for clean reap — use plain sleep.
    const child = scavenger.spawnTracked(
      process.execPath,
      [
        "-e",
        `
          const fs = require('fs');
          setInterval(() => {}, 1000);
          process.on('SIGTERM', () => process.exit(0));
        `,
      ],
      { label: "lingering-node" },
    );

    expect(child.pid).toBeTypeOf("number");
    const pid = child.pid!;
    expect(isPidAlive(pid)).toBe(true);

    const tracked = scavenger.listTracked();
    expect(tracked.processGroups.some((g) => g.pgid === pid)).toBe(true);
    expect(tracked.tempDirs.some((d) => d.path === scratch)).toBe(true);

    const report = await scavenger.scavenge({ graceMs: 80, portWaitMs: 200 });

    expect(report.reapedPids).toContain(pid);
    expect(report.freedDirs).toContain(scratch);
    expect(existsSync(scratch)).toBe(false);
    expect(report.signalsSent.some((s) => s.signal === "SIGTERM")).toBe(true);
    expect(isPidAlive(pid)).toBe(false);
    expect(report.stragglers.filter((s) => s.kind === "process")).toEqual([]);
    expect(report.ok).toBe(true);
  }, 15_000);

  it("kills stubborn children that ignore SIGTERM via process-group SIGKILL", async () => {
    const scavenger = createRuntimeResourceScavenger({ defaultGraceMs: 80 });

    const child = scavenger.spawnTracked(
      process.execPath,
      [
        "-e",
        `
          process.on('SIGTERM', () => { /* ignore */ });
          process.stdout.write('ready\\n');
          setInterval(() => {}, 1000);
        `,
      ],
      { label: "stubborn" },
    );
    const pid = child.pid!;
    expect(isPidAlive(pid)).toBe(true);

    // Wait until the SIGTERM handler is installed so the first signal is
    // ignored and the scavenger must escalate to SIGKILL.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("stubborn child never became ready")),
        5_000,
      );
      child.stdout?.once("data", () => {
        clearTimeout(timer);
        resolve();
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`stubborn child exited early: ${code}`));
      });
    });

    const report = await scavenger.scavenge({ graceMs: 80, portWaitMs: 100 });
    expect(report.signalsSent.some((s) => s.signal === "SIGKILL")).toBe(true);
    expect(report.reapedPids).toContain(pid);
    expect(isPidAlive(pid)).toBe(false);
  }, 15_000);

  it("verifies port release after the bound server process is reaped", async () => {
    const port = await allocateEphemeralPort();
    const scavenger = createRuntimeResourceScavenger({ defaultGraceMs: 60 });
    scavenger.registerPort(port, { label: "demo-http" });

    const child = scavenger.spawnTracked(
      process.execPath,
      [
        "-e",
        `
          const net = require('net');
          const port = Number(process.argv[1]);
          const server = net.createServer(() => {});
          server.listen(port, '127.0.0.1', () => {
            process.on('SIGTERM', () => server.close(() => process.exit(0)));
          });
        `,
        String(port),
      ],
      { label: "port-holder" },
    );

    // Wait until the port is actually bound.
    let bound = false;
    for (let i = 0; i < 40; i += 1) {
      bound = await isLocalPortInUse(port);
      if (bound) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(bound).toBe(true);
    expect(child.pid).toBeTypeOf("number");

    const report = await scavenger.scavenge({ graceMs: 80, portWaitMs: 2_000 });
    expect(report.freedPorts).toContain(port);
    expect(await isLocalPortInUse(port)).toBe(false);
    expect(report.ok).toBe(true);
  }, 20_000);

  it("reports a port straggler when the port remains in use", async () => {
    const port = await allocateEphemeralPort();
    const server = createServer();
    servers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    });

    const scavenger = createRuntimeResourceScavenger();
    scavenger.registerPort(port, { label: "external-holder" });

    const report = await scavenger.scavenge({
      graceMs: 10,
      portWaitMs: 80,
      dryRun: true,
    });

    expect(report.ok).toBe(false);
    expect(report.stragglers.some((s) => s.kind === "port")).toBe(true);
    expect(report.freedPorts).not.toContain(port);
  }, 10_000);
});
