const inflight = new Map<string, Promise<void>>();

export function getInflight(key: string): Promise<void> | undefined {
  return inflight.get(key);
}

export function track(key: string, p: Promise<void>): void {
  inflight.set(key, p);
  p.finally(() => inflight.delete(key));
}
