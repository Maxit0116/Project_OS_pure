/**
 * X2-B — Headless browser / HTTP runtime verifier.
 *
 * Prefer Playwright (dynamically imported when installed) to capture console
 * errors, pageerror, failed network requests, DOM assertions, and optional
 * screenshots. Fall back to a zero-extra-dependency HTTP/HTML verifier when
 * Playwright is unavailable or `fallbackMode: "http"` is forced.
 */

import { writeFile } from "node:fs/promises";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type BrowserFallbackMode = "auto" | "http" | "playwright";

export interface DomAssertion {
  /** CSS selector that must exist (and optionally match text). */
  selector: string;
  /** Substring that must appear in the element's textContent. */
  textIncludes?: string;
  /** When true, assert the selector is absent. */
  absent?: boolean;
}

export interface HttpBodyAssertion {
  /** Exact status code expected (default: any 2xx when omitted for HTTP mode). */
  expectStatus?: number;
  /** Substring that must appear in the response body. */
  bodyIncludes?: string;
  /** Substring that must NOT appear. */
  bodyExcludes?: string;
  /** Soft JSON parse check (response must be valid JSON object/array). */
  expectJson?: boolean;
  /** Soft HTML integrity: must contain a root tag (`<html` or `<!doctype`). */
  expectHtml?: boolean;
  /** JSON key subset when body is a JSON object. */
  expectJsonSubset?: Record<string, unknown>;
  /** Max acceptable response time in ms. */
  maxResponseTimeMs?: number;
  /**
   * Case-insensitive response header name → exact expected value.
   * Values are compared lower-cased (useful for Content-Type SSE checks).
   */
  expectHeaders?: Record<string, string>;
  /**
   * When true (or when expectHeaders request an event-stream Content-Type),
   * read the body as a bounded SSE drain instead of awaiting full stream end.
   */
  expectEventStream?: boolean;
  /** Required SSE event names (e.g. `ready`, `tick`, `done`). */
  expectSseEvents?: string[];
  /** Max bytes to drain from an SSE / streaming body (default 64 KiB). */
  maxStreamBytes?: number;
}

export interface BrowserVerifyRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Playwright navigation / HTTP timeout. */
  timeoutMs?: number;
  /** Force mode. Default `auto`: Playwright if importable, else HTTP. */
  fallbackMode?: BrowserFallbackMode;
  /** DOM assertions (Playwright path). HTTP path maps selector text via body. */
  domAssertions?: DomAssertion[];
  /** HTTP/body assertions (always applied on HTTP path; status also on Playwright). */
  httpAssertions?: HttpBodyAssertion;
  /** Optional screenshot path (Playwright only; ignored on HTTP fallback). */
  screenshotPath?: string;
  /** Collect console / pageerror / network failures (Playwright). Default true. */
  collectRuntimeErrors?: boolean;
  /** Injectable Playwright loader for tests. */
  loadPlaywright?: () => Promise<PlaywrightModule | null>;
  /** Injectable fetch for HTTP fallback tests. */
  fetchImpl?: typeof fetch;
}

export interface NetworkFailure {
  url: string;
  method?: string;
  status?: number;
  errorText?: string;
}

export interface ConsoleMessage {
  type: string;
  text: string;
}

export interface BrowserVerifyResult {
  passed: boolean;
  mode: "playwright" | "http";
  url: string;
  status?: number;
  responseTimeMs: number;
  bodyPreview?: string;
  consoleErrors: ConsoleMessage[];
  pageErrors: string[];
  networkFailures: NetworkFailure[];
  assertionErrors: string[];
  screenshotPath?: string;
  error?: string;
}

/** Minimal Playwright surface used by this module (avoids a hard dependency). */
export interface PlaywrightPage {
  on(event: "console", handler: (msg: { type(): string; text(): string }) => void): void;
  on(event: "pageerror", handler: (err: Error) => void): void;
  on(
    event: "requestfailed",
    handler: (req: {
      url(): string;
      method(): string;
      failure(): { errorText?: string } | null;
    }) => void,
  ): void;
  on(
    event: "response",
    handler: (res: {
      url(): string;
      status(): number;
      request(): { method(): string };
      ok(): boolean;
    }) => void,
  ): void;
  goto(
    url: string,
    options?: { waitUntil?: string; timeout?: number },
  ): Promise<{ status(): number | null } | null>;
  locator(selector: string): {
    count(): Promise<number>;
    textContent(options?: { timeout?: number }): Promise<string | null>;
  };
  screenshot(options: { path: string; fullPage?: boolean }): Promise<Buffer>;
  close(): Promise<void>;
}

export interface PlaywrightBrowser {
  newPage(): Promise<PlaywrightPage>;
  close(): Promise<void>;
}

export interface PlaywrightModule {
  chromium: {
    launch(options?: { headless?: boolean }): Promise<PlaywrightBrowser>;
  };
}

// ---------------------------------------------------------------------------
// Constants / helpers
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 10_000;
const BODY_PREVIEW_MAX = 800;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function previewBody(text: string): string {
  if (text.length <= BODY_PREVIEW_MAX) return text;
  return text.slice(0, BODY_PREVIEW_MAX) + "…";
}

function isJsonSubset(
  actual: unknown,
  expected: Record<string, unknown>,
): { ok: boolean; detail?: string } {
  if (actual === null || typeof actual !== "object" || Array.isArray(actual)) {
    return { ok: false, detail: "response body is not a JSON object" };
  }
  const obj = actual as Record<string, unknown>;
  for (const [key, want] of Object.entries(expected)) {
    if (!(key in obj)) {
      return { ok: false, detail: `missing key "${key}"` };
    }
    const got = obj[key];
    if (
      want !== null &&
      typeof want === "object" &&
      !Array.isArray(want) &&
      got !== null &&
      typeof got === "object" &&
      !Array.isArray(got)
    ) {
      const nested = isJsonSubset(got, want as Record<string, unknown>);
      if (!nested.ok) {
        return {
          ok: false,
          detail: `key "${key}": ${nested.detail ?? "subset mismatch"}`,
        };
      }
      continue;
    }
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      return {
        ok: false,
        detail: `key "${key}": expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`,
      };
    }
  }
  return { ok: true };
}

function headerMapFromResponse(headers: Headers): Map<string, string> {
  const map = new Map<string, string>();
  headers.forEach((value, key) => {
    map.set(key.toLowerCase(), value);
  });
  return map;
}

function applyHeaderAssertions(
  headers: Headers | Map<string, string>,
  assertion: HttpBodyAssertion | undefined,
): string[] {
  if (!assertion?.expectHeaders) return [];
  const errors: string[] = [];
  const lookup =
    headers instanceof Map
      ? headers
      : headerMapFromResponse(headers);
  for (const [name, want] of Object.entries(assertion.expectHeaders)) {
    const got = lookup.get(name.toLowerCase());
    if (got === undefined) {
      errors.push(`missing response header ${JSON.stringify(name)}`);
      continue;
    }
    if (got.toLowerCase() !== want.toLowerCase()) {
      errors.push(
        `header ${JSON.stringify(name)}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`,
      );
    }
  }
  return errors;
}

function applySseAssertions(
  bodyText: string,
  assertion: HttpBodyAssertion | undefined,
): string[] {
  if (!assertion) return [];
  const errors: string[] = [];
  const wantsStream =
    assertion.expectEventStream === true ||
    Boolean(
      assertion.expectHeaders &&
        Object.entries(assertion.expectHeaders).some(
          ([k, v]) =>
            k.toLowerCase() === "content-type" &&
            v.toLowerCase().includes("text/event-stream"),
        ),
    ) ||
    (assertion.expectSseEvents !== undefined &&
      assertion.expectSseEvents.length > 0);

  if (!wantsStream) return errors;

  // Reject one-shot JSON masquerading as an SSE endpoint (classic X4 fail mode).
  const trimmed = bodyText.trim();
  if (
    (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
    !trimmed.includes("event:")
  ) {
    errors.push("sse-stream: body looks like JSON, not text/event-stream frames");
  }

  for (const eventName of assertion.expectSseEvents ?? []) {
    const needle = `event: ${eventName}`;
    if (!bodyText.includes(needle)) {
      errors.push(`sse-stream: missing event ${JSON.stringify(eventName)}`);
    }
  }
  return errors;
}

function applyHttpAssertions(
  bodyText: string,
  status: number,
  responseTimeMs: number,
  assertion: HttpBodyAssertion | undefined,
  headers?: Headers | Map<string, string>,
): string[] {
  if (!assertion) return [];
  const errors: string[] = [];

  if (assertion.expectStatus !== undefined && status !== assertion.expectStatus) {
    errors.push(
      `expected status ${assertion.expectStatus}, got ${status}`,
    );
  }
  if (
    assertion.maxResponseTimeMs !== undefined &&
    responseTimeMs > assertion.maxResponseTimeMs
  ) {
    errors.push(
      `response time ${responseTimeMs}ms exceeds max ${assertion.maxResponseTimeMs}ms`,
    );
  }
  if (headers) {
    errors.push(...applyHeaderAssertions(headers, assertion));
  }
  errors.push(...applySseAssertions(bodyText, assertion));
  if (
    assertion.bodyIncludes !== undefined &&
    !bodyText.includes(assertion.bodyIncludes)
  ) {
    errors.push(
      `body missing substring ${JSON.stringify(assertion.bodyIncludes)}`,
    );
  }
  if (
    assertion.bodyExcludes !== undefined &&
    bodyText.includes(assertion.bodyExcludes)
  ) {
    errors.push(
      `body contains forbidden substring ${JSON.stringify(assertion.bodyExcludes)}`,
    );
  }
  if (assertion.expectHtml) {
    const lower = bodyText.slice(0, 512).toLowerCase();
    if (!lower.includes("<html") && !lower.includes("<!doctype")) {
      errors.push("response is not valid HTML (missing doctype/html)");
    }
  }
  if (assertion.expectJson || assertion.expectJsonSubset) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(bodyText) as unknown;
    } catch {
      errors.push("response body is not valid JSON");
      return errors;
    }
    if (assertion.expectJsonSubset) {
      const subset = isJsonSubset(parsed, assertion.expectJsonSubset);
      if (!subset.ok) {
        errors.push(subset.detail ?? "JSON subset mismatch");
      }
    }
  }
  return errors;
}

/**
 * Drain a potentially endless SSE/stream body until:
 * - all `untilIncludes` substrings appear, or
 * - maxBytes / remaining timeout is hit, or
 * - the upstream closes.
 */
export async function drainStreamingBody(
  res: Response,
  options: {
    timeoutMs: number;
    maxBytes?: number;
    untilIncludes?: readonly string[];
    startedAt?: number;
  },
): Promise<string> {
  const maxBytes = options.maxBytes ?? 64 * 1024;
  const startedAt = options.startedAt ?? Date.now();
  const until = options.untilIncludes ?? [];

  // Non-streaming / fully buffered responses (node-fetch polyfills, mocks).
  if (!res.body || typeof (res.body as ReadableStream).getReader !== "function") {
    return res.text();
  }

  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (text.length < maxBytes) {
      const remaining = options.timeoutMs - (Date.now() - startedAt);
      if (remaining <= 0) break;
      const readPromise = reader.read();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timed = await Promise.race([
        readPromise.then((chunk) => ({ kind: "chunk" as const, chunk })),
        new Promise<{ kind: "timeout" }>((resolve) => {
          timer = setTimeout(() => resolve({ kind: "timeout" }), remaining);
          timer.unref?.();
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (timed.kind === "timeout") {
        try {
          await reader.cancel("sse-drain-timeout");
        } catch {
          // ignore
        }
        break;
      }
      const { done, value } = timed.chunk;
      if (done) break;
      if (value && value.byteLength > 0) {
        text += decoder.decode(value, { stream: true });
        if (until.length > 0 && until.every((needle) => text.includes(needle))) {
          try {
            await reader.cancel("sse-drain-complete");
          } catch {
            // ignore
          }
          break;
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  text += decoder.decode();
  return text.slice(0, maxBytes);
}

function wantsStreamingDrain(assertion: HttpBodyAssertion | undefined): boolean {
  if (!assertion) return false;
  if (assertion.expectEventStream === true) return true;
  if (assertion.expectSseEvents && assertion.expectSseEvents.length > 0) {
    return true;
  }
  if (assertion.expectHeaders) {
    for (const [k, v] of Object.entries(assertion.expectHeaders)) {
      if (
        k.toLowerCase() === "content-type" &&
        v.toLowerCase().includes("text/event-stream")
      ) {
        return true;
      }
    }
  }
  return false;
}

function applyDomAssertionsAsBody(
  bodyText: string,
  assertions: DomAssertion[] | undefined,
): string[] {
  if (!assertions || assertions.length === 0) return [];
  const errors: string[] = [];
  for (const a of assertions) {
    // HTTP fallback: treat selector as a coarse HTML substring marker and
    // textIncludes as a body substring (no real DOM).
    const hasSelectorHint = bodyText.includes(
      a.selector.replace(/^[#.]/, ""),
    ) || bodyText.includes(a.selector);
    if (a.absent) {
      if (a.textIncludes && bodyText.includes(a.textIncludes)) {
        errors.push(
          `expected absent text ${JSON.stringify(a.textIncludes)} for ${a.selector}`,
        );
      }
      continue;
    }
    if (a.textIncludes) {
      if (!bodyText.includes(a.textIncludes)) {
        errors.push(
          `DOM/body missing text ${JSON.stringify(a.textIncludes)} (selector ${a.selector})`,
        );
      }
    } else if (!hasSelectorHint) {
      errors.push(
        `DOM/body missing selector hint ${JSON.stringify(a.selector)} (HTTP fallback)`,
      );
    }
  }
  return errors;
}

async function tryLoadPlaywright(
  loader?: () => Promise<PlaywrightModule | null>,
): Promise<PlaywrightModule | null> {
  if (loader) return loader();
  try {
    // Dynamic import via Function so tsc does not require playwright types
    // (optional peer — absent in most CI images).
    const dynamicImport = new Function(
      "specifier",
      "return import(specifier)",
    ) as (specifier: string) => Promise<PlaywrightModule>;
    const mod = await dynamicImport("playwright");
    if (typeof mod?.chromium?.launch === "function") return mod;
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// HTTP fallback verifier
// ---------------------------------------------------------------------------

async function verifyViaHttp(
  request: BrowserVerifyRequest,
): Promise<BrowserVerifyResult> {
  const started = Date.now();
  const fetchImpl = request.fetchImpl ?? fetch;
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const method = request.method ?? "GET";

  try {
    const init: RequestInit = {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      ...(request.headers ? { headers: request.headers } : {}),
      ...(request.body !== undefined ? { body: request.body } : {}),
    };
    const res = await fetchImpl(request.url, init);
    const untilIncludes: string[] = [];
    const httpAssertions = request.httpAssertions;
    if (httpAssertions?.bodyIncludes) {
      untilIncludes.push(httpAssertions.bodyIncludes);
    }
    for (const eventName of httpAssertions?.expectSseEvents ?? []) {
      untilIncludes.push(`event: ${eventName}`);
    }
    const bodyText = wantsStreamingDrain(httpAssertions)
      ? await drainStreamingBody(res, {
          timeoutMs,
          startedAt: started,
          maxBytes: httpAssertions?.maxStreamBytes,
          untilIncludes,
        })
      : await res.text();
    const responseTimeMs = Date.now() - started;
    const assertionErrors = [
      ...applyHttpAssertions(
        bodyText,
        res.status,
        responseTimeMs,
        request.httpAssertions,
        res.headers,
      ),
      ...applyDomAssertionsAsBody(bodyText, request.domAssertions),
    ];

    // Default: require 2xx when no explicit expectStatus.
    if (
      request.httpAssertions?.expectStatus === undefined &&
      (res.status < 200 || res.status >= 300)
    ) {
      assertionErrors.push(`unexpected HTTP status ${res.status}`);
    }

    const result: BrowserVerifyResult = {
      passed: assertionErrors.length === 0,
      mode: "http",
      url: request.url,
      status: res.status,
      responseTimeMs,
      bodyPreview: previewBody(bodyText),
      consoleErrors: [],
      pageErrors: [],
      networkFailures: [],
      assertionErrors,
    };
    return result;
  } catch (error) {
    const result: BrowserVerifyResult = {
      passed: false,
      mode: "http",
      url: request.url,
      responseTimeMs: Date.now() - started,
      consoleErrors: [],
      pageErrors: [],
      networkFailures: [],
      assertionErrors: [],
      error: error instanceof Error ? error.message : String(error),
    };
    return result;
  }
}

// ---------------------------------------------------------------------------
// Playwright verifier
// ---------------------------------------------------------------------------

async function verifyViaPlaywright(
  request: BrowserVerifyRequest,
  pw: PlaywrightModule,
): Promise<BrowserVerifyResult> {
  const started = Date.now();
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const collect = request.collectRuntimeErrors !== false;

  const consoleErrors: ConsoleMessage[] = [];
  const pageErrors: string[] = [];
  const networkFailures: NetworkFailure[] = [];
  const assertionErrors: string[] = [];

  let browser: PlaywrightBrowser | null = null;
  let status: number | undefined;
  let bodyPreview: string | undefined;
  let screenshotPath: string | undefined;

  try {
    browser = await pw.chromium.launch({ headless: true });
    const page = await browser.newPage();

    if (collect) {
      page.on("console", (msg) => {
        const type = msg.type();
        if (type === "error" || type === "warning") {
          consoleErrors.push({ type, text: msg.text() });
        }
      });
      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });
      page.on("requestfailed", (req) => {
        const failure: NetworkFailure = {
          url: req.url(),
          method: req.method(),
        };
        const detail = req.failure()?.errorText;
        if (detail) failure.errorText = detail;
        networkFailures.push(failure);
      });
      page.on("response", (res) => {
        if (res.status() >= 400) {
          networkFailures.push({
            url: res.url(),
            method: res.request().method(),
            status: res.status(),
          });
        }
      });
    }

    // Non-GET with body: use HTTP for the primary request, then optionally
    // open the URL in Playwright for DOM assertions.
    const method = (request.method ?? "GET").toUpperCase();
    if (method !== "GET" || request.body !== undefined) {
      const httpResult = await verifyViaHttp({
        ...request,
        fallbackMode: "http",
      });
      status = httpResult.status;
      bodyPreview = httpResult.bodyPreview;
      assertionErrors.push(...httpResult.assertionErrors);
      if (httpResult.error) {
        return {
          passed: false,
          mode: "playwright",
          url: request.url,
          ...(status !== undefined ? { status } : {}),
          responseTimeMs: Date.now() - started,
          ...(bodyPreview !== undefined ? { bodyPreview } : {}),
          consoleErrors,
          pageErrors,
          networkFailures,
          assertionErrors,
          error: httpResult.error,
        };
      }
    }

    const response = await page.goto(request.url, {
      waitUntil: "domcontentloaded",
      timeout: timeoutMs,
    });
    const navStatus = response?.status() ?? null;
    if (navStatus !== null) status = navStatus;

    if (request.httpAssertions) {
      // Re-fetch body via page content is heavy; apply status/timing only here
      // and rely on DOM assertions for content when in Playwright mode.
      const responseTimeMs = Date.now() - started;
      if (
        request.httpAssertions.expectStatus !== undefined &&
        status !== undefined &&
        status !== request.httpAssertions.expectStatus
      ) {
        assertionErrors.push(
          `expected status ${request.httpAssertions.expectStatus}, got ${status}`,
        );
      }
      if (
        request.httpAssertions.maxResponseTimeMs !== undefined &&
        responseTimeMs > request.httpAssertions.maxResponseTimeMs
      ) {
        assertionErrors.push(
          `response time ${responseTimeMs}ms exceeds max ${request.httpAssertions.maxResponseTimeMs}ms`,
        );
      }
    } else if (status !== undefined && (status < 200 || status >= 400)) {
      assertionErrors.push(`unexpected HTTP status ${status}`);
    }

    for (const a of request.domAssertions ?? []) {
      const loc = page.locator(a.selector);
      const count = await loc.count();
      if (a.absent) {
        if (count > 0) {
          assertionErrors.push(
            `expected selector ${JSON.stringify(a.selector)} to be absent`,
          );
        }
        continue;
      }
      if (count === 0) {
        assertionErrors.push(
          `missing selector ${JSON.stringify(a.selector)}`,
        );
        continue;
      }
      if (a.textIncludes !== undefined) {
        const text = (await loc.textContent({ timeout: timeoutMs })) ?? "";
        if (!text.includes(a.textIncludes)) {
          assertionErrors.push(
            `selector ${JSON.stringify(a.selector)} missing text ${JSON.stringify(a.textIncludes)}`,
          );
        }
      }
    }

    if (request.screenshotPath) {
      await page.screenshot({
        path: request.screenshotPath,
        fullPage: true,
      });
      screenshotPath = request.screenshotPath;
    }

    await page.close();

    const runtimeFailed =
      collect &&
      (pageErrors.length > 0 ||
        consoleErrors.some((c) => c.type === "error") ||
        networkFailures.length > 0);

    const result: BrowserVerifyResult = {
      passed: assertionErrors.length === 0 && !runtimeFailed,
      mode: "playwright",
      url: request.url,
      responseTimeMs: Date.now() - started,
      consoleErrors,
      pageErrors,
      networkFailures,
      assertionErrors,
    };
    if (status !== undefined) result.status = status;
    if (bodyPreview !== undefined) result.bodyPreview = bodyPreview;
    if (screenshotPath !== undefined) result.screenshotPath = screenshotPath;
    if (runtimeFailed && assertionErrors.length === 0) {
      result.error = "Playwright captured runtime errors (console/page/network)";
    }
    return result;
  } catch (error) {
    const result: BrowserVerifyResult = {
      passed: false,
      mode: "playwright",
      url: request.url,
      responseTimeMs: Date.now() - started,
      consoleErrors,
      pageErrors,
      networkFailures,
      assertionErrors,
      error: error instanceof Error ? error.message : String(error),
    };
    if (status !== undefined) result.status = status;
    return result;
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        // ignore
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Verify a running web/API endpoint via Playwright (when available) or HTTP.
 */
export async function verifyBrowserEndpoint(
  request: BrowserVerifyRequest,
): Promise<BrowserVerifyResult> {
  const mode = request.fallbackMode ?? "auto";

  if (mode === "http") {
    return verifyViaHttp(request);
  }

  const pw = await tryLoadPlaywright(request.loadPlaywright);
  if (!pw) {
    if (mode === "playwright") {
      return {
        passed: false,
        mode: "playwright",
        url: request.url,
        responseTimeMs: 0,
        consoleErrors: [],
        pageErrors: [],
        networkFailures: [],
        assertionErrors: [],
        error: "Playwright is not installed in this environment",
      };
    }
    return verifyViaHttp(request);
  }

  return verifyViaPlaywright(request, pw);
}

/**
 * Convenience: write a tiny marker file so callers can confirm screenshot
 * artifact plumbing without requiring a real PNG encoder in tests.
 */
export async function writeScreenshotPlaceholder(
  path: string,
  note: string,
): Promise<void> {
  await writeFile(path, note, "utf8");
  // Keep the event loop tick predictable for callers that race on fs.
  await sleep(0);
}
