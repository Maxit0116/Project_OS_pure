import type { Decision, Request } from "./types.ts";
import { authorize } from "./authz/policy.ts";

/**
 * BUG: incomplete facade — only checks authz, skips rate limit / audit / metrics.
 * Smoke tests that only assert authorize(reader,read) may look green.
 */
export class GatewayFacade {
  handle(req: Request): Decision {
    return authorize(req.actor, req.action, req.resource);
  }
}
