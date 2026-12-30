const inflight = new Map<string, Promise<string>>();

export function getInflight(key: string): Promise<string> | undefined {
  return inflight.get(key);
}

export function setInflight(key: string, p: Promise<string>): void {
  inflight.set(key, p);
}

export function clearInflight(key: string): void {
  inflight.delete(key);
}

export function inflightSize(): number {
  return inflight.size;
}

export function resetInflightForTests(): void {
  inflight.clear();
}
