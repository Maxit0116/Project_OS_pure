import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GrokBuildAdapter,
  grokBuildAsLegacyRuntimeFacade,
  redactGrokBuildSecrets,
  type GrokBuildFetchImpl,
} from "../grok-build-adapter.js";
import {
  lookupRuntimeSession,
  runtimeSessionsPath,
} from "../session-store.js";
import type { RuntimeStreamEvent } from "../types.js";

const SECRET = "gb_test_secret_key_DO_NOT_LEAK_12345";
const BASE = "https://api.test.grok-build.local";

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  delete process.env.GROK_BUILD_API_KEY;
  delete process.env.CURSOR_API_KEY;
  delete process.env.GROK_BUILD_API_URL;
  delete process.env.GROK_BUILD_REPOSITORY_URL;
});

beforeEach(() => {
  delete process.env.GROK_BUILD_API_KEY;
  delete process.env.CURSOR_API_KEY;
  delete process.env.GROK_BUILD_API_URL;
  delete process.env.GROK_BUILD_REPOSITORY_URL;
});

function tempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "pos-grok-build-"));
  temps.push(dir);
  return dir;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function textResponse(body: string, status: number): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}

type MockRoute = {
  method: string;
  path: string | RegExp;
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>;
};

function createMockFetch(routes: MockRoute[]): {
  fetchImpl: GrokBuildFetchImpl;
  calls: Array<{ method: string; url: string; authorization?: string; body?: string }>;
} {
  const calls: Array<{
    method: string;
    url: string;
    authorization?: string;
    body?: string;
  }> = [];
  const fetchImpl: GrokBuildFetchImpl = async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const authorization =
      typeof init?.headers === "object" &&
      init.headers !== null &&
      "Authorization" in (init.headers as Record<string, string>)
        ? (init.headers as Record<string, string>).Authorization
        : undefined;
    calls.push({
      method,
      url: url.toString(),
      ...(authorization ? { authorization } : {}),
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    });
    for (const route of routes) {
      const pathOk =
        typeof route.path === "string"
          ? url.pathname === route.path
          : route.path.test(url.pathname);
      if (route.method.toUpperCase() === method && pathOk) {
        return route.handler(url, init);
      }
    }
    return textResponse(`no mock for ${method} ${url.pathname}`, 404);
  };
  return { fetchImpl, calls };
}

describe("redactGrokBuildSecrets", () => {
  it("strips raw API keys and Authorization headers", () => {
    const raw = `Authorization: Bearer ${SECRET}; api_key=${SECRET}`;
    const out = redactGrokBuildSecrets(raw, SECRET);
    expect(out).not.toContain(SECRET);
    expect(out).toMatch(/\[redacted\]/i);
  });
});

describe("GrokBuildAdapter preflight", () => {
  it("fails when GROK_BUILD_API_KEY / CURSOR_API_KEY are unset with an actionable non-secret message", async () => {
    delete process.env.CURSOR_API_KEY;
    const adapter = new GrokBuildAdapter({
      baseUrl: BASE,
      fetchImpl: async () => {
        throw new Error("network should not be called");
      },
    });
    const probe = await adapter.checkAvailability();
    expect(probe.available).toBe(false);
    expect(probe.detail).toMatch(/GROK_BUILD_API_KEY \(or CURSOR_API_KEY\) is unset/i);
    expect(JSON.stringify(probe)).not.toContain(SECRET);
  });

  it("succeeds when apiKey is provided via constructor without probing models", async () => {
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      probeModels: false,
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    const probe = await adapter.probe();
    expect(probe.available).toBe(true);
    expect(probe.detail).toContain(BASE);
    expect(JSON.stringify(probe)).not.toContain(SECRET);
  });
});

describe("GrokBuildAdapter REST client", () => {
  it("listModels normalizes id/name/params from GET /v1/models", async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "GET",
        path: "/v1/models",
        handler: () =>
          jsonResponse({
            items: [
              {
                id: "composer-2",
                displayName: "Composer 2",
                parameters: [
                  {
                    id: "fast",
                    values: [{ value: "true" }, { value: "false" }],
                  },
                ],
                variants: [
                  {
                    params: [{ id: "fast", value: "true" }],
                    displayName: "Composer 2",
                    isDefault: true,
                  },
                ],
              },
            ],
          }),
      },
    ]);
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
    });
    const models = await adapter.listModels();
    expect(models).toEqual([
      {
        id: "composer-2",
        name: "Composer 2",
        params: [{ id: "fast", value: "true" }],
        parameters: expect.any(Array),
      },
    ]);
    expect(calls[0]?.authorization).toBe(`Bearer ${SECRET}`);
    expect(calls[0]?.url).toBe(`${BASE}/v1/models`);
  });

  it("launchAgent posts prompt/repos/model/autoCreatePR and returns ids", async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents",
        handler: (_url, init) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            prompt: { text: string };
            repos: Array<{ url: string; startingRef?: string }>;
            model: { id: string; params?: Array<{ id: string; value: string }> };
            autoCreatePR?: boolean;
          };
          expect(body.prompt.text).toBe("Add README");
          expect(body.repos[0]?.url).toBe("https://github.com/org/repo");
          expect(body.repos[0]?.startingRef).toBe("main");
          expect(body.model.id).toBe("composer-2");
          expect(body.autoCreatePR).toBe(true);
          return jsonResponse({
            agent: {
              id: "bc-agent-1",
              status: "ACTIVE",
              url: "https://cursor.com/agents/bc-agent-1",
              latestRunId: "run-1",
            },
            run: { id: "run-1", agentId: "bc-agent-1", status: "CREATING" },
          });
        },
      },
    ]);
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
      repositoryUrl: "https://github.com/org/repo",
      baseRef: "main",
      model: { id: "composer-2", params: [{ id: "fast", value: "true" }] },
      autoCreatePr: true,
    });
    const launched = await adapter.launchAgent({ prompt: "Add README" });
    expect(launched).toEqual({
      agentId: "bc-agent-1",
      runId: "run-1",
      status: "CREATING",
      url: "https://cursor.com/agents/bc-agent-1",
    });
    expect(calls).toHaveLength(1);
  });

  it("sendFollowup creates a run via POST /v1/agents/{id}/runs", async () => {
    const { fetchImpl } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents/bc-agent-1/runs",
        handler: () =>
          jsonResponse({
            run: {
              id: "run-2",
              agentId: "bc-agent-1",
              status: "CREATING",
            },
          }),
      },
    ]);
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
    });
    const follow = await adapter.sendFollowup("bc-agent-1", "Also add tests");
    expect(follow).toMatchObject({
      agentId: "bc-agent-1",
      runId: "run-2",
      status: "CREATING",
    });
  });

  it("cancelAgent / stop posts the cancel endpoint", async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents/bc-agent-1/runs/run-9/cancel",
        handler: () => jsonResponse({ id: "run-9" }),
      },
    ]);
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
    });
    const cancelled = await adapter.cancelAgent("bc-agent-1", { runId: "run-9" });
    expect(cancelled).toEqual({ agentId: "bc-agent-1", runId: "run-9" });
    const stopped = await adapter.stop("bc-agent-1", { runId: "run-9" });
    expect(stopped.runId).toBe("run-9");
    expect(calls.every((c) => c.url.includes("/cancel"))).toBe(true);
  });

  it("getAgent returns status/branch/prUrl/summary from agent + latest run", async () => {
    const { fetchImpl } = createMockFetch([
      {
        method: "GET",
        path: "/v1/agents/bc-agent-1",
        handler: () =>
          jsonResponse({
            id: "bc-agent-1",
            status: "ACTIVE",
            name: "Add README",
            url: "https://cursor.com/agents/bc-agent-1",
            latestRunId: "run-1",
            autoCreatePR: true,
          }),
      },
      {
        method: "GET",
        path: "/v1/agents/bc-agent-1/runs/run-1",
        handler: () =>
          jsonResponse({
            id: "run-1",
            agentId: "bc-agent-1",
            status: "FINISHED",
            result: "Added README.md",
            git: {
              branches: [
                {
                  repoUrl: "github.com/org/repo",
                  branch: "cursor/add-readme",
                  prUrl: "https://github.com/org/repo/pull/12",
                },
              ],
            },
          }),
      },
    ]);
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
    });
    const snap = await adapter.getAgent("bc-agent-1");
    expect(snap).toMatchObject({
      agentId: "bc-agent-1",
      status: "ACTIVE",
      branch: "cursor/add-readme",
      prUrl: "https://github.com/org/repo/pull/12",
      summary: "Added README.md",
    });
  });
});

describe("GrokBuildAdapter run lifecycle", () => {
  it("polls until FINISHED, emits normalized events, persists session, extracts PR URL", async () => {
    let runPolls = 0;
    const { fetchImpl } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents",
        handler: () =>
          jsonResponse({
            agent: {
              id: "bc-agent-42",
              status: "ACTIVE",
              url: "https://cursor.com/agents/bc-agent-42",
              latestRunId: "run-42",
            },
            run: { id: "run-42", agentId: "bc-agent-42", status: "CREATING" },
          }),
      },
      {
        method: "GET",
        path: "/v1/agents/bc-agent-42/runs/run-42",
        handler: () => {
          runPolls += 1;
          if (runPolls < 3) {
            return jsonResponse({
              id: "run-42",
              agentId: "bc-agent-42",
              status: runPolls === 1 ? "CREATING" : "RUNNING",
            });
          }
          return jsonResponse({
            id: "run-42",
            agentId: "bc-agent-42",
            status: "FINISHED",
            result: "Shipped the feature",
            durationMs: 1200,
            git: {
              branches: [
                {
                  branch: "cursor/feature",
                  prUrl: "https://github.com/org/repo/pull/99",
                },
              ],
            },
          });
        },
      },
    ]);

    const workspace = tempWorkspace();
    const events: RuntimeStreamEvent[] = [];
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
      pollIntervalMs: 1,
      repositoryUrl: "https://github.com/org/repo",
      sleepImpl: async () => undefined,
      persistSessions: true,
    });

    const result = await adapter.run({
      cwd: workspace,
      prompt: "Ship the feature",
      onEvent: (event) => events.push(event),
    });

    expect(result.ok).toBe(true);
    expect(result.sessionId).toBe("bc-agent-42");
    expect(result.resultText).toContain("Shipped the feature");
    expect(events.some((e) => e.type === "session_id")).toBe(true);
    expect(events.some((e) => e.type === "tool_start")).toBe(true);
    expect(events.some((e) => e.type === "tool_end")).toBe(true);
    expect(events.some((e) => e.type === "assistant_delta")).toBe(true);
    expect(events.some((e) => e.type === "file_diff")).toBe(true);
    expect(events.some((e) => e.type === "usage")).toBe(true);
    expect(events.some((e) => e.type === "done")).toBe(true);
    const prEvent = events.find((e) => e.type === "file_diff");
    expect(prEvent && prEvent.type === "file_diff" ? prEvent.diff : "").toContain(
      "https://github.com/org/repo/pull/99",
    );

    const stored = lookupRuntimeSession(workspace, "grok-build");
    expect(stored?.externalSessionId).toBe("bc-agent-42");
    expect(stored?.lastStatus).toBe("ok");
    const rawStore = readFileSync(runtimeSessionsPath(workspace), "utf8");
    expect(rawStore).not.toContain(SECRET);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("resumes via sendFollowup when sessionId / durable store is present", async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents/bc-resume/runs",
        handler: () =>
          jsonResponse({
            run: { id: "run-follow", agentId: "bc-resume", status: "CREATING" },
          }),
      },
      {
        method: "GET",
        path: "/v1/agents/bc-resume/runs/run-follow",
        handler: () =>
          jsonResponse({
            id: "run-follow",
            agentId: "bc-resume",
            status: "FINISHED",
            result: "Follow-up done",
          }),
      },
    ]);
    const workspace = tempWorkspace();
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
      pollIntervalMs: 1,
      sleepImpl: async () => undefined,
    });
    const result = await adapter.resumeSession("bc-resume", "Do more", {
      cwd: workspace,
    });
    expect(result.ok).toBe(true);
    expect(result.resultText).toBe("Follow-up done");
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/runs"))).toBe(
      true,
    );
    expect(calls.some((c) => c.url.endsWith("/v1/agents"))).toBe(false);
  });

  it("cancel via AbortSignal triggers cancel endpoint and cancelled result", async () => {
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents",
        handler: () =>
          jsonResponse({
            agent: { id: "bc-cancel", status: "ACTIVE", latestRunId: "run-c" },
            run: { id: "run-c", agentId: "bc-cancel", status: "CREATING" },
          }),
      },
      {
        method: "GET",
        path: "/v1/agents/bc-cancel/runs/run-c",
        handler: () =>
          jsonResponse({
            id: "run-c",
            agentId: "bc-cancel",
            status: "RUNNING",
          }),
      },
      {
        method: "POST",
        path: "/v1/agents/bc-cancel/runs/run-c/cancel",
        handler: () => jsonResponse({ id: "run-c" }),
      },
    ]);
    const workspace = tempWorkspace();
    const controller = new AbortController();
    let polls = 0;
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
      pollIntervalMs: 1,
      repositoryUrl: "https://github.com/org/repo",
      sleepImpl: async () => {
        polls += 1;
        if (polls >= 1) controller.abort();
      },
    });
    const result = await adapter.run({
      cwd: workspace,
      prompt: "long task",
      signal: controller.signal,
    });
    expect(result.cancelled || !result.ok).toBe(true);
    expect(
      calls.some((c) => c.method === "POST" && c.url.includes("/cancel")),
    ).toBe(true);
  });
});

describe("GrokBuildAdapter secret redaction on errors", () => {
  it("never leaks the API key on 401/500 responses or in emitted events", async () => {
    const { fetchImpl } = createMockFetch([
      {
        method: "POST",
        path: "/v1/agents",
        handler: () =>
          textResponse(
            `Unauthorized Authorization: Bearer ${SECRET} api_key=${SECRET}`,
            401,
          ),
      },
    ]);
    const workspace = tempWorkspace();
    const events: RuntimeStreamEvent[] = [];
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
      repositoryUrl: "https://github.com/org/repo",
    });
    const result = await adapter.run({
      cwd: workspace,
      prompt: "should fail auth",
      onEvent: (event) => events.push(event),
    });
    expect(result.ok).toBe(false);
    expect(result.errorMessage).toMatch(/HTTP 401/);
    expect(result.errorMessage).not.toContain(SECRET);
    expect(JSON.stringify(events)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toMatch(/Authorization:\s*Bearer\s+\w/i);
  });

  it("redacts secrets from 500 bodies during listModels", async () => {
    const { fetchImpl } = createMockFetch([
      {
        method: "GET",
        path: "/v1/models",
        handler: () =>
          textResponse(`boom key=${SECRET} Authorization=Bearer ${SECRET}`, 500),
      },
    ]);
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl,
    });
    await expect(adapter.listModels()).rejects.toThrow(/HTTP 500/);
    try {
      await adapter.listModels();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain(SECRET);
      expect(message).not.toMatch(/Bearer\s+gb_/i);
    }
  });
});

describe("grokBuildAsLegacyRuntimeFacade", () => {
  it("exposes RuntimeAdapter shape for eval registration", async () => {
    const adapter = new GrokBuildAdapter({
      apiKey: SECRET,
      baseUrl: BASE,
      fetchImpl: async () => jsonResponse({ items: [] }),
    });
    const facade = grokBuildAsLegacyRuntimeFacade(adapter);
    expect(facade.id).toBe("grok-build");
    expect(facade.command).toBe("grok-build-cloud");
    expect(facade.buildArgv({ prompt: "hi", cwd: "/tmp" })).toContain("cloud");
    const probe = await facade.probe();
    expect(probe.available).toBe(true);
  });
});

describe("env configuration", () => {
  it("reads GROK_BUILD_API_KEY / GROK_BUILD_API_URL from process.env", async () => {
    process.env.GROK_BUILD_API_KEY = SECRET;
    process.env.GROK_BUILD_API_URL = BASE;
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "GET",
        path: "/v1/models",
        handler: () => jsonResponse({ items: [] }),
      },
    ]);
    const adapter = new GrokBuildAdapter({ fetchImpl });
    await adapter.listModels();
    expect(calls[0]?.url.startsWith(BASE)).toBe(true);
    expect(calls[0]?.authorization).toBe(`Bearer ${SECRET}`);
  });

  it("falls back to CURSOR_API_KEY when GROK_BUILD_API_KEY is unset", async () => {
    process.env.CURSOR_API_KEY = SECRET;
    process.env.GROK_BUILD_API_URL = BASE;
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "GET",
        path: "/v1/models",
        handler: () => jsonResponse({ items: [] }),
      },
    ]);
    const adapter = new GrokBuildAdapter({ fetchImpl });
    await adapter.listModels();
    expect(calls[0]?.authorization).toBe(`Bearer ${SECRET}`);
  });

  it("prefers GROK_BUILD_API_KEY over CURSOR_API_KEY when both are set", async () => {
    process.env.GROK_BUILD_API_KEY = SECRET;
    process.env.CURSOR_API_KEY = "cursor-fallback-key-should-not-win";
    process.env.GROK_BUILD_API_URL = BASE;
    const { fetchImpl, calls } = createMockFetch([
      {
        method: "GET",
        path: "/v1/models",
        handler: () => jsonResponse({ items: [] }),
      },
    ]);
    const adapter = new GrokBuildAdapter({ fetchImpl });
    await adapter.listModels();
    expect(calls[0]?.authorization).toBe(`Bearer ${SECRET}`);
    expect(calls[0]?.authorization).not.toContain("cursor-fallback");
  });
});
