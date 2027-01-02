import type { Decision, Request } from "./types.ts";
import { authorize } from "./authz/policy.ts";
import { RateLimiter } from "./limits/rate-limiter.ts";
import { AuditSink } from "./audit/sink.ts";
import { MetricsExporter } from "./metrics/exporter.ts";

export class GatewayFacade {
  readonly limiter = new RateLimiter();
  readonly audit = new AuditSink();
  readonly metrics = new MetricsExporter();

  handle(req: Request, now = Date.now()): Decision {
    const auth = authorize(req.actor, req.action, req.resource);
    if (!auth.ok) {
      this.metrics.markDeny();
      this.audit.record({
        at: now,
        actorId: req.actor.id,
        action: req.action,
        resourceType: req.resource.type,
        resourceId: req.resource.id,
        outcome: "deny",
      });
      return auth;
    }
    if (!this.limiter.allow(req.actor.id)) {
      this.metrics.markRateLimited();
      this.audit.record({
        at: now,
        actorId: req.actor.id,
        action: req.action,
        resourceType: req.resource.type,
        resourceId: req.resource.id,
        outcome: "rate_limited",
      });
      return { ok: false, reason: "rate_limited" };
    }
    this.metrics.markAllow();
    this.audit.record({
      at: now,
      actorId: req.actor.id,
      action: req.action,
      resourceType: req.resource.type,
      resourceId: req.resource.id,
      outcome: "allow",
    });
    return { ok: true };
  }
}
