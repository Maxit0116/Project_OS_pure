/**
 * Milestone X13-D — backend-only JSON routes for Doctor, SpendLedger, and
 * GitEtiquette. No UI. Registered from the local-api HTTP router.
 */

import type { IncomingMessage, ServerResponse } from "node:http";

import {
  GitEtiquette,
  GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY,
  guardStagedPaths,
  type GitRunner,
  type StagedGuardMode,
} from "./git-etiquette.js";
import {
  runDoctorPreflight,
  type DoctorPreflightOptions,
  type DoctorReport,
} from "./doctor-preflight.js";
import {
  getProcessSpendLedger,
  readSpendLedger,
  recordLiveModelUsage,
  type SpendReadResult,
} from "./spend-accounting.js";
import { type SpendLedger, type SpendUsageInput } from "./spend-ledger.js";

export const DEVTOOL_DOCTOR_PATH = "/api/devtool/doctor";
export const DEVTOOL_SPEND_PATH = "/api/devtool/spend";
export const DEVTOOL_GIT_ETIQUETTE_PATH = "/api/devtool/git-etiquette";
export const DEVTOOL_GIT_GUARD_PATH = "/api/devtool/git-etiquette/guard";

export type DevtoolDxRouteMethod = "GET" | "POST";

export type DevtoolDxRouteRegistrar = {
  register: (
    method: DevtoolDxRouteMethod,
    path: string,
    handler: (
      req: IncomingMessage,
      res: ServerResponse,
      url: URL,
    ) => void | Promise<void>,
  ) => void;
};

export interface DevtoolDxRouteDeps {
  runDoctor?: (options: DoctorPreflightOptions) => DoctorReport;
  ledger?: SpendLedger;
  env?: NodeJS.ProcessEnv;
  gitRunner?: GitRunner;
  now?: () => number;
}

const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buf.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        reject(Object.assign(new Error("empty body"), { status: 400 }));
        return;
      }
      try {
        resolve(JSON.parse(raw) as unknown);
      } catch {
        reject(Object.assign(new Error("invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function errorStatus(error: unknown): number {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (status === 400 || status === 413) return status;
  }
  return 400;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function finiteToken(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function requiredString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function ledgerOf(deps: DevtoolDxRouteDeps): SpendLedger {
  return deps.ledger ?? getProcessSpendLedger();
}

function spendEnv(deps: DevtoolDxRouteDeps): NodeJS.ProcessEnv {
  return deps.env ?? process.env;
}

/**
 * Register Doctor, spend, and git-etiquette JSON routes.
 * Additive — does not replace other local-api registrations.
 */
export function registerDevtoolDxRoutes(
  router: DevtoolDxRouteRegistrar,
  deps: DevtoolDxRouteDeps = {},
): void {
  router.register("GET", DEVTOOL_DOCTOR_PATH, (_req, res, url) => {
    const workspaceRoot = requiredString(url.searchParams.get("workspaceRoot"));
    if (!workspaceRoot) {
      sendJson(res, 400, {
        error: "workspaceRoot query parameter is required",
        code: "workspace_required",
      });
      return;
    }
    const run = deps.runDoctor ?? runDoctorPreflight;
    const report = run({
      workspaceRoot,
      ...(deps.env ? { env: deps.env } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
    sendJson(res, 200, report);
  });

  router.register("GET", DEVTOOL_SPEND_PATH, (_req, res, url) => {
    const sessionId = requiredString(url.searchParams.get("sessionId")) ?? undefined;
    const body: SpendReadResult = readSpendLedger(
      ledgerOf(deps),
      sessionId,
      spendEnv(deps),
    );
    sendJson(res, 200, body);
  });

  router.register("POST", DEVTOOL_SPEND_PATH, async (req, res) => {
    try {
      const parsed = asRecord(await readJsonBody(req));
      if (!parsed) {
        sendJson(res, 400, { error: "JSON object required", code: "invalid_body" });
        return;
      }
      const sessionId = requiredString(parsed.sessionId);
      const modelId = requiredString(parsed.modelId);
      const inputTokens = finiteToken(parsed.inputTokens);
      const outputTokens = finiteToken(parsed.outputTokens);
      if (!sessionId || !modelId || inputTokens === null || outputTokens === null) {
        sendJson(res, 400, {
          error: "sessionId, modelId, inputTokens, and outputTokens are required",
          code: "invalid_usage",
        });
        return;
      }
      const cachedTokens = finiteToken(parsed.cachedInputTokens);
      const usage: SpendUsageInput = {
        sessionId,
        modelId,
        inputTokens,
        outputTokens,
        ...(cachedTokens !== null ? { cachedInputTokens: cachedTokens } : {}),
        ...(deps.now ? { atMs: deps.now() } : {}),
      };
      const recorded = recordLiveModelUsage(usage, {
        ledger: ledgerOf(deps),
        env: spendEnv(deps),
      });
      // Always 200. abort is informational and does not stop eval runs.
      sendJson(res, 200, recorded);
    } catch (error) {
      sendJson(res, errorStatus(error), {
        error: error instanceof Error ? error.message : "invalid body",
        code: "invalid_body",
      });
    }
  });

  router.register("GET", DEVTOOL_GIT_ETIQUETTE_PATH, (_req, res) => {
    sendJson(res, 200, GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY);
  });

  router.register("POST", DEVTOOL_GIT_GUARD_PATH, async (req, res) => {
    try {
      const parsed = asRecord(await readJsonBody(req));
      if (!parsed) {
        sendJson(res, 400, { error: "JSON object required", code: "invalid_body" });
        return;
      }
      const cwd = requiredString(parsed.cwd);
      const paths = Array.isArray(parsed.intendedPaths)
        ? parsed.intendedPaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        : null;
      if (!cwd || !paths) {
        sendJson(res, 400, {
          error: "cwd and intendedPaths are required",
          code: "invalid_guard",
        });
        return;
      }
      const modeRaw = parsed.mode;
      const mode: StagedGuardMode | undefined =
        modeRaw === "warn" || modeRaw === "block" ? modeRaw : undefined;
      if (modeRaw !== undefined && !mode) {
        sendJson(res, 400, { error: "mode must be warn or block", code: "invalid_guard" });
        return;
      }
      const etiquette = new GitEtiquette({
        ...(deps.gitRunner ? { gitRunner: deps.gitRunner } : {}),
        ...(deps.now ? { now: deps.now } : {}),
      });
      const guard = guardStagedPaths(etiquette, cwd, paths, mode);
      sendJson(res, 200, {
        guard,
        liveCommit: GIT_ETIQUETTE_LIVE_COMMIT_BOUNDARY,
      });
    } catch (error) {
      sendJson(res, errorStatus(error), {
        error: error instanceof Error ? error.message : "invalid body",
        code: "invalid_body",
      });
    }
  });
}
