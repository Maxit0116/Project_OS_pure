import type { AuditEvent } from "../types.ts";

/** BUG: record is a no-op (incomplete SPEC deliverable). */
export class AuditSink {
  record(_event: AuditEvent): void {}
  list(): AuditEvent[] { return []; }
}
