/**
 * V29 Track D — Typed HarnessEngineDispatcher HTTP routes for project-os-local-api.
 *
 * Exposes:
 * - `GET  /api/harness/engines`  — probe engine availability (no secrets)
 * - `POST /api/harness/dispatch` — Zod-validated dispatch with SSE stream or JSON summary
 *
 * HTTP client disconnect aborts the in-flight run via AbortController.
 * Never logs or returns API keys / secrets.
 */

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, resolve as resolvePath, win32 } from "node:path";
import { z } from "zod";

import {
  createHarnessEngineDispatcher,
  type EngineCapabilitySnapshot,
  type EngineDispatchResult,
  type HarnessEngineDispatcher,
  type HarnessEngineDispatcherOptions,
  type HarnessEngineId,
  type ResolvedHarnessEngineId,
  type UnifiedEngineEvent,
} from "../harness/engine-dispatcher.js";
import type { DagNodeSpec } from "../harness/dag-worktree-orchestrator.js";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const HARNESS_ENGINES_PATH = "/api/harness/engines";
export const HARNESS_DISPATCH_PATH = "/api/harness/dispatch";

// ---------------------------------------------------------------------------
// Zod schemas
// ---------------------------------------------------------------------------

const HarnessEngineIdSchema = z.enum([
  "native-loop",
  "dag-worktree",
  "claude-code",
  "codex-cli",
  "acp",
  "auto",
]);

const DagEngineIdSchema = z.enum([
  "path-c",
  "claude-code",
  "codex",
  "acp",
  "grok-build",
]);

const DagNodeSpecSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  prompt: z.string(),
  dependsOn: z.array(z.string()),
  engine: DagEngineIdSchema.optional(),
  ownedPaths: z.array(z.string()).optional(),
  verifyCommand: z.string().optional(),
  sharedContextFrom: z.array(z.string()).optional(),
  readOnly: z.boolean().optional(),
});

/**
 * POST /api/harness/dispatch body.
 * `stream` defaults to true (SSE). Set `stream: false` for a JSON summary.
 */
export const HarnessDispatchBodySchema = z
  .object({
    engine: HarnessEngineIdSchema,
    workspaceRoot: z.string().min(1),
    prompt: z.string().optional(),
    dagNodes: z.array(DagNodeSpecSchema).optional(),
    resumeSessionId: z.string().min(1).optional(),
    worktreePath: z.string().min(1).optional(),
    fallbackToNativeLoop: z.boolean().optional(),
    stream: z.boolean().optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .superRefine((value, ctx) => {
    const hasPrompt =
      typeof value.prompt === "string" && value.prompt.trim().length > 0;
    const hasNodes = Array.isArray(value.dagNodes) && value.dagNodes.length > 0;
    if (value.engine === "dag-worktree") {
      if (!hasPrompt && !hasNodes) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "dag-worktree requires either a non-empty prompt or at least one dagNodes entry",
          path: ["prompt"],
        });
      }
      return;
    }
    if (!hasPrompt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "prompt is required for non-dag engines",
        path: ["prompt"],
      });
    }
  });

export type HarnessDispatchBody = z.infer<typeof HarnessDispatchBodySchema>;

// ---------------------------------------------------------------------------
// Public response shapes
// ---------------------------------------------------------------------------

export type HarnessEnginesResponse = {
  engines: Record<ResolvedHarnessEngineId, EngineCapabilitySnapshot>;
  probedAt: number;
};

export type HarnessDispatchJsonResponse = {
  ok: boolean;
  cancelled: boolean;
  requestedEngine: HarnessEngineId;
  engine: ResolvedHarnessEngineId;
  fellBack: boolean;
  resultText?: string;
  sessionId?: string;
  errorMessage?: string;
  durationMs: number;
  events: UnifiedEngineEvent[];
};

export type WorkspaceRootValidation =
  | { ok: true; absolutePath: string }
  | {
      ok: false;
      status: 400;
      code:
        | "invalid_workspace_root"
        | "workspace_not_found"
        | "workspace_not_directory"
        | "path_traversal";
      error: string;
    };

// ---------------------------------------------------------------------------
// Dependencies / registration
// ---------------------------------------------------------------------------

export type HarnessDispatchRouteDeps = {
  /**
   * Shared dispatcher (tests inject a fully stubbed instance).
   * When omitted, a fresh dispatcher is created from {@link dispatcherOptions}.
   */
  dispatcher?: HarnessEngineDispatcher;
  /** Options used when constructing the default dispatcher. */
  dispatcherOptions?: HarnessEngineDispatcherOptions;
  /** Override workspace root validation (tests). */
  validateWorkspaceRoot?: (workspaceRoot: string) => WorkspaceRootValidation;
  /** Max JSON body bytes for POST dispatch (default 1 MiB). */
  maxBodyBytes?: number;
};

export type LocalApiRouteRegistrar = {
  register: (
    method: "GET" | "POST" | "PUT" | "DELETE" | "OPTIONS",
    path: string,
    handler: (
      req: IncomingMessage,
      res: ServerResponse,
      url: URL,
    ) => void | Promise<void>,
  ) => void;
};

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

// ---------------------------------------------------------------------------
// Workspace root validation (safe, no secrets)
// ---------------------------------------------------------------------------

/**
 * Validate that `workspaceRoot` is an absolute, existing directory.
 * Rejects relative paths, null bytes, and unresolved `..` traversal that
 * would escape a sensible absolute root before existence checks.
 */
export function validateWorkspaceRoot(
  workspaceRoot: string,
): WorkspaceRootValidation {
  if (typeof workspaceRoot !== "string" || workspaceRoot.trim().length === 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_workspace_root",
      error: "workspaceRoot must be a non-empty absolute directory path",
    };
  }
  if (workspaceRoot.includes("\0")) {
    return {
      ok: false,
      status: 400,
      code: "path_traversal",
      error: "workspaceRoot must not contain null bytes",
    };
  }
  const trimmed = workspaceRoot.trim();
  // Require a POSIX/platform absolute path. Also reject Windows drive roots on
  // non-Windows hosts (they look "absolute" to win32 helpers but are not valid
  // workspace roots for this local backend).
  if (
    !isAbsolute(trimmed) ||
    (process.platform !== "win32" && win32.isAbsolute(trimmed) && !trimmed.startsWith("/"))
  ) {
    return {
      ok: false,
      status: 400,
      code: "invalid_workspace_root",
      error: "workspaceRoot must be an absolute path",
    };
  }

  // Normalize `.` / `..` segments; reject if the caller tried to smuggle
  // traversal past an absolute prefix that does not exist after resolve.
  let normalized: string;
  try {
    normalized = resolvePath(trimmed);
  } catch {
    return {
      ok: false,
      status: 400,
      code: "path_traversal",
      error: "workspaceRoot could not be resolved",
    };
  }

  if (!existsSync(normalized)) {
    return {
      ok: false,
      status: 400,
      code: "workspace_not_found",
      error: "workspaceRoot does not exist",
    };
  }

  try {
    const linkStat = lstatSync(normalized);
    if (linkStat.isSymbolicLink()) {
      // Allow symlinked directories, but require the real target to be a dir.
      const real = realpathSync(normalized);
      const realStat = statSync(real);
      if (!realStat.isDirectory()) {
        return {
          ok: false,
          status: 400,
          code: "workspace_not_directory",
          error: "workspaceRoot must resolve to a directory",
        };
      }
      return { ok: true, absolutePath: real };
    }
    const st = statSync(normalized);
    if (!st.isDirectory()) {
      return {
        ok: false,
        status: 400,
        code: "workspace_not_directory",
        error: "workspaceRoot must be a directory",
      };
    }
    return { ok: true, absolutePath: realpathSync(normalized) };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "invalid_workspace_root",
      error: "workspaceRoot is not accessible",
    };
  }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  if (res.headersSent || res.writableEnded) return;
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<
  | { ok: true; raw: string; value: unknown }
  | {
      ok: false;
      status: 400 | 413;
      code: "invalid_json" | "payload_too_large" | "empty_body";
      error: string;
    }
> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (
      result:
        | { ok: true; raw: string; value: unknown }
        | {
            ok: false;
            status: 400 | 413;
            code: "invalid_json" | "payload_too_large" | "empty_body";
            error: string;
          },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        req.destroy();
        finish({
          ok: false,
          status: 413,
          code: "payload_too_large",
          error: `Request body exceeds ${maxBytes} bytes`,
        });
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        finish({
          ok: false,
          status: 400,
          code: "empty_body",
          error: "Request body must be a JSON object",
        });
        return;
      }
      try {
        finish({ ok: true, raw, value: JSON.parse(raw) as unknown });
      } catch {
        finish({
          ok: false,
          status: 400,
          code: "invalid_json",
          error: "Request body must be valid JSON",
        });
      }
    });
    req.on("error", () => {
      finish({
        ok: false,
        status: 400,
        code: "invalid_json",
        error: "Failed to read request body",
      });
    });
  });
}

function writeSseEvent(res: ServerResponse, event: UnifiedEngineEvent): void {
  if (res.writableEnded) return;
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function openSse(res: ServerResponse): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  // Flush headers immediately for proxies / clients waiting on the stream.
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }
}

function toJsonSummary(
  result: EngineDispatchResult,
): HarnessDispatchJsonResponse {
  const summary: HarnessDispatchJsonResponse = {
    ok: result.ok,
    cancelled: result.cancelled,
    requestedEngine: result.requestedEngine,
    engine: result.engine,
    fellBack: result.fellBack,
    durationMs: result.durationMs,
    events: result.events,
  };
  if (result.resultText !== undefined) summary.resultText = result.resultText;
  if (result.sessionId !== undefined) summary.sessionId = result.sessionId;
  if (result.errorMessage !== undefined) {
    summary.errorMessage = result.errorMessage;
  }
  return summary;
}

function resolveDispatcher(
  deps: HarnessDispatchRouteDeps,
): HarnessEngineDispatcher {
  if (deps.dispatcher) return deps.dispatcher;
  return createHarnessEngineDispatcher(deps.dispatcherOptions ?? {});
}

function bindClientAbort(
  req: IncomingMessage,
  res: ServerResponse,
  controller: AbortController,
): () => void {
  let finished = false;
  const onAbort = (): void => {
    if (finished || controller.signal.aborted) return;
    controller.abort();
  };
  const markFinished = (): void => {
    finished = true;
  };
  req.on("close", onAbort);
  req.on("aborted", onAbort);
  res.on("close", () => {
    // Response closed before we marked finished ⇒ client gone mid-stream.
    if (!finished) onAbort();
  });
  return markFinished;
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

export async function handleGetHarnessEngines(
  _req: IncomingMessage,
  res: ServerResponse,
  deps: HarnessDispatchRouteDeps = {},
): Promise<void> {
  const dispatcher = resolveDispatcher(deps);
  const engines = await dispatcher.probeAll();
  const body: HarnessEnginesResponse = {
    engines,
    probedAt: Date.now(),
  };
  sendJson(res, 200, body);
}

export async function handlePostHarnessDispatch(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HarnessDispatchRouteDeps = {},
): Promise<void> {
  const maxBody = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const parsedBody = await readJsonBody(req, maxBody);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }

  const parsed = HarnessDispatchBodySchema.safeParse(parsedBody.value);
  if (!parsed.success) {
    sendJson(res, 400, {
      error: "Invalid harness dispatch request",
      code: "invalid_request",
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  const body = parsed.data;
  const validate = deps.validateWorkspaceRoot ?? validateWorkspaceRoot;
  const workspace = validate(body.workspaceRoot);
  if (!workspace.ok) {
    sendJson(res, workspace.status, {
      error: workspace.error,
      code: workspace.code,
    });
    return;
  }

  const wantStream = body.stream !== false;
  const dispatcher = resolveDispatcher(deps);
  const controller = new AbortController();
  const markFinished = bindClientAbort(req, res, controller);

  const dispatchInput = {
    engine: body.engine,
    workspaceRoot: workspace.absolutePath,
    ...(body.prompt !== undefined ? { prompt: body.prompt } : {}),
    ...(body.dagNodes !== undefined
      ? { dagNodes: body.dagNodes as readonly DagNodeSpec[] }
      : {}),
    ...(body.resumeSessionId !== undefined
      ? { resumeSessionId: body.resumeSessionId }
      : {}),
    ...(body.worktreePath !== undefined
      ? { worktreePath: body.worktreePath }
      : {}),
    ...(body.fallbackToNativeLoop !== undefined
      ? { fallbackToNativeLoop: body.fallbackToNativeLoop }
      : {}),
    ...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
    signal: controller.signal,
  };

  try {
    if (wantStream) {
      openSse(res);
      const result = await dispatcher.dispatch({
        ...dispatchInput,
        onEvent: (event) => {
          writeSseEvent(res, event);
        },
      });
      // Emit a terminal JSON comment-free summary event so clients can settle
      // even if they miss the last UnifiedEngineEvent. Kept as SSE `data:`.
      if (!res.writableEnded) {
        res.write(
          `event: summary\ndata: ${JSON.stringify(toJsonSummary(result))}\n\n`,
        );
        res.end();
      }
      markFinished();
      return;
    }

    const result = await dispatcher.dispatch(dispatchInput);
    markFinished();
    sendJson(res, result.ok ? 200 : 200, toJsonSummary(result));
  } catch (error) {
    markFinished();
    const message = error instanceof Error ? error.message : String(error);
    if (wantStream) {
      if (!res.headersSent) {
        sendJson(res, 500, {
          error: message,
          code: "dispatch_failed",
        });
        return;
      }
      if (!res.writableEnded) {
        const failed: UnifiedEngineEvent = {
          type: "failed",
          engine: body.engine === "auto" ? "native-loop" : body.engine,
          error: message,
          cancelled: controller.signal.aborted,
          durationMs: 0,
          timestamp: Date.now(),
        };
        writeSseEvent(res, failed);
        res.end();
      }
      return;
    }
    sendJson(res, 500, {
      error: message,
      code: "dispatch_failed",
    });
  }
}

/**
 * Register harness dispatch routes on a local-api HTTP router.
 * Additive only — does not replace existing registrations.
 */
export function registerHarnessDispatchRoutes(
  router: LocalApiRouteRegistrar,
  deps: HarnessDispatchRouteDeps = {},
): void {
  router.register("GET", HARNESS_ENGINES_PATH, (req, res) =>
    handleGetHarnessEngines(req, res, deps),
  );
  router.register("POST", HARNESS_DISPATCH_PATH, (req, res) =>
    handlePostHarnessDispatch(req, res, deps),
  );
}

