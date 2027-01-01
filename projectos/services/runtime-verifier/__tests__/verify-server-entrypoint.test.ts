/**
 * X7-C — verifyServerEntrypoint live Node HTTP/SSE AbortController drain +
 * orphan-process / port teardown assertions.
 */
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  estimateRuntimeDiagnosticTokens,
  inferNodeEntrypointCommand,
  verifyServerEntrypoint,
  verifySseAbortDrain,
} from "../runtime-check-orchestrator.js";
import { allocateFreePort } from "../pty-runner.js";
import {
  expectSelector,
  expectText,
} from "../browser-verifier.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "runtime-entrypoint-"));
  disposers.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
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

const SSE_APP = `
import http from "node:http";
const port = Number(process.env.PORT || 0);
const html = "<!doctype html><html><body><main id='app'>Project OS Ready</main></body></html>";
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.url === "/api/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write("event: ready\\ndata: {\\"ok\\":true}\\n\\n");
    const timer = setInterval(() => {
      res.write("event: tick\\ndata: {\\"n\\":1}\\n\\n");
    }, 30);
    req.on("close", () => {
      clearInterval(timer);
      try { res.end(); } catch {}
    });
    return;
  }
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
    return;
  }
  res.writeHead(404);
  res.end("missing");
});
server.listen(port, "127.0.0.1", () => {
  console.log("listening on " + (server.address()?.port ?? port));
});
`.trim();

describe("inferNodeEntrypointCommand", () => {
  it("uses node for .mjs/.js and strip-types for .ts", () => {
    const mjs = inferNodeEntrypointCommand("/tmp/server.mjs");
    expect(mjs.command).toBe(process.execPath);
    expect(mjs.args).toEqual(["/tmp/server.mjs"]);

    const ts = inferNodeEntrypointCommand("/workspace/server.ts");
    expect(ts.command).toBe(process.execPath);
    expect(ts.args[0]).toBe("--experimental-strip-types");
    expect(ts.args[1]).toBe("/workspace/server.ts");
  });
});

describe("verifySseAbortDrain", () => {
  it("opens a live SSE stream and aborts cleanly via AbortController", async () => {
    const port = await allocateFreePort();
    const server = createServer((req, res) => {
      if (req.url === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
        });
        res.write('event: ready\ndata: {"ok":true}\n\n');
        const timer = setInterval(() => {
          res.write('event: tick\ndata: {"n":1}\n\n');
        }, 20);
        req.on("close", () => {
          clearInterval(timer);
          try {
            res.end();
          } catch {
            // ignore
          }
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    disposers.push(() => {
      server.close();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    });

    const result = await verifySseAbortDrain(
      `http://127.0.0.1:${port}/api/events`,
      {
        timeoutMs: 5_000,
        expectSseEvents: ["ready"],
        abortAfterMs: 60,
      },
    );

    expect(result.opened).toBe(true);
    expect(result.drained).toBe(true);
    expect(result.abortedCleanly).toBe(true);
    expect(result.bytesRead).toBeGreaterThan(0);
    expect(result.bodyPreview).toContain("event: ready");
  });
});

describe("verifyServerEntrypoint", () => {
  it("starts server.mjs, probes health+SSE, aborts drain, tears down with no orphans", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), SSE_APP, "utf8");

    const result = await verifyServerEntrypoint(cwd, "server.mjs", {
      fallbackMode: "http",
      totalTimeoutMs: 25_000,
      requestTimeoutMs: 5_000,
      expectSseEvents: ["ready"],
      sseAbortGraceMs: 50,
      killGraceMs: 400,
      extraEndpoints: [
        {
          name: "home",
          url: "http://127.0.0.1:${port}/",
          assertions: [
            expectText("Project OS Ready"),
            expectSelector("#app", { textIncludes: "Project OS Ready" }),
          ],
          httpAssertions: {
            expectStatus: 200,
            expectHtml: true,
            bodyIncludes: "Project OS Ready",
          },
        },
      ],
    });

    expect(result.healthOk).toBe(true);
    expect(result.sseOpened).toBe(true);
    expect(result.sseAbortDrained).toBe(true);
    expect(result.processExited).toBe(true);
    expect(result.orphanPortReleased).toBe(true);
    expect(result.hangingOpenHandles).toBe(false);
    expect(result.unhandledRejection).toBe(false);
    expect(result.passed).toBe(true);
    expect(result.port).toBeGreaterThan(0);
    expect(result.report.verdict).toBe("pass");
    expect(result.report.endpoints.some((e) => e.name === "home" && e.passed)).toBe(
      true,
    );

    await new Promise((r) => setTimeout(r, 200));
    expect(await portInUse(result.port!)).toBe(false);
  }, 35_000);

  it("fails clearly when entrypoint is missing", async () => {
    const cwd = tempDir();
    const result = await verifyServerEntrypoint(cwd, "missing-server.mjs", {
      totalTimeoutMs: 3_000,
      ssePath: null,
    });
    expect(result.passed).toBe(false);
    expect(result.report.errors.some((e) => /not found/i.test(e))).toBe(true);
    expect(estimateRuntimeDiagnosticTokens(result.diagnostic)).toBeLessThanOrEqual(
      RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
    );
  });

  it("skips SSE when ssePath is null and still tears down cleanly", async () => {
    const cwd = tempDir();
    writeFileSync(
      join(cwd, "server.mjs"),
      `
import http from "node:http";
const port = Number(process.env.PORT || 0);
http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200);
    res.end("ok");
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(port, "127.0.0.1", function () {
  console.log("listening on " + this.address().port);
});
`.trim(),
      "utf8",
    );

    const result = await verifyServerEntrypoint(cwd, "server.mjs", {
      ssePath: null,
      fallbackMode: "http",
      totalTimeoutMs: 15_000,
      killGraceMs: 300,
    });

    expect(result.passed).toBe(true);
    expect(result.healthOk).toBe(true);
    expect(result.sseOpened).toBe(true);
    expect(result.sseAbortDrained).toBe(true);
    expect(result.orphanPortReleased).toBe(true);
    expect(result.processExited).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    if (result.port) {
      expect(await portInUse(result.port)).toBe(false);
    }
  }, 20_000);
});
