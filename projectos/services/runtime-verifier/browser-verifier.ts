/**
 * X7-C — Production headless browser / HTTP runtime verifier.
 *
 * Prefer Playwright (dynamically imported when installed) to capture console
 * errors, pageerror, failed network requests, DOM assertions, and optional
 * screenshots. Fall back to a zero-extra-dependency HTTP/HTML/JS smoke
 * verifier when Playwright is unavailable or `fallbackMode: "http"` is forced.
 * Never crashes CI when a browser binary is missing.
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

/**
 * Declarative assertion DSL for AgentToolLoop / orchestrator callers.
 * Prefer these helpers over hand-rolled `domAssertions` when possible.
 */
export type DeclarativeAssertion =
  | { kind: "expectText"; text: string; selector?: string }
  | {
      kind: "expectSelector";
      selector: string;
      textIncludes?: string;
      absent?: boolean;
    }
  | { kind: "expectNoConsoleErrors" }
  | { kind: "expectNoFailedRequests" };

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
  /**
   * Declarative assertion DSL (`expectText`, `expectSelector`,
   * `expectNoConsoleErrors`, `expectNoFailedRequests`).
   */
  assertions?: DeclarativeAssertion[];
  /** HTTP/body assertions (always applied on HTTP path; status also on Playwright). */
  httpAssertions?: HttpBodyAssertion;
  /** Optional screenshot path (Playwright only; ignored on HTTP fallback). */
  screenshotPath?: string;
  /** Collect console / pageerror / network failures (Playwright). Default true. */
  collectRuntimeErrors?: boolean;
  /**
   * When true (default), fail Playwright results that captured console.error /
   * pageerror / 4xx–5xx network failures even without declarative assertions.
   */
  failOnRuntimeErrors?: boolean;
  /** Injectable Playwright loader for tests. */
  loadPlaywright?: () => Promise<PlaywrightModule | null>;
  /** Injectable fetch for HTTP fallback tests. */
  fetchImpl?: typeof fetch;
  /** Injectable transport (highest priority — bypasses Playwright/HTTP selection). */
  transport?: BrowserVerifierTransport;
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
  /** Assertions that could not be observed in the active transport (HTTP smoke). */
  skippedAssertions?: string[];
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

/**
 * Mockable transport layer — Playwright/CDP or lightweight HTTP smoke.
 * Callers (and unit tests) can inject a custom transport without touching
 * Playwright loaders.
 */
export interface BrowserVerifierTransport {
  readonly kind: "playwright" | "http";
  verify(request: BrowserVerifyRequest): Promise<BrowserVerifyResult>;
}

// ---------------------------------------------------------------------------
// Constants / helpers
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 10_000;
const BODY_PREVIEW_MAX = 800;
/** Soft token budget for AgentToolLoop failure pivots (≈ chars/4). */
export const BROWSER_FAILURE_DIAGNOSTIC_MAX_TOKENS = 200;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function previewBody(text: string): string {
  if (text.length <= BODY_PREVIEW_MAX) return text;
  return text.slice(0, BODY_PREVIEW_MAX) + "…";
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + "…";
}

/** Rough tokens ≈ ceil(chars / 4). */
export function estimateBrowserDiagnosticTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function truncateToTokens(text: string, maxTokens: number): string {
  const cap =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : BROWSER_FAILURE_DIAGNOSTIC_MAX_TOKENS;
  if (estimateBrowserDiagnosticTokens(text) <= cap) return text;
  const maxChars = Math.max(1, cap * 4);
  return truncate(text, maxChars);
}

// ---------------------------------------------------------------------------
// Declarative assertion helpers
// ---------------------------------------------------------------------------

export function expectText(
  text: string,
  selector?: string,
): DeclarativeAssertion {
  return selector
    ? { kind: "expectText", text, selector }
    : { kind: "expectText", text };
}

export function expectSelector(
  selector: string,
  options?: { textIncludes?: string; absent?: boolean },
): DeclarativeAssertion {
  return {
    kind: "expectSelector",
    selector,
    ...(options?.textIncludes !== undefined
      ? { textIncludes: options.textIncludes }
      : {}),
    ...(options?.absent !== undefined ? { absent: options.absent } : {}),
  };
}

export function expectNoConsoleErrors(): DeclarativeAssertion {
  return { kind: "expectNoConsoleErrors" };
}

export function expectNoFailedRequests(): DeclarativeAssertion {
  return { kind: "expectNoFailedRequests" };
}

function expandDeclarativeAssertions(
  assertions: DeclarativeAssertion[] | undefined,
): {
  dom: DomAssertion[];
  requireNoConsoleErrors: boolean;
  requireNoFailedRequests: boolean;
} {
  const dom: DomAssertion[] = [];
  let requireNoConsoleErrors = false;
  let requireNoFailedRequests = false;
  for (const a of assertions ?? []) {
    if (a.kind === "expectText") {
      if (a.selector) {
        dom.push({ selector: a.selector, textIncludes: a.text });
      } else {
        // Body-wide text check via a synthetic "body" selector hint.
        dom.push({ selector: "body", textIncludes: a.text });
      }
    } else if (a.kind === "expectSelector") {
      dom.push({
        selector: a.selector,
        ...(a.textIncludes !== undefined
          ? { textIncludes: a.textIncludes }
          : {}),
        ...(a.absent !== undefined ? { absent: a.absent } : {}),
      });
    } else if (a.kind === "expectNoConsoleErrors") {
      requireNoConsoleErrors = true;
    } else if (a.kind === "expectNoFailedRequests") {
      requireNoFailedRequests = true;
    }
  }
  return { dom, requireNoConsoleErrors, requireNoFailedRequests };
}

function mergeDomAssertions(
  base: DomAssertion[] | undefined,
  extra: DomAssertion[],
): DomAssertion[] | undefined {
  if ((!base || base.length === 0) && extra.length === 0) return undefined;
  return [...(base ?? []), ...extra];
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
    headers instanceof Map ? headers : headerMapFromResponse(headers);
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
    errors.push(`expected status ${assertion.expectStatus}, got ${status}`);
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
 * - the upstream closes / AbortSignal fires.
 */
export async function drainStreamingBody(
  res: Response,
  options: {
    timeoutMs: number;
    maxBytes?: number;
    untilIncludes?: readonly string[];
    startedAt?: number;
    signal?: AbortSignal;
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
      if (options.signal?.aborted) {
        try {
          await reader.cancel("sse-client-abort");
        } catch {
          // ignore
        }
        break;
      }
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
        options.signal
          ? new Promise<{ kind: "abort" }>((resolve) => {
              if (options.signal!.aborted) {
                resolve({ kind: "abort" });
                return;
              }
              const onAbort = () => resolve({ kind: "abort" });
              options.signal!.addEventListener("abort", onAbort, { once: true });
            })
          : new Promise<{ kind: "never" }>(() => {}),
      ]);
      if (timer) clearTimeout(timer);
      if (timed.kind === "timeout" || timed.kind === "abort") {
        try {
          await reader.cancel(
            timed.kind === "abort" ? "sse-client-abort" : "sse-drain-timeout",
          );
        } catch {
          // ignore
        }
        break;
      }
      if (timed.kind === "never") break;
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
    const hasSelectorHint =
      bodyText.includes(a.selector.replace(/^[#.]/, "")) ||
      bodyText.includes(a.selector);
    if (a.absent) {
      if (a.textIncludes && bodyText.includes(a.textIncludes)) {
        errors.push(
          `expected absent text ${JSON.stringify(a.textIncludes)} for ${a.selector}`,
        );
      } else if (!a.textIncludes && hasSelectorHint) {
        errors.push(
          `expected absent selector hint ${JSON.stringify(a.selector)} (HTTP fallback)`,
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

/**
 * Lightweight HTML/JS smoke heuristics for HTTP mode when Playwright is absent.
 * Detects obvious inline throw / console.error markers without executing JS.
 */
function smokeScanHtmlForRuntimeErrors(bodyText: string): {
  consoleErrors: ConsoleMessage[];
  pageErrors: string[];
} {
  const consoleErrors: ConsoleMessage[] = [];
  const pageErrors: string[] = [];
  const consoleErrorRe = /console\.error\s*\(\s*["'`]([^"'`]{1,200})/giu;
  let match: RegExpExecArray | null;
  while ((match = consoleErrorRe.exec(bodyText)) !== null) {
    consoleErrors.push({ type: "error", text: match[1] ?? "console.error" });
  }
  const throwRe = /throw\s+new\s+Error\s*\(\s*["'`]([^"'`]{1,200})/giu;
  while ((match = throwRe.exec(bodyText)) !== null) {
    pageErrors.push(match[1] ?? "throw Error");
  }
  return { consoleErrors, pageErrors };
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

function applyRuntimeAssertions(
  result: Pick<
    BrowserVerifyResult,
    "consoleErrors" | "pageErrors" | "networkFailures" | "status"
  >,
  flags: {
    requireNoConsoleErrors: boolean;
    requireNoFailedRequests: boolean;
    failOnRuntimeErrors: boolean;
    mode: "playwright" | "http";
    collect: boolean;
  },
): { assertionErrors: string[]; skippedAssertions: string[] } {
  const assertionErrors: string[] = [];
  const skippedAssertions: string[] = [];

  const hasConsoleOrPage =
    result.pageErrors.length > 0 ||
    result.consoleErrors.some((c) => c.type === "error");
  const hasNetwork = result.networkFailures.length > 0;

  if (flags.requireNoConsoleErrors) {
    if (!flags.collect && flags.mode === "playwright") {
      skippedAssertions.push("expectNoConsoleErrors (collection disabled)");
    } else if (hasConsoleOrPage) {
      const detail =
        result.pageErrors[0] ??
        result.consoleErrors.find((c) => c.type === "error")?.text ??
        "console/page error";
      assertionErrors.push(`expectNoConsoleErrors: ${detail}`);
    }
  }

  if (flags.requireNoFailedRequests) {
    if (flags.mode === "http") {
      // Primary request is the only observable network signal in HTTP smoke.
      if (
        result.status !== undefined &&
        (result.status >= 400 || result.status < 200)
      ) {
        assertionErrors.push(
          `expectNoFailedRequests: primary status ${result.status}`,
        );
      }
    } else if (hasNetwork) {
      const n = result.networkFailures[0]!;
      assertionErrors.push(
        `expectNoFailedRequests: ${n.status ?? "fail"} ${n.url}`,
      );
    }
  }

  if (
    flags.failOnRuntimeErrors &&
    flags.collect &&
    flags.mode === "playwright" &&
    (hasConsoleOrPage || hasNetwork)
  ) {
    if (!flags.requireNoConsoleErrors && hasConsoleOrPage) {
      assertionErrors.push(
        `runtime console/pageerror: ${
          result.pageErrors[0] ??
          result.consoleErrors.find((c) => c.type === "error")?.text ??
          "error"
        }`,
      );
    }
    if (!flags.requireNoFailedRequests && hasNetwork) {
      const n = result.networkFailures[0]!;
      assertionErrors.push(
        `runtime network failure: ${n.status ?? "fail"} ${n.url}`,
      );
    }
  }

  return { assertionErrors, skippedAssertions };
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
  const expanded = expandDeclarativeAssertions(request.assertions);
  const domAssertions = mergeDomAssertions(
    request.domAssertions,
    expanded.dom,
  );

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
      ...applyDomAssertionsAsBody(bodyText, domAssertions),
    ];

    // Default: require 2xx when no explicit expectStatus.
    if (
      request.httpAssertions?.expectStatus === undefined &&
      (res.status < 200 || res.status >= 300)
    ) {
      assertionErrors.push(`unexpected HTTP status ${res.status}`);
    }

    const smoke = smokeScanHtmlForRuntimeErrors(bodyText);
    const networkFailures: NetworkFailure[] =
      res.status >= 400
        ? [
            {
              url: request.url,
              method,
              status: res.status,
            },
          ]
        : [];

    const runtime = applyRuntimeAssertions(
      {
        consoleErrors: smoke.consoleErrors,
        pageErrors: smoke.pageErrors,
        networkFailures,
        status: res.status,
      },
      {
        requireNoConsoleErrors: expanded.requireNoConsoleErrors,
        requireNoFailedRequests: expanded.requireNoFailedRequests,
        // HTTP smoke does not fail on heuristic console markers unless asked.
        failOnRuntimeErrors: false,
        mode: "http",
        collect: true,
      },
    );
    assertionErrors.push(...runtime.assertionErrors);

    const result: BrowserVerifyResult = {
      passed: assertionErrors.length === 0,
      mode: "http",
      url: request.url,
      status: res.status,
      responseTimeMs,
      bodyPreview: previewBody(bodyText),
      consoleErrors: smoke.consoleErrors,
      pageErrors: smoke.pageErrors,
      networkFailures,
      assertionErrors,
    };
    if (runtime.skippedAssertions.length > 0) {
      result.skippedAssertions = runtime.skippedAssertions;
    }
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
  const failOnRuntimeErrors = request.failOnRuntimeErrors !== false;
  const expanded = expandDeclarativeAssertions(request.assertions);
  const domAssertions = mergeDomAssertions(
    request.domAssertions,
    expanded.dom,
  );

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
        // Avoid recursive declarative expansion side-effects on transport.
        transport: undefined,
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

    for (const a of domAssertions ?? []) {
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
        assertionErrors.push(`missing selector ${JSON.stringify(a.selector)}`);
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

    const runtime = applyRuntimeAssertions(
      {
        consoleErrors,
        pageErrors,
        networkFailures,
        status,
      },
      {
        requireNoConsoleErrors: expanded.requireNoConsoleErrors,
        requireNoFailedRequests: expanded.requireNoFailedRequests,
        failOnRuntimeErrors,
        mode: "playwright",
        collect,
      },
    );
    assertionErrors.push(...runtime.assertionErrors);

    const result: BrowserVerifyResult = {
      passed: assertionErrors.length === 0,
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
    if (runtime.skippedAssertions.length > 0) {
      result.skippedAssertions = runtime.skippedAssertions;
    }
    if (!result.passed && assertionErrors.length > 0 && !result.error) {
      const runtimeOnly =
        runtime.assertionErrors.length > 0 &&
        assertionErrors.every((e) => runtime.assertionErrors.includes(e));
      if (runtimeOnly) {
        result.error =
          "Playwright captured runtime errors (console/page/network)";
      }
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
// Transport factories
// ---------------------------------------------------------------------------

export function createHttpTransport(
  fetchImpl?: typeof fetch,
): BrowserVerifierTransport {
  return {
    kind: "http",
    verify(request) {
      return verifyViaHttp({
        ...request,
        fallbackMode: "http",
        ...(fetchImpl ? { fetchImpl } : {}),
        transport: undefined,
      });
    },
  };
}

export function createPlaywrightTransport(
  pw: PlaywrightModule,
): BrowserVerifierTransport {
  return {
    kind: "playwright",
    verify(request) {
      return verifyViaPlaywright(
        { ...request, transport: undefined },
        pw,
      );
    },
  };
}

/**
 * Concise structured failure diagnostic for AgentToolLoop mid-run repair.
 * Always ≤ `maxTokens` (default 200). Pass results return a tiny OK line.
 */
export function formatBrowserFailureDiagnostic(
  result: BrowserVerifyResult,
  maxTokens: number = BROWSER_FAILURE_DIAGNOSTIC_MAX_TOKENS,
): string {
  if (result.passed) {
    return truncateToTokens(
      `PASS browser ${result.mode} status=${result.status ?? "n/a"} ${result.responseTimeMs}ms`,
      maxTokens,
    );
  }

  const lines: string[] = [];
  lines.push(
    `FAIL browser mode=${result.mode} status=${result.status ?? "?"} ${result.responseTimeMs}ms`,
  );
  lines.push(`url: ${truncate(result.url, 120)}`);
  if (result.error) {
    lines.push(`err: ${truncate(result.error.replace(/\s+/gu, " "), 140)}`);
  }
  for (const a of result.assertionErrors.slice(0, 4)) {
    lines.push(`assert: ${truncate(a.replace(/\s+/gu, " "), 140)}`);
  }
  for (const p of result.pageErrors.slice(0, 2)) {
    lines.push(`pageerror: ${truncate(p.replace(/\s+/gu, " "), 120)}`);
  }
  for (const c of result.consoleErrors
    .filter((m) => m.type === "error")
    .slice(0, 2)) {
    lines.push(`console: ${truncate(c.text.replace(/\s+/gu, " "), 120)}`);
  }
  for (const n of result.networkFailures.slice(0, 3)) {
    lines.push(
      `net: ${n.status ?? "fail"} ${truncate(n.url, 100)}${
        n.errorText ? ` (${truncate(n.errorText, 60)})` : ""
      }`,
    );
  }
  if (result.bodyPreview) {
    lines.push(
      `body: ${truncate(result.bodyPreview.replace(/\s+/gu, " "), 100)}`,
    );
  }
  return truncateToTokens(lines.join("\n"), maxTokens);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Verify a running web/API endpoint via Playwright (when available) or HTTP.
 * Gracefully degrades when Playwright/CDP is not installed — never throws for
 * missing browser binaries.
 */
export async function verifyBrowserEndpoint(
  request: BrowserVerifyRequest,
): Promise<BrowserVerifyResult> {
  try {
    if (request.transport) {
      return await request.transport.verify(request);
    }

    const mode = request.fallbackMode ?? "auto";

    if (mode === "http") {
      return await verifyViaHttp(request);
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
      return await verifyViaHttp(request);
    }

    return await verifyViaPlaywright(request, pw);
  } catch (error) {
    // Absolute last-resort guard so CI never crashes on unexpected throws.
    return {
      passed: false,
      mode: request.fallbackMode === "playwright" ? "playwright" : "http",
      url: request.url,
      responseTimeMs: 0,
      consoleErrors: [],
      pageErrors: [],
      networkFailures: [],
      assertionErrors: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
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
