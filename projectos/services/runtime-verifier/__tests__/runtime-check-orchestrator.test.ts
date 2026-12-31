/**
 * X2-B — orchestrator integration: real Node HTTP server spawn + readiness +
 * HTTP verification + guaranteed teardown + compact report.
 */
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  RUNTIME_REPORT_SUMMARY_MAX_CHARS,
  runRuntimeSelfCheck,
} from "../runtime-check-orchestrator.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "runtime-orch-"));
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

const APP_SERVER = `
import http from "node:http";
const port = Number(process.env.PORT || 0);
const html = "<!doctype html><html><body><main id='app'>Project OS Ready</main></body></html>";
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, version: 1 }));
    return;
  }
  if (req.url === "/api/echo" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ echo: body }));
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

describe("runtime-check-orchestrator", () => {
  it("spawns a live server, verifies endpoints, tears down cleanly", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), APP_SERVER, "utf8");

    const report = await runRuntimeSelfCheck({
      id: "x2b-live",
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
          name: "health-json",
          url: "http://127.0.0.1:${port}/health",
          httpAssertions: {
            expectStatus: 200,
            expectJson: true,
            expectJsonSubset: { ok: true },
          },
        },
        {
          name: "home-html",
          url: "http://127.0.0.1:${port}/",
          httpAssertions: {
            expectStatus: 200,
            expectHtml: true,
            bodyIncludes: "Project OS Ready",
          },
          domAssertions: [
            { selector: "#app", textIncludes: "Project OS Ready" },
          ],
        },
        {
          name: "echo",
          url: "http://127.0.0.1:${port}/api/echo",
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"ping":1}',
          httpAssertions: {
            expectStatus: 200,
            expectJsonSubset: { echo: '{"ping":1}' },
          },
        },
      ],
    });

    expect(report.verdict).toBe("pass");
    expect(report.passed).toBe(true);
    expect(report.port).toBeGreaterThan(0);
    expect(report.readyMs).not.toBeNull();
    expect(report.endpoints).toHaveLength(3);
    expect(report.endpoints.every((e) => e.passed)).toBe(true);
    expect(report.summary.length).toBeLessThanOrEqual(
      RUNTIME_REPORT_SUMMARY_MAX_CHARS,
    );
    expect(report.summaryJson.length).toBeLessThanOrEqual(
      RUNTIME_REPORT_SUMMARY_MAX_CHARS,
    );
    expect(report.summary).toMatch(/PASS/i);

    await new Promise((r) => setTimeout(r, 700));
    expect(await portInUse(report.port!)).toBe(false);
  }, 25_000);

  it("emits a compact fail report with failing URLs and log tail", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), APP_SERVER, "utf8");

    const report = await runRuntimeSelfCheck({
      id: "x2b-fail",
      fallbackMode: "http",
      totalTimeoutMs: 15_000,
      start: {
        command: "node server.mjs",
        cwd,
        port: 0,
        ready: {
          kind: "stdout",
          pattern: /listening on \d+/,
        },
        readyTimeoutMs: 8_000,
      },
      endpoints: [
        {
          name: "expect-wrong-status",
          url: "http://127.0.0.1:${port}/health",
          httpAssertions: { expectStatus: 201 },
        },
      ],
    });

    expect(report.verdict).toBe("fail");
    expect(report.passed).toBe(false);
    expect(report.failingUrls.length).toBeGreaterThan(0);
    expect(report.errors.length).toBeGreaterThan(0);
    expect(report.summary).toMatch(/FAIL/i);
    expect(report.summary).toContain("Failing URLs");
    expect(report.summary.length).toBeLessThanOrEqual(
      RUNTIME_REPORT_SUMMARY_MAX_CHARS,
    );

    await new Promise((r) => setTimeout(r, 700));
    if (report.port) {
      expect(await portInUse(report.port)).toBe(false);
    }
  }, 20_000);

  it("runs an injectable build hook before start", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, "server.mjs"), APP_SERVER, "utf8");
    let built = false;

    const report = await runRuntimeSelfCheck({
      id: "x2b-build",
      fallbackMode: "http",
      build: {
        command: "node",
        args: ["-e", "process.exit(0)"],
        cwd,
      },
      hooks: {
        runBuild: async () => {
          built = true;
          return {
            ok: true,
            exitCode: 0,
            stdout: "build ok\n",
            stderr: "",
          };
        },
      },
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
          name: "health",
          url: "http://127.0.0.1:${port}/health",
          httpAssertions: { expectStatus: 200 },
        },
      ],
    });

    expect(built).toBe(true);
    expect(report.buildOk).toBe(true);
    expect(report.passed).toBe(true);
  }, 20_000);

  it("fails the report when build hook fails and skips start", async () => {
    const report = await runRuntimeSelfCheck({
      id: "x2b-build-fail",
      fallbackMode: "http",
      build: { command: "false" },
      hooks: {
        runBuild: async () => ({
          ok: false,
          exitCode: 1,
          stdout: "",
          stderr: "compile error",
          error: "Build exited with code 1",
        }),
      },
      endpoints: [
        {
          name: "never",
          url: "http://127.0.0.1:9/",
          httpAssertions: { expectStatus: 200 },
        },
      ],
    });

    expect(report.passed).toBe(false);
    expect(report.buildOk).toBe(false);
    expect(report.endpoints).toHaveLength(0);
    expect(report.errors[0]).toMatch(/Build/i);
    expect(report.logTail.stderr).toContain("compile error");
  });
});
