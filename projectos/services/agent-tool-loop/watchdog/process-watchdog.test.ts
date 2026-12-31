import { describe, expect, it } from "vitest";

import {
  fingerprintCommand,
  listProcessGroupPids,
  pidAlive,
  runWatchedProcess,
  startWatchedProcess,
} from "./process-watchdog.js";

const isPosix = process.platform !== "win32";

describe("fingerprintCommand", () => {
  it("is stable for identical argv and distinct otherwise", () => {
    expect(fingerprintCommand("npm", ["test"])).toBe(
      fingerprintCommand("npm", ["test"]),
    );
    expect(fingerprintCommand("npm", ["test"])).not.toBe(
      fingerprintCommand("npm", ["run", "lint"]),
    );
  });
});

describe("runWatchedProcess foreground", () => {
  it("returns exit success for a short command", async () => {
    const result = await runWatchedProcess({
      command: process.execPath,
      args: ["-e", "process.stdout.write('ok')"],
      mode: "foreground",
      wallClockTimeoutMs: 5_000,
      idleTimeoutMs: 5_000,
      gracePeriodMs: 200,
    });
    expect(result.reason).toBe("exit");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("ok");
    expect(result.timedOut).toBe(false);
    expect(result.lingeringPids).toEqual([]);
    expect(result.processCleanup).toBe("not_needed");
  });

  it("kills on idle-output timeout", async () => {
    const result = await runWatchedProcess({
      command: process.execPath,
      args: [
        "-e",
        // Print once then go silent forever (idle watchdog should fire).
        "process.stdout.write('hi\\n'); setInterval(() => {}, 1e9);",
      ],
      mode: "foreground",
      wallClockTimeoutMs: 10_000,
      idleTimeoutMs: 200,
      gracePeriodMs: 150,
    });
    expect(result.idleTimedOut).toBe(true);
    expect(result.timedOut).toBe(true);
    expect(result.reason).toBe("idle");
    expect(result.lingeringPids).toEqual([]);
  });

  it("kills on hard wall-clock timeout even when output keeps flowing", async () => {
    const result = await runWatchedProcess({
      command: process.execPath,
      args: [
        "-e",
        "setInterval(() => process.stdout.write('tick\\n'), 50);",
      ],
      mode: "foreground",
      wallClockTimeoutMs: 300,
      idleTimeoutMs: 5_000,
      gracePeriodMs: 150,
    });
    expect(result.timedOut).toBe(true);
    expect(result.idleTimedOut).toBe(false);
    expect(result.reason).toBe("wall_clock");
    expect(result.lingeringPids).toEqual([]);
  });

  it("honors AbortSignal with process-tree cleanup", async () => {
    const controller = new AbortController();
    const handle = startWatchedProcess({
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1e9);"],
      mode: "foreground",
      wallClockTimeoutMs: 30_000,
      idleTimeoutMs: 30_000,
      gracePeriodMs: 150,
      signal: controller.signal,
    });
    await new Promise((r) => setTimeout(r, 100));
    controller.abort();
    const result = await handle.result;
    expect(result.aborted).toBe(true);
    expect(result.reason).toBe("abort");
    expect(result.lingeringPids).toEqual([]);
  });
});

describe("V16 exit-reap: background daemon cannot hold bash open", () => {
  it.skipIf(!isPosix)(
    "returns cleanly in <2s for `node -e setInterval & echo done` with zero linger",
    async () => {
      const started = Date.now();
      const result = await runWatchedProcess({
        command: "bash",
        args: [
          "-lc",
          // Classic V15 Path C hang: background Node inherits bash pipes;
          // kill %1 is a no-op in non-interactive bash. V16 must settle on
          // shell exit + process-group SIGKILL, not wait for pipe EOF.
          `${JSON.stringify(process.execPath)} -e "setInterval(()=>{},1000)" & echo done`,
        ],
        mode: "foreground",
        wallClockTimeoutMs: 10_000,
        idleTimeoutMs: 10_000,
        gracePeriodMs: 150,
        exitDrainMs: 100,
      });
      const elapsed = Date.now() - started;

      expect(result.reason).toBe("exit");
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("done");
      expect(result.timedOut).toBe(false);
      expect(elapsed).toBeLessThan(2_000);
      expect(result.lingeringPids).toEqual([]);
      expect(result.processCleanup).toBe("process-group");
      if (result.pid !== undefined) {
        expect(pidAlive(result.pid)).toBe(false);
        await new Promise((r) => setTimeout(r, 100));
        expect(listProcessGroupPids(result.pid)).toEqual([]);
      }
    },
  );

  it.skipIf(!isPosix)(
    "reaps leftover server after trap-less background + echo",
    async () => {
      const result = await runWatchedProcess({
        command: "bash",
        args: [
          "-lc",
          `${JSON.stringify(process.execPath)} -e "require('node:http').createServer(()=>{}).listen(0); setInterval(()=>{},1000)" >/dev/null 2>&1 & echo ready`,
        ],
        mode: "foreground",
        wallClockTimeoutMs: 10_000,
        idleTimeoutMs: 10_000,
        gracePeriodMs: 150,
        exitDrainMs: 120,
      });
      expect(result.stdout).toContain("ready");
      expect(result.durationMs).toBeLessThan(2_000);
      expect(result.lingeringPids).toEqual([]);
      if (result.pid !== undefined) {
        expect(listProcessGroupPids(result.pid)).toEqual([]);
      }
    },
  );
});

describe("runWatchedProcess adversarial hung tree", () => {
  it.skipIf(!isPosix)(
    "terminates sleep + child process group with zero lingering PIDs",
    async () => {
      // Parent spawns a child `sleep`, both stay silent — classic hung agent shell.
      const script = `
        const { spawn } = require('node:child_process');
        const child = spawn('sleep', ['120'], { stdio: 'ignore' });
        if (!child.pid) process.exit(2);
        process.stdout.write('child=' + child.pid + '\\n');
        // Hang silently with the child still alive.
        setInterval(() => {}, 1e9);
      `;

      const handle = startWatchedProcess({
        command: process.execPath,
        args: ["-e", script],
        mode: "foreground",
        wallClockTimeoutMs: 10_000,
        idleTimeoutMs: 250,
        gracePeriodMs: 200,
      });

      // Wait until we learn the nested child pid from stdout.
      let nestedPid: number | undefined;
      const started = Date.now();
      while (Date.now() - started < 2_000) {
        await new Promise((r) => setTimeout(r, 30));
        // Peek via the eventual result buffer is not available mid-flight;
        // instead poll process group once parent pid is known.
        const leader = handle.pid;
        if (leader !== undefined) {
          const group = listProcessGroupPids(leader);
          const others = group.filter((pid) => pid !== leader);
          if (others.length > 0) {
            nestedPid = others[0];
            break;
          }
        }
      }

      const result = await handle.result;
      expect(result.reason).toBe("idle");
      expect(result.idleTimedOut).toBe(true);
      expect(result.processCleanup).toBe("process-group");
      expect(result.lingeringPids).toEqual([]);

      if (result.pid !== undefined) {
        expect(pidAlive(result.pid)).toBe(false);
        expect(listProcessGroupPids(result.pid)).toEqual([]);
      }
      if (nestedPid !== undefined) {
        expect(pidAlive(nestedPid)).toBe(false);
      }
    },
  );

  it.skipIf(!isPosix)(
    "wall-clock kill reaps an infinite silent loop with a grandchild",
    async () => {
      // bash: background sleep + foreground silent loop — whole tree must die.
      const result = await runWatchedProcess({
        command: "bash",
        args: [
          "-c",
          "sleep 120 & sleep 120 & while true; do :; done",
        ],
        mode: "foreground",
        wallClockTimeoutMs: 400,
        idleTimeoutMs: 30_000,
        gracePeriodMs: 250,
      });

      expect(result.reason).toBe("wall_clock");
      expect(result.timedOut).toBe(true);
      expect(result.processCleanup).toBe("process-group");
      expect(result.lingeringPids).toEqual([]);
      if (result.pid !== undefined) {
        expect(pidAlive(result.pid)).toBe(false);
        // Allow a brief settle, then assert the group is gone.
        await new Promise((r) => setTimeout(r, 100));
        expect(listProcessGroupPids(result.pid)).toEqual([]);
      }
    },
  );
});

describe("background mode", () => {
  it("does not idle-kill a quiet long-lived process by default", async () => {
    const handle = startWatchedProcess({
      command: process.execPath,
      args: ["-e", "setTimeout(() => process.exit(0), 400);"],
      mode: "background",
      // No wall / idle — background watcher exits on its own.
      gracePeriodMs: 150,
    });
    const result = await handle.result;
    expect(result.reason).toBe("exit");
    expect(result.exitCode).toBe(0);
    expect(result.idleTimedOut).toBe(false);
    expect(result.mode).toBe("background");
  });

  it("still stops a background process on AbortSignal", async () => {
    const controller = new AbortController();
    const handle = startWatchedProcess({
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1e9);"],
      mode: "background",
      gracePeriodMs: 150,
      signal: controller.signal,
    });
    await new Promise((r) => setTimeout(r, 80));
    controller.abort();
    const result = await handle.result;
    expect(result.aborted).toBe(true);
    expect(result.reason).toBe("abort");
    expect(result.lingeringPids).toEqual([]);
  });
});
