# Job dispatcher SPEC

Implement `createDispatcher(options)` returning a dispatcher API.

## Job shape
```ts
{ id: string; priority: number; run: () => Promise<void> }
```
Higher `priority` runs first.

## Rate limit
Token bucket: `maxTokens` capacity, refill `refillPerMs` tokens per millisecond.
Each started job consumes 1 token. If no token, wait until refill (do not throw).

## AbortSignal
If `options.signal` aborts, stop dequeuing new jobs. In-flight jobs are not killed.

## Idempotency
`submit(key, job)`: if `key` already in-flight OR completed within `idempotencyTtlMs`, return the same promise (coalesce).

## drain()
Returns a promise that resolves when all in-flight jobs finish. While draining, `submit` rejects with `DrainingError`.

## createDispatcher options
`maxTokens`, `refillPerMs`, `idempotencyTtlMs`, optional `signal`.
