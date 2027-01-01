/**
 * X7-C — browser-verifier HTTP fallback + Playwright injection + declarative
 * assertions + ≤200-token diagnostics.
 */
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import {
  BROWSER_FAILURE_DIAGNOSTIC_MAX_TOKENS,
  createHttpTransport,
  createPlaywrightTransport,
  estimateBrowserDiagnosticTokens,
  expectNoConsoleErrors,
  expectNoFailedRequests,
  expectSelector,
  expectText,
  formatBrowserFailureDiagnostic,
  verifyBrowserEndpoint,
  type PlaywrightBrowser,
  type PlaywrightModule,
  type PlaywrightPage,
} from "../browser-verifier.js";
import { allocateFreePort } from "../pty-runner.js";

const servers: Server[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    if (!s) continue;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

type RequestListener = (
  req: IncomingMessage,
  res: ServerResponse,
) => void;

async function listen(
  handler: RequestListener,
): Promise<{ port: number; server: Server }> {
  const port = await allocateFreePort();
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  return { port, server };
}

function mockPlaywright(opts?: {
  status?: number;
  selectorText?: Record<string, string>;
  consoleErrors?: Array<{ type: string; text: string }>;
  pageErrors?: string[];
  networkFailures?: Array<{ url: string; status?: number }>;
  screenshotPaths?: string[];
}): PlaywrightModule {
  const status = opts?.status ?? 200;
  const selectorText = opts?.selectorText ?? {};
  const screenshotPaths = opts?.screenshotPaths ?? [];

  const page: PlaywrightPage = {
    on(event, handler) {
      if (event === "console") {
        for (const msg of opts?.consoleErrors ?? []) {
          (handler as (m: { type(): string; text(): string }) => void)({
            type: () => msg.type,
            text: () => msg.text,
          });
        }
      }
      if (event === "pageerror") {
        for (const err of opts?.pageErrors ?? []) {
          (handler as (e: Error) => void)(new Error(err));
        }
      }
      if (event === "response") {
        for (const n of opts?.networkFailures ?? []) {
          if (n.status !== undefined && n.status >= 400) {
            (
              handler as (res: {
                url(): string;
                status(): number;
                request(): { method(): string };
                ok(): boolean;
              }) => void
            )({
              url: () => n.url,
              status: () => n.status!,
              request: () => ({ method: () => "GET" }),
              ok: () => false,
            });
          }
        }
      }
    },
    async goto() {
      return { status: () => status };
    },
    locator(selector: string) {
      const text = selectorText[selector];
      return {
        async count() {
          return text === undefined ? 0 : 1;
        },
        async textContent() {
          return text ?? null;
        },
      };
    },
    async screenshot(options) {
      screenshotPaths.push(options.path);
      return Buffer.from("fake");
    },
    async close() {},
  };

  const browser: PlaywrightBrowser = {
    async newPage() {
      return page;
    },
    async close() {},
  };

  return {
    chromium: {
      async launch() {
        return browser;
      },
    },
  };
}

describe("browser-verifier HTTP fallback", () => {
  it("passes status, JSON subset, and response-time checks", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "demo" }));
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/api`,
      fallbackMode: "http",
      httpAssertions: {
        expectStatus: 200,
        expectJson: true,
        expectJsonSubset: { ok: true },
        maxResponseTimeMs: 5_000,
      },
    });

    expect(result.passed).toBe(true);
    expect(result.mode).toBe("http");
    expect(result.status).toBe(200);
    expect(result.assertionErrors).toEqual([]);
  });

  it("validates HTML integrity and bodyIncludes", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<!doctype html><html><body><h1 id='title'>Hello</h1></body></html>");
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/`,
      fallbackMode: "http",
      httpAssertions: {
        expectStatus: 200,
        expectHtml: true,
        bodyIncludes: "Hello",
      },
      domAssertions: [{ selector: "#title", textIncludes: "Hello" }],
    });

    expect(result.passed).toBe(true);
  });

  it("fails on unexpected status and records assertion errors", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(500);
      res.end("boom");
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/fail`,
      fallbackMode: "http",
      httpAssertions: { expectStatus: 200 },
    });

    expect(result.passed).toBe(false);
    expect(result.assertionErrors.some((e) => /status/.test(e))).toBe(true);
  });

  it("auto mode falls back to HTTP when Playwright is missing", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200);
      res.end("ok");
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/`,
      fallbackMode: "auto",
      loadPlaywright: async () => null,
      httpAssertions: { expectStatus: 200, bodyIncludes: "ok" },
    });

    expect(result.mode).toBe("http");
    expect(result.passed).toBe(true);
  });

  it("supports declarative expectText / expectSelector over HTTP smoke", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        "<!doctype html><html><body><main id='app'>Project OS Ready</main></body></html>",
      );
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/`,
      fallbackMode: "http",
      assertions: [
        expectText("Project OS Ready"),
        expectSelector("#app", { textIncludes: "Project OS Ready" }),
        expectNoFailedRequests(),
      ],
      httpAssertions: { expectStatus: 200, expectHtml: true },
    });

    expect(result.passed).toBe(true);
    expect(result.assertionErrors).toEqual([]);
  });

  it("HTTP smoke detects inline console.error / throw markers", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        `<!doctype html><html><body><script>
          console.error("inline boom");
          throw new Error("inline explode");
        </script></body></html>`,
      );
    });

    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/`,
      fallbackMode: "http",
      assertions: [expectNoConsoleErrors()],
    });

    expect(result.passed).toBe(false);
    expect(result.consoleErrors.some((c) => /inline boom/.test(c.text))).toBe(
      true,
    );
    expect(result.pageErrors.some((p) => /inline explode/.test(p))).toBe(true);
    expect(
      result.assertionErrors.some((e) => /expectNoConsoleErrors/.test(e)),
    ).toBe(true);
  });

  it("createHttpTransport is injectable and never throws on 5xx", async () => {
    const { port } = await listen((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(503);
      res.end("unavailable");
    });

    const transport = createHttpTransport();
    const result = await verifyBrowserEndpoint({
      url: `http://127.0.0.1:${port}/down`,
      transport,
      assertions: [expectNoFailedRequests()],
    });

    expect(result.mode).toBe("http");
    expect(result.passed).toBe(false);
    expect(result.networkFailures.some((n) => n.status === 503)).toBe(true);
  });
});

describe("browser-verifier Playwright path (injected)", () => {
  it("captures console/page/network errors and DOM assertions", async () => {
    const shots: string[] = [];
    const pw = mockPlaywright({
      status: 200,
      selectorText: { "h1.title": "Welcome" },
      consoleErrors: [{ type: "error", text: "boom in console" }],
      pageErrors: ["uncaught explode"],
      networkFailures: [{ url: "http://cdn.example/x.js", status: 404 }],
      screenshotPaths: shots,
    });

    const result = await verifyBrowserEndpoint({
      url: "http://127.0.0.1:9/",
      fallbackMode: "playwright",
      loadPlaywright: async () => pw,
      domAssertions: [{ selector: "h1.title", textIncludes: "Welcome" }],
      screenshotPath: "/tmp/x2b-shot.png",
    });

    expect(result.mode).toBe("playwright");
    expect(result.passed).toBe(false);
    expect(result.pageErrors).toContain("uncaught explode");
    expect(result.consoleErrors.some((c) => c.text.includes("boom"))).toBe(
      true,
    );
    expect(result.networkFailures.some((n) => n.status === 404)).toBe(true);
    expect(result.screenshotPath).toBe("/tmp/x2b-shot.png");
    expect(shots).toContain("/tmp/x2b-shot.png");
  });

  it("passes when DOM assertions hold and no runtime errors", async () => {
    const pw = mockPlaywright({
      status: 200,
      selectorText: { "#app": "Ready" },
    });

    const result = await verifyBrowserEndpoint({
      url: "http://example.test/",
      fallbackMode: "playwright",
      loadPlaywright: async () => pw,
      domAssertions: [{ selector: "#app", textIncludes: "Ready" }],
      httpAssertions: { expectStatus: 200 },
    });

    expect(result.passed).toBe(true);
    expect(result.assertionErrors).toEqual([]);
  });

  it("fails cleanly when Playwright mode is forced but unavailable", async () => {
    const result = await verifyBrowserEndpoint({
      url: "http://127.0.0.1:1/",
      fallbackMode: "playwright",
      loadPlaywright: async () => null,
    });
    expect(result.passed).toBe(false);
    expect(result.error).toMatch(/not installed/i);
  });

  it("honors expectNoConsoleErrors / expectNoFailedRequests declaratively", async () => {
    const pw = mockPlaywright({
      status: 200,
      selectorText: { "#ok": "yes" },
      consoleErrors: [{ type: "error", text: "bad" }],
      networkFailures: [{ url: "http://x/missing.js", status: 404 }],
    });

    const result = await verifyBrowserEndpoint({
      url: "http://example.test/",
      fallbackMode: "playwright",
      loadPlaywright: async () => pw,
      assertions: [
        expectSelector("#ok", { textIncludes: "yes" }),
        expectNoConsoleErrors(),
        expectNoFailedRequests(),
      ],
      // Declarative assertions alone drive failure; disable auto runtime fail
      // duplication noise by relying on expect* helpers.
      failOnRuntimeErrors: false,
    });

    expect(result.passed).toBe(false);
    expect(
      result.assertionErrors.some((e) => /expectNoConsoleErrors/.test(e)),
    ).toBe(true);
    expect(
      result.assertionErrors.some((e) => /expectNoFailedRequests/.test(e)),
    ).toBe(true);
  });

  it("createPlaywrightTransport wraps an injected module", async () => {
    const pw = mockPlaywright({
      status: 200,
      selectorText: { "body": "hi" },
    });
    const transport = createPlaywrightTransport(pw);
    const result = await verifyBrowserEndpoint({
      url: "http://example.test/",
      transport,
      assertions: [expectText("hi", "body"), expectNoConsoleErrors()],
    });
    expect(result.mode).toBe("playwright");
    expect(result.passed).toBe(true);
  });
});

describe("browser-verifier failure diagnostics", () => {
  it("formats ≤200-token actionable diagnostics for AgentToolLoop", async () => {
    const pw = mockPlaywright({
      status: 500,
      consoleErrors: [{ type: "error", text: "TypeError: x is not a function" }],
      pageErrors: ["Uncaught ReferenceError: foo is not defined"],
      networkFailures: [
        { url: "http://127.0.0.1:9/api/boom", status: 500 },
        { url: "http://cdn.example/app.js", status: 404 },
      ],
    });

    const result = await verifyBrowserEndpoint({
      url: "http://127.0.0.1:9/app",
      fallbackMode: "playwright",
      loadPlaywright: async () => pw,
      assertions: [
        expectSelector("#missing"),
        expectNoConsoleErrors(),
        expectNoFailedRequests(),
      ],
    });

    expect(result.passed).toBe(false);
    const diagnostic = formatBrowserFailureDiagnostic(result);
    expect(diagnostic).toMatch(/FAIL/);
    expect(diagnostic).toMatch(/console:|pageerror:|net:|assert:/);
    expect(estimateBrowserDiagnosticTokens(diagnostic)).toBeLessThanOrEqual(
      BROWSER_FAILURE_DIAGNOSTIC_MAX_TOKENS,
    );
  });

  it("pass diagnostics stay tiny", () => {
    const diagnostic = formatBrowserFailureDiagnostic({
      passed: true,
      mode: "http",
      url: "http://127.0.0.1:1/",
      status: 200,
      responseTimeMs: 12,
      consoleErrors: [],
      pageErrors: [],
      networkFailures: [],
      assertionErrors: [],
    });
    expect(diagnostic).toMatch(/^PASS/);
    expect(estimateBrowserDiagnosticTokens(diagnostic)).toBeLessThanOrEqual(40);
  });
});
