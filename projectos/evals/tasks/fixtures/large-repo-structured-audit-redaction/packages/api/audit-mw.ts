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

/** BUG: records raw request/response without redaction. */
export function withAuditLogging<T extends ApiResponse>(
  req: ApiRequest,
  logger: Logger,
  sink: AuditSink,
  handle: () => T | Promise<T>,
): Promise<T> {
  return Promise.resolve(handle()).then((res) => {
    sink.record({
      at: Date.now(),
      tenantId: req.tenantId,
      action: `${req.method} ${req.path}`,
      data: { request: req.body ?? {}, response: res.body },
    });
    logger.info("audit", {
      path: req.path,
      request: req.body ?? {},
      response: res.body,
    });
    return res;
  });
}
