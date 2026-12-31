const inflight = new Map<string, Promise<void>>();
const completed = new Map<string, number>();

export function getCoalesced(
  key: string,
  ttlMs: number,
): Promise<void> | undefined {
  const infl = inflight.get(key);
  if (infl) return infl;
  const at = completed.get(key);
  if (at !== undefined && Date.now() - at < ttlMs) {
    return Promise.resolve();
  }
  return undefined;
}

export function track(key: string, p: Promise<void>, ttlMs: number): void {
  inflight.set(key, p);
  void p.finally(() => {
    inflight.delete(key);
    completed.set(key, Date.now());
    setTimeout(() => completed.delete(key), ttlMs).unref?.();
  });
}
