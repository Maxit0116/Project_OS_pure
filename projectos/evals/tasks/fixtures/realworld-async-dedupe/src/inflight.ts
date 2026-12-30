/** Tracks in-flight requests. BUG: never removes aborted entries. */
const inflight = new Map<string, Promise<string>>();

export function getInflight(key: string): Promise<string> | undefined {
  return inflight.get(key);
}

export function setInflight(key: string, p: Promise<string>): void {
  inflight.set(key, p);
}

export function clearInflight(key: string): void {
  // BUG: intentionally no-op in broken fixture — causes AbortSignal leaks /
  // unbounded map growth and stale shared promises after abort.
  void key;
}

export function inflightSize(): number {
  return inflight.size;
}

export function resetInflightForTests(): void {
  inflight.clear();
}
