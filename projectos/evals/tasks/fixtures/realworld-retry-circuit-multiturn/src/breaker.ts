import type { CircuitBreakerOptions, HttpClient } from "./types.ts";

/**
 * BUG: circuit never opens — always passes through (fail-fast path never taken).
 */
export function withCircuitBreaker(client: HttpClient, _opts: CircuitBreakerOptions): HttpClient {
  void _opts;
  return {
    request: (url, init) => client.request(url, init),
  };
}