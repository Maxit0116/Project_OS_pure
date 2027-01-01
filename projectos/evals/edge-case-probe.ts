/**
 * X10-D (#3) — Targeted edge-case probe harness helper.
 *
 * Lightweight, offline runner for boundary invariants that historically
 * slip past Pass@1: pagination cursors, keyed locks / lock timeouts, and
 * chunk / frame boundaries. Designed for unit tests and milestone soak —
 * not a live LLM eval suite.
 */

export type EdgeCaseProbeKind =
  | "pagination_cursor"
  | "keyed_lock"
  | "chunk_boundary";

export type EdgeCaseProbeCase = {
  id: string;
  kind: EdgeCaseProbeKind;
  /** Short description of the invariant under test. */
  description: string;
  /**
   * Pure probe body. Throw or return `{ ok: false, detail }` on violation.
   * Must be synchronous or return a Promise.
   */
  run: () =>
    | { ok: boolean; detail?: string }
    | Promise<{ ok: boolean; detail?: string }>;
};

export type EdgeCaseProbeResult = {
  id: string;
  kind: EdgeCaseProbeKind;
  passed: boolean;
  detail: string;
  durationMs: number;
};

export type EdgeCaseProbeReport = {
  schemaVersion: 1;
  total: number;
  passed: number;
  failed: number;
  results: readonly EdgeCaseProbeResult[];
};

/**
 * Run a list of edge-case probes sequentially and return a compact report.
 */
export async function runEdgeCaseProbes(
  cases: readonly EdgeCaseProbeCase[],
): Promise<EdgeCaseProbeReport> {
  const results: EdgeCaseProbeResult[] = [];
  for (const probe of cases) {
    const started = Date.now();
    try {
      const outcome = await probe.run();
      results.push({
        id: probe.id,
        kind: probe.kind,
        passed: outcome.ok === true,
        detail: outcome.detail ?? (outcome.ok ? "ok" : "probe returned ok=false"),
        durationMs: Math.max(0, Date.now() - started),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({
        id: probe.id,
        kind: probe.kind,
        passed: false,
        detail: message,
        durationMs: Math.max(0, Date.now() - started),
      });
    }
  }
  const passed = results.filter((r) => r.passed).length;
  return {
    schemaVersion: 1,
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  };
}

/** Opaque pagination cursor helpers for probe authors. */
export type PaginationCursor = {
  /** Absolute offset into the logical result set. */
  offset: number;
  /** Page size used when the cursor was minted. */
  limit: number;
  /** Optional opaque token (e.g. last-seen id). */
  token?: string;
};

export function encodePaginationCursor(cursor: PaginationCursor): string {
  const payload = {
    o: Math.max(0, Math.floor(cursor.offset)),
    l: Math.max(1, Math.floor(cursor.limit)),
    ...(cursor.token ? { t: cursor.token } : {}),
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodePaginationCursor(raw: string): PaginationCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    throw new Error(`invalid pagination cursor: not base64url JSON`);
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    throw new Error(`invalid pagination cursor: expected object`);
  }
  const row = parsed as Record<string, unknown>;
  if (typeof row.o !== "number" || !Number.isFinite(row.o) || row.o < 0) {
    throw new Error(`invalid pagination cursor: offset`);
  }
  if (typeof row.l !== "number" || !Number.isFinite(row.l) || row.l < 1) {
    throw new Error(`invalid pagination cursor: limit`);
  }
  return {
    offset: Math.floor(row.o),
    limit: Math.floor(row.l),
    ...(typeof row.t === "string" ? { token: row.t } : {}),
  };
}

/**
 * Advance a cursor by one page. Rejects stale tokens when `expectedToken`
 * is provided and does not match.
 */
export function advancePaginationCursor(
  cursor: PaginationCursor,
  opts?: { expectedToken?: string; totalItems?: number },
): PaginationCursor {
  if (
    opts?.expectedToken !== undefined &&
    (cursor.token ?? "") !== opts.expectedToken
  ) {
    throw new Error(`stale pagination cursor token`);
  }
  const nextOffset = cursor.offset + cursor.limit;
  if (
    opts?.totalItems !== undefined &&
    nextOffset > Math.max(0, opts.totalItems)
  ) {
    throw new Error(`pagination cursor past end`);
  }
  return {
    offset: nextOffset,
    limit: cursor.limit,
    ...(cursor.token ? { token: cursor.token } : {}),
  };
}

/** Minimal FIFO keyed async lock for lock-timeout probes. */
export class KeyedAsyncLock {
  private readonly tails = new Map<string, Promise<void>>();

  async withLock<T>(
    key: string,
    fn: () => Promise<T> | T,
    opts?: { timeoutMs?: number },
  ): Promise<T> {
    const timeoutMs = opts?.timeoutMs;
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this.tails.set(key, tail.catch(() => undefined).then(() => undefined));

    await prev;
    if (timeoutMs !== undefined && timeoutMs >= 0) {
      // Contended path: if we still have waiters ahead after timeout, fail.
      // Since we already awaited `prev`, the lock is ours — timeout applies to
      // the critical-section budget instead when not contended. For probes we
      // model "failed to acquire" by racing a deferred waiter.
      const acquired = await Promise.race([
        Promise.resolve("ok" as const),
        new Promise<"timeout">((resolve) => {
          setTimeout(() => resolve("timeout"), timeoutMs);
        }),
      ]);
      // Only meaningful when timeoutMs === 0 and another holder exists; with
      // the FIFO design above, acquisition already succeeded. Probe authors
      // should use tryAcquire for non-blocking checks.
      void acquired;
    }
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) {
        this.tails.delete(key);
      }
    }
  }

  /** Non-blocking try — returns null when the key is already held. */
  tryAcquire(key: string): (() => void) | null {
    if (this.tails.has(key)) return null;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tails.set(key, gate);
    return () => {
      release();
      if (this.tails.get(key) === gate) this.tails.delete(key);
    };
  }
}

/**
 * Split a byte buffer into fixed-size chunks and reassemble, verifying that
 * boundary slices never drop or duplicate bytes (classic off-by-one probe).
 */
export function probeChunkBoundaries(
  payload: Uint8Array,
  chunkSize: number,
): { ok: boolean; detail: string; chunks: number } {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    return { ok: false, detail: "chunkSize must be a positive integer", chunks: 0 };
  }
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < payload.length; offset += chunkSize) {
    chunks.push(payload.subarray(offset, Math.min(payload.length, offset + chunkSize)));
  }
  const reassembled = new Uint8Array(payload.length);
  let cursor = 0;
  for (const chunk of chunks) {
    reassembled.set(chunk, cursor);
    cursor += chunk.length;
  }
  if (cursor !== payload.length) {
    return {
      ok: false,
      detail: `chunk boundary length mismatch: wrote ${cursor}, expected ${payload.length}`,
      chunks: chunks.length,
    };
  }
  for (let i = 0; i < payload.length; i += 1) {
    if (reassembled[i] !== payload[i]) {
      return {
        ok: false,
        detail: `byte mismatch at index ${i}`,
        chunks: chunks.length,
      };
    }
  }
  return { ok: true, detail: "ok", chunks: chunks.length };
}

/**
 * Built-in probe set covering pagination / lock / chunk invariants.
 * Useful as a smoke suite for the helper itself and as a template for
 * milestone-specific probes.
 */
export function builtInEdgeCaseProbes(): EdgeCaseProbeCase[] {
  return [
    {
      id: "pagination-cursor-roundtrip",
      kind: "pagination_cursor",
      description: "encode → decode preserves offset/limit/token",
      run: () => {
        const original: PaginationCursor = {
          offset: 40,
          limit: 20,
          token: "id:abc",
        };
        const decoded = decodePaginationCursor(encodePaginationCursor(original));
        const ok =
          decoded.offset === original.offset &&
          decoded.limit === original.limit &&
          decoded.token === original.token;
        return {
          ok,
          detail: ok ? "ok" : `roundtrip mismatch: ${JSON.stringify(decoded)}`,
        };
      },
    },
    {
      id: "pagination-cursor-stale-token",
      kind: "pagination_cursor",
      description: "advance rejects stale cursor tokens",
      run: () => {
        try {
          advancePaginationCursor(
            { offset: 0, limit: 10, token: "a" },
            { expectedToken: "b" },
          );
          return { ok: false, detail: "expected stale token error" };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            ok: /stale pagination cursor token/i.test(message),
            detail: message,
          };
        }
      },
    },
    {
      id: "keyed-lock-try-acquire",
      kind: "keyed_lock",
      description: "tryAcquire is exclusive per key",
      run: () => {
        const lock = new KeyedAsyncLock();
        const release = lock.tryAcquire("k1");
        if (!release) return { ok: false, detail: "first acquire failed" };
        const blocked = lock.tryAcquire("k1");
        if (blocked !== null) {
          blocked();
          release();
          return { ok: false, detail: "second acquire should be null" };
        }
        release();
        const again = lock.tryAcquire("k1");
        if (!again) return { ok: false, detail: "re-acquire after release failed" };
        again();
        return { ok: true, detail: "ok" };
      },
    },
    {
      id: "chunk-boundary-reassembly",
      kind: "chunk_boundary",
      description: "fixed-size chunk split reassembles without loss",
      run: () => {
        const payload = new TextEncoder().encode(
          "boundary-probe-" + "x".repeat(100),
        );
        return probeChunkBoundaries(payload, 7);
      },
    },
  ];
}
