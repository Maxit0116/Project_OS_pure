import type { MetricsSnapshot } from "../types.ts";

/** BUG: metrics never increment. */
export class MetricsExporter {
  snapshot(): MetricsSnapshot {
    return { allow: 0, deny: 0, rate_limited: 0 };
  }
  markAllow(): void {}
  markDeny(): void {}
  markRateLimited(): void {}
}
