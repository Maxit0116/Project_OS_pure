type Entry =
  | {
      kind: "inflight";
      waiters: Array<{
        resolve: (v: unknown) => void;
        reject: (e: unknown) => void;
      }>;
    }
  | { kind: "done"; value: unknown; expiresAt: number };

export function createIdempotencyStore(ttlMs: number) {
  const map = new Map<string, Entry>();
  return {
    get(
      key: string,
    ):
      | { kind: "miss" }
      | { kind: "inflight" }
      | { kind: "hit"; value: unknown } {
      const e = map.get(key);
      if (!e) return { kind: "miss" };
      if (e.kind === "inflight") return { kind: "inflight" };
      if (Date.now() > e.expiresAt) {
        map.delete(key);
        return { kind: "miss" };
      }
      return { kind: "hit", value: e.value };
    },
    begin(key: string): void {
      map.set(key, { kind: "inflight", waiters: [] });
    },
    wait(key: string): Promise<unknown> {
      const e = map.get(key);
      if (!e || e.kind !== "inflight") {
        return Promise.reject(new Error("no inflight"));
      }
      return new Promise((resolve, reject) => {
        e.waiters.push({ resolve, reject });
      });
    },
    complete(key: string, value: unknown): void {
      const e = map.get(key);
      if (e?.kind === "inflight") {
        for (const w of e.waiters) w.resolve(value);
      }
      map.set(key, { kind: "done", value, expiresAt: Date.now() + ttlMs });
    },
    fail(key: string, err: unknown): void {
      const e = map.get(key);
      if (e?.kind === "inflight") {
        for (const w of e.waiters) w.reject(err);
      }
      map.delete(key);
    },
  };
}
