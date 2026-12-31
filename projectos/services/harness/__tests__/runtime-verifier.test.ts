/**
 * V14-3 — unit coverage for the live runtime full-stack verifier.
 */
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  allocateFreePort,
  formatRuntimeVerificationDiagnostic,
  runRuntimeVerification,
} from "../runtime-verifier.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "runtime-verifier-"));
  disposers.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
}

function writeServer(dir: string, source: string, name = "server.mjs"): string {
  const path = join(dir, name);
  writeFileSync(path, source, "utf8");
  return name;
}

const HEALTHY_ECHO_SERVER = `
import http from "node:http";
const port = Number(process.env.PORT || 0);
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.url === "/api/echo" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ echo: body, tenant: req.headers["x-tenant-id"] ?? null }));
    });
    return;
  }
  res.writeHead(404);
  res.end("missing");
});
server.listen(port, "127.0.0.1", () => {
  console.log("ready on " + (server.address()?.port ?? port));
});
`.trim();

async function countListenersOnPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(true)); // in use
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(false)); // free
    });
  });
}

describe("runtime-verifier (V14-3)", () => {
  it("allocates distinct ephemeral ports", async () => {
    const a = await allocateFreePort();
    const b = await allocateFreePort();
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });

  it("boots a live server and passes HTTP JSON assertions", async () => {
    const cwd = tempDir();
    writeServer(cwd, HEALTHY_ECHO_SERVER);
    const result = await runRuntimeVerification({
      startCommand: "node server.mjs",
      cwd,
      port: 0,
      readyCheck: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
        readyTimeoutMs: 5_000,
      },
      httpAssertions: [
        {
          name: "health",
          method: "GET",
          path: "/health",
          expectStatus: 200,
          expectJsonSubset: { ok: true },
        },
        {
          name: "echo",
          method: "POST",
          path: "/api/echo",
          headers: {
            "content-type": "application/json",
            "x-tenant-id": "t1",
          },
          body: '{"msg":"hi"}',
          expectStatus: 200,
          expectJsonSubset: { echo: '{"msg":"hi"}', tenant: "t1" },
        },
      ],
      totalTimeoutMs: 15_000,
    });

    expect(result.passed, formatRuntimeVerificationDiagnostic(result)).toBe(
      true,
    );
    expect(result.port).toBeGreaterThan(0);
    expect(result.readyMs).not.toBeNull();
    expect(result.assertions).toHaveLength(2);
    expect(result.assertions.every((a) => a.passed)).toBe(true);

    // Guaranteed cleanup — port must be free after verification returns.
    await new Promise((r) => setTimeout(r, 600));
    expect(await countListenersOnPort(result.port!)).toBe(false);
  }, 20_000);

  it("produces a readable diagnostic when an assertion fails", async () => {
    const cwd = tempDir();
    writeServer(cwd, HEALTHY_ECHO_SERVER);
    const result = await runRuntimeVerification({
      startCommand: "node server.mjs",
      cwd,
      readyCheck: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
      },
      httpAssertions: [
        {
          name: "expect-404-on-health",
          method: "GET",
          path: "/health",
          expectStatus: 404,
        },
      ],
      totalTimeoutMs: 10_000,
    });

    expect(result.passed).toBe(false);
    expect(result.assertions[0]?.passed).toBe(false);
    const diag = formatRuntimeVerificationDiagnostic(result);
    expect(diag).toMatch(/FAILED/);
    expect(diag).toMatch(/expect-404-on-health/);
    expect(diag).toMatch(/expected status 404/);
  }, 15_000);

  it("captures stdout/stderr tails when the server crashes on startup", async () => {
    const cwd = tempDir();
    writeServer(
      cwd,
      `
console.error("boom-on-boot");
throw new Error("intentional-crash");
`.trim(),
    );
    const result = await runRuntimeVerification({
      startCommand: "node server.mjs",
      cwd,
      readyCheck: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
        readyTimeoutMs: 2_000,
      },
      httpAssertions: [],
      totalTimeoutMs: 5_000,
    });

    expect(result.passed).toBe(false);
    expect(result.error).toMatch(/exited before ready|timed out/i);
    expect(result.serverStderrTail).toMatch(/boom-on-boot|intentional-crash/);
  }, 10_000);

  it("times out when readiness never arrives", async () => {
    const cwd = tempDir();
    writeServer(
      cwd,
      `
import http from "node:http";
// Bind but never answer /health — readiness must time out.
const port = Number(process.env.PORT || 0);
http.createServer((req, res) => {
  if (req.url === "/other") { res.end("x"); return; }
  // hang forever on /health
}).listen(port, "127.0.0.1");
setInterval(() => {}, 60_000);
`.trim(),
    );
    const result = await runRuntimeVerification({
      startCommand: "node server.mjs",
      cwd,
      readyCheck: {
        kind: "http",
        url: "http://127.0.0.1:${port}/health",
        readyTimeoutMs: 800,
        pollIntervalMs: 50,
      },
      httpAssertions: [
        {
          name: "never-runs",
          method: "GET",
          path: "/health",
          expectStatus: 200,
        },
      ],
      totalTimeoutMs: 3_000,
    });

    expect(result.passed).toBe(false);
    expect(result.error).toMatch(/timed out/i);
    expect(result.assertions).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 700));
    if (result.port) {
      expect(await countListenersOnPort(result.port)).toBe(false);
    }
  }, 10_000);

  it("supports stdout-regex readiness and cleans up the process group", async () => {
    const cwd = tempDir();
    writeServer(
      cwd,
      `
import http from "node:http";
const port = Number(process.env.PORT || 0);
const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true }));
});
server.listen(port, "127.0.0.1", () => {
  console.log("SERVER_READY port=" + port);
});
`.trim(),
    );
    const result = await runRuntimeVerification({
      startCommand: "node server.mjs",
      cwd,
      readyCheck: {
        kind: "stdout",
        pattern: /SERVER_READY port=\d+/,
        readyTimeoutMs: 5_000,
      },
      httpAssertions: [
        {
          name: "root",
          method: "GET",
          path: "/",
          expectStatus: 200,
          expectJsonSubset: { ok: true },
        },
      ],
    });
    expect(result.passed, formatRuntimeVerificationDiagnostic(result)).toBe(
      true,
    );
    await new Promise((r) => setTimeout(r, 700));
    expect(await countListenersOnPort(result.port!)).toBe(false);
  }, 15_000);
});
