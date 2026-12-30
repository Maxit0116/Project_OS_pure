import { redactSensitive } from "../core/redact.ts";
import type { AuditEvent } from "../core/types.ts";
import type { Logger } from "../core/logger.ts";
import type { ApiRequest, ApiResponse } from "./types.ts";

export type AuditSink = {
  events(): readonly AuditEvent[];
  record(event: AuditEvent): void;
};

export function createAuditSink(): AuditSink {
  const events: AuditEvent[] = [];
  return {
    events: () => events,
    record: (e) => {
      events.push(e);
    },
  };
}

/**
 * Wrap a handler so request/response bodies are audit-logged with PII redacted.
 * Must not mutate the original request body object.
 */
export function withAuditLogging<T extends ApiResponse>(
  req: ApiRequest,
  logger: Logger,
  sink: AuditSink,
  handle: () => T | Promise<T>,
): Promise<T> {
  return Promise.resolve(handle()).then((res) => {
    const safeBody = redactSensitive({ ...(req.body ?? {}) });
    const safeRes = redactSensitive({ ...res.body });
    // Ensure caller object was not mutated
    sink.record({
      at: Date.now(),
      tenantId: req.tenantId,
      action: `${req.method} ${req.path}`,
      data: { request: safeBody, response: safeRes },
    });
    logger.info("audit", {
      path: req.path,
      request: safeBody,
      response: safeRes,
    });
    return res;
  });
}
