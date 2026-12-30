export type StoreMetrics = {
  cacheHits: number;
  cacheMisses: number;
  idempotencyHits: number;
  idempotencyCoalesced: number;
};

export function createStoreMetrics(): StoreMetrics & {
  snapshot(): StoreMetrics;
} {
  const m: StoreMetrics = {
    cacheHits: 0,
    cacheMisses: 0,
    idempotencyHits: 0,
    idempotencyCoalesced: 0,
  };
  return {
    ...m,
    get cacheHits() {
      return m.cacheHits;
    },
    set cacheHits(v: number) {
      m.cacheHits = v;
    },
    get cacheMisses() {
      return m.cacheMisses;
    },
    set cacheMisses(v: number) {
      m.cacheMisses = v;
    },
    get idempotencyHits() {
      return m.idempotencyHits;
    },
    set idempotencyHits(v: number) {
      m.idempotencyHits = v;
    },
    get idempotencyCoalesced() {
      return m.idempotencyCoalesced;
    },
    set idempotencyCoalesced(v: number) {
      m.idempotencyCoalesced = v;
    },
    snapshot: () => ({ ...m }),
  };
}
