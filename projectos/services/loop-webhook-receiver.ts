/**
 * Localhost-only signed webhook / polling event ingestion into the Loops
 * offline queue.
 *
 * IMPORTANT — runtime contract (honest, not 24/7 cloud inbox):
 * - This is a **runtime-active local receiver**: it only accepts connections
 *   while the LocalApi / desktop process is running and the receiver has been
 *   started for a workspace. It is NOT a always-on cloud inbox, NOT bound to
 *   0.0.0.0 / LAN, and does NOT claim overnight capture while the app is closed.
 * - Bind address is hard-locked to 127.0.0.1 (never 0.0.0.0). Port is
 *   configurable or ephemeral (0 → OS-assigned).
 * - Verified events are enqueued into `loop-event-offline-queue` (dedupe +
 *   persist); drain/settle remains a separate product path.
 * - Complement: `triggerLoopConnectorPoll` for pull-based connectors that
 *   cannot push to this localhost receiver (e.g. Gmail history poll while online).
 */
import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";

import {
  enqueueOfflineLoopEvent,
  type EnqueueOfflineLoopEventResult,
} from "./loop-event-offline-queue.js";

export const LOOP_WEBHOOK_DEFAULT_MAX_BODY_BYTES = 256 * 1024;
export const LOOP_WEBHOOK_SIGNATURE_HEADER = "x-projectos-signature";
export const LOOP_WEBHOOK_IDEMPOTENCY_HEADER = "x-projectos-idempotency-key";
export const LOOP_WEBHOOK_TIMESTAMP_HEADER = "x-projectos-timestamp";

export type LoopWebhookReceiverOptions = {
  workspaceRoot: string;
  /** HMAC secret — never logged. Required for verify. */
  signingSecret: string;
  /**
   * Port to bind. `0` (default) = ephemeral OS-assigned port.
   * Always listens on 127.0.0.1 only.
   */
  port?: number;
  maxBodyBytes?: number;
  /** Max timestamp skew seconds (default 300). */
  maxSkewSec?: number;
  /** Default loopId when body omits loopId (required for enqueue). */
  defaultLoopId?: string;
};

export type LoopWebhookIngestOutcome =
  | {
      status: 202;
      outcome: "queued" | "dropped_duplicate";
      dedupeKey: string;
      eventId: string;
      eventType: string;
      loopId: string;
    }
  | {
      status: 400 | 401 | 413 | 415 | 405;
      error: string;
      code:
        | "invalid_json"
        | "missing_fields"
        | "signature_invalid"
        | "timestamp_skew"
        | "payload_too_large"
        | "unsupported_media"
        | "method_not_allowed";
    };

export type LoopWebhookReceiverHandle = {
  /** Always 127.0.0.1 — never advertise other hosts. */
  host: "127.0.0.1";
  port: number;
  url: string;
  /** Runtime-active only; closes the localhost listener. */
  stop: () => Promise<void>;
  /** Test/helper: verify + enqueue without HTTP. */
  ingestRaw: (input: {
    rawBody: string;
    signatureHeader: string;
    idempotencyKey?: string;
    timestampSec?: number;
    nowSec?: number;
  }) => LoopWebhookIngestOutcome;
};

function safeEqualUtf8(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}

function safeEqualHex(a: string, b: string): boolean {
  try {
    const ba = Buffer.from(a, "hex");
    const bb = Buffer.from(b, "hex");
    if (ba.length !== bb.length || ba.length === 0) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

/** Compute HMAC-SHA256 hex digest for a raw body (test + caller helpers). */
export function signLoopWebhookBody(
  rawBody: string,
  signingSecret: string,
): string {
  return createHmac("sha256", signingSecret).update(rawBody).digest("hex");
}

/**
 * Timing-safe HMAC-SHA256 verification for localhost webhook bodies.
 * Accepts `sha256=<hex>` or bare hex in the signature header.
 */
export function verifyLoopWebhookSignature(input: {
  rawBody: string;
  signatureHeader: string;
  signingSecret: string;
  timestampSec?: number;
  nowSec?: number;
  maxSkewSec?: number;
}): { ok: true } | { ok: false; reason: "signature_invalid" | "timestamp_skew" } {
  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkew = input.maxSkewSec ?? 300;
  if (input.timestampSec != null) {
    if (Math.abs(now - input.timestampSec) > maxSkew) {
      return { ok: false, reason: "timestamp_skew" };
    }
  }
  const digest = signLoopWebhookBody(input.rawBody, input.signingSecret);
  const provided = input.signatureHeader.replace(/^sha256=/i, "").trim();
  if (!safeEqualHex(digest, provided) && !safeEqualUtf8(digest, provided)) {
    return { ok: false, reason: "signature_invalid" };
  }
  return { ok: true };
}

function readBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; body: string } | { ok: false; code: "payload_too_large" }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (
      result: { ok: true; body: string } | { ok: false; code: "payload_too_large" },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        req.destroy();
        finish({ ok: false, code: "payload_too_large" });
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      finish({ ok: true, body: Buffer.concat(chunks).toString("utf8") });
    });
    req.on("error", () => {
      finish({ ok: true, body: "" });
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function parseEventPayload(
  rawBody: string,
  defaultLoopId: string | undefined,
  idempotencyKey: string | undefined,
):
  | {
      ok: true;
      loopId: string;
      eventId: string;
      eventType: string;
      payload?: Record<string, unknown>;
    }
  | { ok: false; code: "invalid_json" | "missing_fields"; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    return { ok: false, code: "invalid_json", error: "Body must be JSON" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, code: "invalid_json", error: "Body must be a JSON object" };
  }
  const obj = parsed as Record<string, unknown>;
  const loopId =
    (typeof obj.loopId === "string" && obj.loopId.trim()) ||
    defaultLoopId?.trim() ||
    "";
  const eventType =
    (typeof obj.eventType === "string" && obj.eventType.trim()) || "";
  const eventId =
    (typeof obj.eventId === "string" && obj.eventId.trim()) ||
    (idempotencyKey?.trim() ?? "") ||
    "";
  if (!loopId || !eventType || !eventId) {
    return {
      ok: false,
      code: "missing_fields",
      error:
        "Require loopId (or defaultLoopId), eventType, and eventId (or Idempotency-Key)",
    };
  }
  const payload =
    obj.payload && typeof obj.payload === "object" && !Array.isArray(obj.payload)
      ? (obj.payload as Record<string, unknown>)
      : undefined;
  return {
    ok: true,
    loopId,
    eventId,
    eventType,
    ...(payload ? { payload } : {}),
  };
}

/**
 * Verify signature + size + idempotency, then enqueue into the offline queue.
 * Shared by HTTP handler and unit tests (no live network required).
 */
export function ingestSignedLoopWebhookEvent(input: {
  workspaceRoot: string;
  signingSecret: string;
  rawBody: string;
  signatureHeader: string;
  idempotencyKey?: string;
  timestampSec?: number;
  nowSec?: number;
  maxSkewSec?: number;
  maxBodyBytes?: number;
  defaultLoopId?: string;
}): LoopWebhookIngestOutcome {
  const maxBody = input.maxBodyBytes ?? LOOP_WEBHOOK_DEFAULT_MAX_BODY_BYTES;
  if (Buffer.byteLength(input.rawBody, "utf8") > maxBody) {
    return {
      status: 413,
      error: `Payload exceeds ${maxBody}B cap`,
      code: "payload_too_large",
    };
  }
  const verified = verifyLoopWebhookSignature({
    rawBody: input.rawBody,
    signatureHeader: input.signatureHeader,
    signingSecret: input.signingSecret,
    ...(input.timestampSec != null ? { timestampSec: input.timestampSec } : {}),
    ...(input.nowSec != null ? { nowSec: input.nowSec } : {}),
    ...(input.maxSkewSec != null ? { maxSkewSec: input.maxSkewSec } : {}),
  });
  if (!verified.ok) {
    return {
      status: 401,
      error: verified.reason,
      code: verified.reason,
    };
  }
  const parsed = parseEventPayload(
    input.rawBody,
    input.defaultLoopId,
    input.idempotencyKey,
  );
  if (!parsed.ok) {
    return { status: 400, error: parsed.error, code: parsed.code };
  }
  // Idempotency-Key overrides eventId for dedupe when present (replay-safe).
  const eventId = input.idempotencyKey?.trim() || parsed.eventId;
  const result: EnqueueOfflineLoopEventResult = enqueueOfflineLoopEvent(
    input.workspaceRoot,
    {
      loopId: parsed.loopId,
      eventId,
      eventType: parsed.eventType,
      ...(parsed.payload ? { payload: parsed.payload } : {}),
    },
  );
  return {
    status: 202,
    outcome: result.outcome,
    dedupeKey: result.entry.dedupeKey,
    eventId,
    eventType: parsed.eventType,
    loopId: parsed.loopId,
  };
}

/**
 * Start a localhost-only (127.0.0.1) signed webhook receiver.
 * POST /loops/webhook — HMAC body → offline queue.
 * GET /healthz — liveness for the runtime-active listener.
 */
export async function startLoopWebhookReceiver(
  options: LoopWebhookReceiverOptions,
): Promise<LoopWebhookReceiverHandle> {
  const maxBody = options.maxBodyBytes ?? LOOP_WEBHOOK_DEFAULT_MAX_BODY_BYTES;
  const portWanted = options.port ?? 0;

  const ingestRaw: LoopWebhookReceiverHandle["ingestRaw"] = (input) =>
    ingestSignedLoopWebhookEvent({
      workspaceRoot: options.workspaceRoot,
      signingSecret: options.signingSecret,
      rawBody: input.rawBody,
      signatureHeader: input.signatureHeader,
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      ...(input.timestampSec != null ? { timestampSec: input.timestampSec } : {}),
      ...(input.nowSec != null ? { nowSec: input.nowSec } : {}),
      ...(options.maxSkewSec != null ? { maxSkewSec: options.maxSkewSec } : {}),
      maxBodyBytes: maxBody,
      ...(options.defaultLoopId ? { defaultLoopId: options.defaultLoopId } : {}),
    });

  const server: Server = createServer((req, res) => {
    void (async () => {
      try {
        const host = "127.0.0.1";
        const url = new URL(req.url ?? "/", `http://${host}`);
        if (req.method === "GET" && url.pathname === "/healthz") {
          sendJson(res, 200, {
            ok: true,
            host,
            runtimeActive: true,
            note: "localhost-only; not a 24/7 cloud inbox",
          });
          return;
        }
        if (url.pathname !== "/loops/webhook") {
          sendJson(res, 404, { error: "not_found" });
          return;
        }
        if (req.method !== "POST") {
          sendJson(res, 405, {
            error: "method_not_allowed",
            code: "method_not_allowed",
          });
          return;
        }
        const contentType = (req.headers["content-type"] ?? "").toLowerCase();
        if (contentType && !contentType.includes("application/json")) {
          sendJson(res, 415, {
            error: "unsupported_media",
            code: "unsupported_media",
          });
          return;
        }
        const bodyResult = await readBody(req, maxBody);
        if (!bodyResult.ok) {
          sendJson(res, 413, {
            error: `Payload exceeds ${maxBody}B cap`,
            code: "payload_too_large",
          });
          return;
        }
        const signatureHeader = String(
          req.headers[LOOP_WEBHOOK_SIGNATURE_HEADER] ??
            req.headers["x-hub-signature-256"] ??
            "",
        );
        const idempotencyKey = String(
          req.headers[LOOP_WEBHOOK_IDEMPOTENCY_HEADER] ??
            req.headers["idempotency-key"] ??
            "",
        );
        const tsRaw = req.headers[LOOP_WEBHOOK_TIMESTAMP_HEADER];
        const timestampSec =
          typeof tsRaw === "string" && /^\d+$/.test(tsRaw.trim())
            ? Number(tsRaw.trim())
            : undefined;
        const outcome = ingestRaw({
          rawBody: bodyResult.body,
          signatureHeader,
          ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(timestampSec != null ? { timestampSec } : {}),
        });
        if (outcome.status === 202) {
          sendJson(res, 202, {
            outcome: outcome.outcome,
            dedupeKey: outcome.dedupeKey,
            eventId: outcome.eventId,
            eventType: outcome.eventType,
            loopId: outcome.loopId,
          });
          return;
        }
        sendJson(res, outcome.status, {
          error: outcome.error,
          code: outcome.code,
        });
      } catch (error) {
        sendJson(res, 500, {
          error: error instanceof Error ? error.message : "webhook_failed",
        });
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Hard lock: 127.0.0.1 ONLY — never 0.0.0.0 / :: / LAN.
    server.listen(portWanted, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Loop webhook receiver failed to bind 127.0.0.1");
  }

  return {
    host: "127.0.0.1",
    port: address.port,
    url: `http://127.0.0.1:${address.port}/loops/webhook`,
    ingestRaw,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export type LoopConnectorPollTriggerInput = {
  workspaceRoot: string;
  loopId: string;
  /** Connector / capability id for event typing (e.g. gmail.poll_history). */
  connectorId: string;
  /** Stable poll tick id — used as eventId for offline-queue dedupe. */
  pollId: string;
  payload?: Record<string, unknown>;
};

/**
 * Pull-based complement to the localhost webhook receiver.
 * Enqueues a synthetic poll tick into the offline queue so scheduled /
 * manual connector polls share the same recover→drain path. Does not open
 * sockets and does not claim 24/7 listening.
 */
export function triggerLoopConnectorPoll(
  input: LoopConnectorPollTriggerInput,
): EnqueueOfflineLoopEventResult {
  return enqueueOfflineLoopEvent(input.workspaceRoot, {
    loopId: input.loopId,
    eventId: input.pollId,
    eventType: `connector.poll.${input.connectorId}`,
    payload: {
      connectorId: input.connectorId,
      pollId: input.pollId,
      triggeredAt: new Date().toISOString(),
      onlineOnly: true,
      ...(input.payload ?? {}),
    },
  });
}

/** Generate a high-entropy signing secret for local receivers (never log). */
export function generateLoopWebhookSigningSecret(): string {
  return randomBytes(32).toString("hex");
}
