/**
 * X2-B — pty-runner unit + live process-group lifecycle tests.
 */
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

import {
  allocateFreePort,
  appendRing,
  startPtyProcess,
  stripAnsi,
  type PtyRunnerHandle,
  type PtySpawnResult,
} from "../pty-runner.js";

const disposers: Array<() => void | Promise<void>> = [];
const handles: PtyRunnerHandle[] = [];

afterEach(async () => {
  while (handles.length > 0) {
    const h = handles.pop();
    if (h) await h.stop();
  }
  while (disposers.length > 0) {
    await disposers.pop()?.();
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pty-runner-"));
  disposers.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
}

function fakeChild(opts?: {
  pid?: number;
  stdoutChunks?: string[];
  exitAfterMs?: number;
  exitCode?: number;
}): PtySpawnResult {
  const child = new EventEmitter() as PtySpawnResult["child"] & EventEmitter;
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  Object.assign(child, {
    stdout,
    stderr,
    kill: (_signal?: NodeJS.Signals) => {
      queueMicrotask(() => child.emit("close", opts?.exitCode ?? 0, null));
      return true;
    },
  });
  // Leave pid undefined by default so stop() cannot signal a real process group.
  if (opts?.pid !== undefined) {
    Object.assign(child, { pid: opts.pid });
  }

  for (const chunk of opts?.stdoutChunks ?? []) {
    queueMicrotask(() => stdout.write(chunk));
  }
  if (opts?.exitAfterMs !== undefined) {
    setTimeout(() => {
      child.emit("close", opts.exitCode ?? 0, null);
    }, opts.exitAfterMs).unref();
  }

  return { child, pid: child.pid };
}

async function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(true));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(false));
    });
  });
}

const HEALTHY_SERVER = `
import http from "node:http";
const port = Number(process.env.PORT || 0);
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(404);
  res.end("missing");
});
server.listen(port, "127.0.0.1", () => {
  console.log("\\u001b[32mready on\\u001b[0m " + (server.address()?.port ?? port));
});
`.trim();

describe("pty-runner helpers", () => {
  it("strips ANSI escape codes", () => {
    expect(stripAnsi("\u001B[31mred\u001B[0m")).toBe("red");
  });

  it("keeps a bounded ring buffer", () => {
    expect(appendRing("abc", "def", 5)).toBe("bcdef");
    expect(appendRing("", "hello", 10)).toBe("hello");
  });

  it("allocates distinct ephemeral ports", async () => {
    const a = await allocateFreePort();
    const b = await allocateFreePort();
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });
});

describe("pty-runner injectable hooks", () => {
  it("waits for stdout readiness via injected spawn", async () => {
    const handle = await startPtyProcess({
      command: "fake-server",
      ready: { kind: "stdout", pattern: /ready on \d+/ },
      readyTimeoutMs: 2_000,
      hooks: {
        spawn: () =>
          fakeChild({
            stdoutChunks: ["boot…\n", "\u001b[32mready on 9999\u001b[0m\n"],
          }),
      },
    });
    handles.push(handle);

    const ready = await handle.waitUntilReady();
    expect(ready.ready).toBe(true);
    expect(ready.readyMs).not.toBeNull();
    expect(handle.logs().stdout).toContain("ready on 9999");
    expect(handle.logs().stdout).not.toContain("\u001b[");
    await handle.stop();
  });

  it("supports HTTP readiness via injectable probe", async () => {
    let probes = 0;
    const handle = await startPtyProcess({
      command: "fake",
      port: 5555,
      ready: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
      },
      readyTimeoutMs: 2_000,
      pollIntervalMs: 10,
      hooks: {
        spawn: () => fakeChild(),
        httpProbe: async (url) => {
          probes += 1;
          expect(url).toBe("http://127.0.0.1:5555/health");
          return probes >= 2 ? { ok: true, status: 200 } : { ok: false };
        },
      },
    });
    handles.push(handle);
    const ready = await handle.waitUntilReady();
    expect(ready.ready).toBe(true);
    expect(probes).toBeGreaterThanOrEqual(2);
    await handle.stop();
  });

  it("supports TCP readiness via injectable probe", async () => {
    const handle = await startPtyProcess({
      command: "fake",
      ready: { kind: "tcp", host: "127.0.0.1", port: 12345 },
      readyTimeoutMs: 1_000,
      pollIntervalMs: 10,
      hooks: {
        spawn: () => fakeChild(),
        tcpProbe: async (host, port) => host === "127.0.0.1" && port === 12345,
      },
    });
    handles.push(handle);
    const ready = await handle.waitUntilReady();
    expect(ready.ready).toBe(true);
    await handle.stop();
  });

  it("times out when readiness never arrives", async () => {
    const handle = await startPtyProcess({
      command: "fake",
      ready: { kind: "stdout", pattern: /never/ },
      readyTimeoutMs: 80,
      pollIntervalMs: 10,
      hooks: {
        spawn: () => fakeChild({ stdoutChunks: ["nope\n"] }),
      },
    });
    handles.push(handle);
    const ready = await handle.waitUntilReady();
    expect(ready.ready).toBe(false);
    expect(ready.error).toMatch(/timed out/i);
    await handle.stop();
  });
});

describe("pty-runner live Node HTTP server", () => {
  it("boots, probes HTTP readiness, and frees the port on stop", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), HEALTHY_SERVER, "utf8");

    const handle = await startPtyProcess({
      command: "node server.mjs",
      cwd,
      port: 0,
      ready: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
      },
      readyTimeoutMs: 8_000,
    });
    handles.push(handle);

    const ready = await handle.waitUntilReady();
    expect(ready.ready, ready.error).toBe(true);
    expect(handle.port).toBeGreaterThan(0);
    expect(handle.logs().stdout).toMatch(/ready on/);
    expect(handle.logs().stdout).not.toContain("\u001b[");

    const res = await fetch(`http://127.0.0.1:${handle.port}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const port = handle.port!;
    await handle.stop();
    await new Promise((r) => setTimeout(r, 700));
    expect(await portInUse(port)).toBe(false);
  }, 20_000);

  it("also becomes ready via stdout regex on a live server", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), HEALTHY_SERVER, "utf8");

    const handle = await startPtyProcess({
      command: process.execPath,
      args: ["server.mjs"],
      cwd,
      port: 0,
      ready: { kind: "stdout", pattern: /ready on \d+/ },
      readyTimeoutMs: 8_000,
    });
    handles.push(handle);

    const ready = await handle.waitUntilReady();
    expect(ready.ready, ready.error).toBe(true);
    await handle.stop();
  }, 20_000);
});
