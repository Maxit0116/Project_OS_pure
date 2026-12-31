# Job Dispatcher SPEC

1. Priority queue: higher numeric priority runs first; FIFO within same priority.
2. Token-bucket rate limit: at most `rate` jobs may start per `perMs` window.
3. Cancellation: AbortSignal abort rejects with a message including `aborted`.
4. Idempotency: same `key` coalesces in-flight callers; successful results reuse for `ttlMs`; errors are not cached.
5. drain(): reject new submits with message including `draining`; resolve after in-flight work finishes.
