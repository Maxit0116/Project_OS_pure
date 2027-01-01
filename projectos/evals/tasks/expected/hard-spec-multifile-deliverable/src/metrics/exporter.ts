import type { MetricsSnapshot } from "../types.ts";

export class MetricsExporter {
  #allow = 0;
  #deny = 0;
  #rate_limited = 0;
  snapshot(): MetricsSnapshot {
    return { allow: this.#allow, deny: this.#deny, rate_limited: this.#rate_limited };
  }
  markAllow(): void { this.#allow++; }
  markDeny(): void { this.#deny++; }
  markRateLimited(): void { this.#rate_limited++; }
}
