export function createIdempotencyStore(_ttlMs: number) {
  return {
    get(_key: string): { kind: "miss" } { return { kind: "miss" }; },
    begin(_key: string): void {},
    wait(_key: string): Promise<unknown> { return Promise.reject(new Error("nope")); },
    complete(_key: string, _value: unknown): void {},
    fail(_key: string, _err: unknown): void {},
  };
}
