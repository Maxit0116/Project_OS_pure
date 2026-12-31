/**
 * V29 Track D — Harness dispatch HTTP routes (engines probe + SSE/JSON dispatch).
 *
 * Offline / deterministic: injectable HarnessEngineDispatcher (no real CLIs,
 * no API keys, no network beyond loopback).
 */
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createHarnessEngineDispatcher,
  type EngineCapabilityProber,
  type UnifiedEngineEvent,
} from "../harness/engine-dispatcher.js";
import {
  HARNESS_DISPATCH_PATH,
  HARNESS_ENGINES_PATH,
  HarnessDispatchBodySchema,
  registerHarnessDispatchRoutes,
  validateWorkspaceRoot,
  type HarnessDispatchJsonResponse,
  type HarnessEnginesResponse,
} from "./harness-dispatch-routes.js";
import {
  LocalApiHttpRouter,
  createLocalApiHttpServer,
  type LocalApiHttpServerHandle,
} from "./router.js";

const tempRoots: string[] = [];
const servers: LocalApiHttpServerHandle[] = [];

function trackTemp(root: string): string {
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  while (servers.length > 0) {
    const handle = servers.pop()!;
    try {
      await handle.stop();
    } catch {
      /* ignore */
    }
  }
  while (tempRoots.length > 0) {
    const root = tempRoots.pop()!;
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function missingCliProber(
  missing: ReadonlySet<string>,
): EngineCapabilityProber {
  return (engine) => ({
    engine,
    available: !missing.has(engine),
    command: String(engine),
    ...(missing.has(engine)
      ? { detail: `${engine} not found on PATH` }
      : {}),
  });
}

async function startServer(
  options: Parameters<typeof createLocalApiHttpServer>[0] = {},
): Promise<LocalApiHttpServerHandle> {
  const handle = await createLocalApiHttpServer(options);
  servers.push(handle);
  return handle;
}

function parseSseDataLines(raw: string): unknown[] {
  const out: unknown[] = [];
  for (const block of raw.split("\n\n")) {
    const lines = block.split("\n").filter((l) => l.startsWith("data: "));
    for (const line of lines) {
      const payload = line.slice("data: ".length).trim();
      if (!payload) continue;
      out.push(JSON.parse(payload) as unknown);
    }
  }
  return out;
}

describe("validateWorkspaceRoot", () => {
  it("accepts an existing absolute directory", () => {
    const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-ws-ok-")));
    const result = validateWorkspaceRoot(root);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.absolutePath).toBe(root);
    }
  });

  it("rejects relative paths", () => {
    const result = validateWorkspaceRoot("relative/../path");
    expect(result).toMatchObject({
      ok: false,
      status: 400,
      code: "invalid_workspace_root",
    });
  });

  it("rejects null-byte traversal", () => {
    const result = validateWorkspaceRoot("/tmp/safe\0/../etc");
    expect(result).toMatchObject({
      ok: false,
      status: 400,
      code: "path_traversal",
    });
  });

  it("rejects missing directories", () => {
    const result = validateWorkspaceRoot(
      join(tmpdir(), `pos-missing-${Date.now()}-${Math.random()}`),
    );
    expect(result).toMatchObject({
      ok: false,
      status: 400,
      code: "workspace_not_found",
    });
  });

  it("rejects files (not directories)", () => {
    const root = trackTemp(mkdtempSync(join(tmpdir(), "pos-ws-file-")));
    const file = join(root, "not-a-dir.txt");
    writeFileSync(file, "x");
    const result = validateWorkspaceRoot(file);
    expect(result).toMatchObject({
      ok: false,
      status: 400,
      code: "workspace_not_directory",
    });
  });
});

describe("HarnessDispatchBodySchema", () => {
  it("requires prompt for non-dag engines", () => {
    const parsed = HarnessDispatchBodySchema.safeParse({
      engine: "native-loop",
      workspaceRoot: "/tmp/x",
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts dag-worktree with dagNodes and no prompt", () => {
    const parsed = HarnessDispatchBodySchema.safeParse({
      engine: "dag-worktree",
      workspaceRoot: "/tmp/x",
      dagNodes: [
        {
          id: "n1",
          title: "One",
          prompt: "do thing",
          dependsOn: [],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

describe("GET /api/harness/engines", () => {
  it("returns probed engine availability without secrets", async () => {
    const dispatcher = createHarnessEngineDispatcher({
      prober: missingCliProber(new Set(["claude-code", "codex-cli", "acp"])),
    });
    const handle = await startServer({ harness: { dispatcher } });

    const res = await fetch(`${handle.url}${HARNESS_ENGINES_PATH}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);

    const body = (await res.json()) as HarnessEnginesResponse;
    expect(body.probedAt).toBeGreaterThan(0);
    expect(body.engines["native-loop"]?.available).toBe(true);
    expect(body.engines["dag-worktree"]?.available).toBe(true);
    expect(body.engines["claude-code"]?.available).toBe(false);
    expect(body.engines["codex-cli"]?.available).toBe(false);
    expect(body.engines.acp?.available).toBe(false);

    const serialized = JSON.stringify(body).toLowerCase();
    expect(serialized).not.toMatch(/api[_-]?key|secret|token|password|authorization/);
  });

  it("is registered on the local-api router", () => {
    const router = new LocalApiHttpRouter();
    registerHarnessDispatchRoutes(router, {});
    expect(router.has("GET", HARNESS_ENGINES_PATH)).toBe(true);
    expect(router.has("POST", HARNESS_DISPATCH_PATH)).toBe(true);
  });
});

describe("POST /api/harness/dispatch — JSON mode", () => {
  it("dispatches native-loop and returns a JSON summary when stream:false", async () => {
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-dispatch-json-")));
    const dispatcher = createHarnessEngineDispatcher({
      nativeLoop: async (input) => ({
        ok: true,
        resultText: `echo:${input.prompt}`,
        sessionId: "sess_json_1",
      }),
    });
    const handle = await startServer({ harness: { dispatcher } });

    const res = await fetch(`${handle.url}${HARNESS_DISPATCH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "native-loop",
        workspaceRoot: workspace,
        prompt: "hello json",
        stream: false,
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await res.json()) as HarnessDispatchJsonResponse;
    expect(body.ok).toBe(true);
    expect(body.cancelled).toBe(false);
    expect(body.engine).toBe("native-loop");
    expect(body.requestedEngine).toBe("native-loop");
    expect(body.resultText).toBe("echo:hello json");
    expect(body.sessionId).toBe("sess_json_1");
    expect(body.events.some((e) => e.type === "engine_selected")).toBe(true);
    expect(body.events.some((e) => e.type === "completed")).toBe(true);
  });

  it("emits engine_fallback for auto when CLIs are missing", async () => {
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-dispatch-auto-")));
    const dispatcher = createHarnessEngineDispatcher({
      prober: missingCliProber(new Set(["claude-code", "codex-cli", "acp"])),
      nativeLoop: async (input) => ({
        ok: true,
        resultText: `auto-fb:${input.prompt}`,
      }),
    });
    const handle = await startServer({ harness: { dispatcher } });

    const res = await fetch(`${handle.url}${HARNESS_DISPATCH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "auto",
        workspaceRoot: workspace,
        prompt: "auto please",
        stream: false,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as HarnessDispatchJsonResponse;
    expect(body.ok).toBe(true);
    expect(body.engine).toBe("native-loop");
    expect(body.fellBack).toBe(true);
    expect(body.requestedEngine).toBe("auto");
    const fallback = body.events.find((e) => e.type === "engine_fallback");
    expect(fallback).toMatchObject({
      type: "engine_fallback",
      from: "auto",
      to: "native-loop",
    });
  });
});

describe("POST /api/harness/dispatch — SSE streaming", () => {
  it("streams UnifiedEngineEvent frames as text/event-stream", async () => {
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-dispatch-sse-")));
    const dispatcher = createHarnessEngineDispatcher({
      nativeLoop: async (input) => {
        input.onEvent?.({
          type: "text_delta",
          text: "streaming…",
        });
        return {
          ok: true,
          resultText: "sse-done",
          sessionId: "sess_sse_1",
        };
      },
    });
    const handle = await startServer({ harness: { dispatcher } });

    const res = await fetch(`${handle.url}${HARNESS_DISPATCH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "native-loop",
        workspaceRoot: workspace,
        prompt: "stream me",
        stream: true,
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const raw = await res.text();
    const frames = parseSseDataLines(raw) as Array<
      UnifiedEngineEvent | HarnessDispatchJsonResponse
    >;

    const types = frames
      .filter((f): f is UnifiedEngineEvent => "type" in f && typeof f.type === "string")
      .map((f) => f.type);
    expect(types).toContain("engine_selected");
    expect(types).toContain("progress");
    expect(types).toContain("completed");

    const summary = frames.find(
      (f) => "fellBack" in f && "requestedEngine" in f,
    ) as HarnessDispatchJsonResponse | undefined;
    expect(summary?.ok).toBe(true);
    expect(summary?.resultText).toBe("sse-done");
  });
});

describe("POST /api/harness/dispatch — invalid workspace", () => {
  it("rejects missing / invalid workspaceRoot with 400", async () => {
    const runner = vi.fn();
    const handle = await startServer({
      harness: {
        dispatcher: createHarnessEngineDispatcher({
          nativeLoop: async (input) => {
            runner(input);
            return { ok: true, resultText: "nope" };
          },
        }),
      },
    });

    const res = await fetch(`${handle.url}${HARNESS_DISPATCH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "native-loop",
        workspaceRoot: "../escape-attempt",
        prompt: "nope",
        stream: false,
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string; error?: string };
    expect(body.code).toMatch(/invalid_workspace_root|workspace_not_found|path_traversal/);
    expect(runner).not.toHaveBeenCalled();
  });

  it("rejects a non-existent absolute workspaceRoot with 400", async () => {
    const handle = await startServer({
      harness: {
        dispatcher: createHarnessEngineDispatcher({
          nativeLoop: async () => ({ ok: true, resultText: "nope" }),
        }),
      },
    });
    const missing = join(tmpdir(), `pos-no-ws-${Date.now()}`);
    const res = await fetch(`${handle.url}${HARNESS_DISPATCH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "native-loop",
        workspaceRoot: missing,
        prompt: "nope",
        stream: false,
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("workspace_not_found");
  });
});

describe("POST /api/harness/dispatch — client disconnect abort", () => {
  it("propagates AbortSignal when the HTTP client disconnects mid-run", async () => {
    const workspace = trackTemp(mkdtempSync(join(tmpdir(), "pos-dispatch-abort-")));
    let sawSignal: AbortSignal | undefined;
    let releaseRun: (() => void) | undefined;
    const runGate = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    let signalAborted = false;

    const dispatcher = createHarnessEngineDispatcher({
      nativeLoop: async (input) => {
        sawSignal = input.signal;
        await new Promise<void>((resolve) => {
          if (!input.signal) {
            resolve();
            return;
          }
          if (input.signal.aborted) {
            signalAborted = true;
            resolve();
            return;
          }
          input.signal.addEventListener(
            "abort",
            () => {
              signalAborted = true;
              resolve();
            },
            { once: true },
          );
          // Unblock the test once the runner is waiting on abort.
          releaseRun?.();
        });
        return {
          ok: false,
          cancelled: true,
          errorMessage: "aborted by client disconnect",
        };
      },
    });

    // Use a raw Node server path via createLocalApiHttpServer so we can
    // destroy the client socket mid-flight (fetch abort + req.close).
    const handle = await startServer({ harness: { dispatcher } });

    const ac = new AbortController();
    const fetchPromise = fetch(`${handle.url}${HARNESS_DISPATCH_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        engine: "native-loop",
        workspaceRoot: workspace,
        prompt: "cancel me",
        stream: true,
      }),
      signal: ac.signal,
    });

    // Wait until the runner is parked on the abort listener.
    await runGate;
    expect(sawSignal).toBeDefined();
    expect(sawSignal?.aborted).toBe(false);

    ac.abort();
    await expect(fetchPromise).rejects.toThrow();

    // Allow the route's close → AbortController chain to settle.
    await vi.waitFor(() => {
      expect(signalAborted || sawSignal?.aborted).toBe(true);
    });
    expect(sawSignal?.aborted).toBe(true);
  });
});

describe("LocalApiHttpRouter — 404", () => {
  it("returns JSON 404 for unknown paths", async () => {
    const handle = await startServer({ registerHarnessRoutes: true });
    const res = await fetch(`${handle.url}/api/unknown`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("not_found");
  });
});

describe("registerHarnessDispatchRoutes — additive", () => {
  it("does not clobber a pre-existing route on a different path", async () => {
    const router = new LocalApiHttpRouter();
    let hit = false;
    router.register("GET", "/api/health", (_req, res) => {
      hit = true;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    registerHarnessDispatchRoutes(router, {
      dispatcher: createHarnessEngineDispatcher({
        prober: missingCliProber(new Set(["claude-code", "codex-cli", "acp"])),
      }),
    });

    const server = createServer((req, res) => {
      void router.handle(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("bind failed");
    }
    try {
      const health = await fetch(`http://127.0.0.1:${address.port}/api/health`);
      expect(health.status).toBe(200);
      expect(hit).toBe(true);

      const engines = await fetch(
        `http://127.0.0.1:${address.port}${HARNESS_ENGINES_PATH}`,
      );
      expect(engines.status).toBe(200);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
