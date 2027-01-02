import type { AuditEvent } from "../types.ts";

export class AuditSink {
  #events: AuditEvent[] = [];
  record(event: AuditEvent): void {
    this.#events.push({ ...event });
  }
  list(): AuditEvent[] {
    return this.#events.map((e) => ({ ...e }));
  }
}
