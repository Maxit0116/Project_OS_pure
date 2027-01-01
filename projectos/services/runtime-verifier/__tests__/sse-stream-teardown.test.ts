/**
 * X5-C — live Node HTTP/SSE orchestrator integration + orphan-port teardown.
 */
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  RuntimeCheckOrchestrator,
  estimateRuntimeDiagnosticTokens,
  formatRuntimeFailureDiagnostic,
  runRuntimeSelfCheck,
} from "../runtime-check-orchestrator.js";
import { verifyBrowserEndpoint } from "../browser-verifier.js";
import { allocateFreePort } from "../pty-runner.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "runtime-sse-"));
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

const SSE_SERVER = `
import http from "node:http";
const port = Number(process.env.PORT || 0);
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
    res.write("event: tick\\ndata: {\\"n\\":1}\\n\\n");
    res.write("event: done\\ndata: {\\"ok\\":true}\\n\\n");
    // Keep the socket open briefly so drain must cancel after events appear.
    setTimeout(() => res.end(), 250);
    return;
  }
  if (req.url === "/api/events-json-bug") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, events: ["ready", "tick", "done"] }));
    return;
  }
  res.writeHead(404);
  res.end("missing");
});
server.listen(port, "127.0.0.1", () => {
  console.log("listening on " + (server.address()?.port ?? port));
});
`.trim();

describe("SSE stream verification + teardown", () => {
  it("drains a live SSE endpoint via HTTP verifier", async () => {
    const port = await allocateFreePort();
    const server = createServer((req, res) => {
      if (req.url === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
        });
        res.write('event: ready\ndata: {"ok":true}\n\n');
        res.write('event: tick\ndata: {"n":1}\n\n');
        res.write('event: done\ndata: {"ok":true}\n\n');
        setTimeout(() => res.end(), 100);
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

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/api/events`,
      fallbackMode: "http",
      timeoutMs: 5_000,
      httpAssertions: {
        expectStatus: 200,
        expectEventStream: true,
        expectHeaders: {
          "content-type": "text/event-stream; charset=utf-8",
        },
        expectSseEvents: ["ready", "tick", "done"],
        bodyIncludes: 'event: ready\ndata: {"ok":true}',
      },
    });

    expect(result.passed).toBe(true);
    expect(result.assertionErrors).toEqual([]);
    expect(result.bodyPreview).toContain("event: done");
  });

  it("fails JSON-masquerading SSE responses with a clear diagnostic", async () => {
    const port = await allocateFreePort();
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, events: ["ready"] }));
    });
    disposers.push(() => {
      server.close();
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/api/events`,
      fallbackMode: "http",
      httpAssertions: {
        expectStatus: 200,
        expectEventStream: true,
        expectHeaders: {
          "content-type": "text/event-stream; charset=utf-8",
        },
        expectSseEvents: ["ready"],
      },
    });

    expect(result.passed).toBe(false);
    expect(
      result.assertionErrors.some((e) => /header|sse-stream|JSON/i.test(e)),
    ).toBe(true);
  });

  it("orchestrates a live SSE server and tears down with no orphan port", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), SSE_SERVER, "utf8");

    const report = await new RuntimeCheckOrchestrator({
      id: "x5c-sse-live",
      fallbackMode: "http",
      totalTimeoutMs: 20_000,
      start: {
        command: "node server.mjs",
        cwd,
        port: 0,
        ready: {
          kind: "http",
          url: "http://127.0.0.1:${port}/health",
        },
        readyTimeoutMs: 8_000,
      },
      endpoints: [
        {
          name: "health",
          url: "http://127.0.0.1:${port}/health",
          httpAssertions: {
            expectStatus: 200,
            expectJsonSubset: { ok: true },
          },
        },
        {
          name: "sse-stream",
          url: "http://127.0.0.1:${port}/api/events",
          timeoutMs: 5_000,
          httpAssertions: {
            expectStatus: 200,
            expectEventStream: true,
            expectHeaders: {
              "content-type": "text/event-stream; charset=utf-8",
            },
            expectSseEvents: ["ready", "tick", "done"],
            bodyIncludes: 'event: ready\ndata: {"ok":true}',
          },
        },
      ],
    }).run();

    expect(report.passed).toBe(true);
    expect(report.verdict).toBe("pass");
    expect(report.port).toBeGreaterThan(0);
    expect(report.endpoints.every((e) => e.passed)).toBe(true);

    await new Promise((r) => setTimeout(r, 700));
    expect(await portInUse(report.port!)).toBe(false);
  }, 25_000);

  it("emits a ≤200-token failure diagnostic for SSE assertion failures", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), SSE_SERVER, "utf8");

    const report = await runRuntimeSelfCheck({
      id: "x5c-sse-fail",
      fallbackMode: "http",
      totalTimeoutMs: 15_000,
      start: {
        command: "node server.mjs",
        cwd,
        port: 0,
        ready: {
          kind: "http",
          url: "http://127.0.0.1:${port}/health",
        },
      },
      endpoints: [
        {
          name: "sse-stream",
          url: "http://127.0.0.1:${port}/api/events-json-bug",
          httpAssertions: {
            expectStatus: 200,
            expectEventStream: true,
            expectHeaders: {
              "content-type": "text/event-stream; charset=utf-8",
            },
            expectSseEvents: ["ready", "done"],
          },
        },
      ],
    });

    expect(report.passed).toBe(false);
    const diagnostic = formatRuntimeFailureDiagnostic(
      report,
      RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
    );
    expect(diagnostic).toMatch(/FAIL/i);
    expect(estimateRuntimeDiagnosticTokens(diagnostic)).toBeLessThanOrEqual(
      RUNTIME_FAILURE_DIAGNOSTIC_MAX_TOKENS,
    );

    await new Promise((r) => setTimeout(r, 700));
    if (report.port) {
      expect(await portInUse(report.port)).toBe(false);
    }
  }, 20_000);
});
