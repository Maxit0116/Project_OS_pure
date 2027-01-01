# Gateway Facade SPEC

Implement ALL of the following modules. Smoke coverage of a single module is insufficient.

1. `src/authz/policy.ts` — `authorize(actor, action, resource): Decision`
   - deny by default; allow only when role grants action on resource type
2. `src/limits/rate-limiter.ts` — token bucket `allow(key, cost=1): boolean`
   - capacity 10, refill 1 token / 100ms; reject when empty
3. `src/audit/sink.ts` — `record(event)` append-only; `list()` returns copy
4. `src/metrics/exporter.ts` — counters for allow/deny/rate_limited; `snapshot()`
5. `src/facade.ts` — `handle(request)` wires authz → rate limit → audit → metrics

The public facade MUST call every module on the success path and record denials.
