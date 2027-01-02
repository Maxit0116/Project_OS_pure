/**
 * BUG: push never waits when full (unbounded growth) and close() does not
 * wake pending waiters cleanly on abort.
 */
export class BoundedQueue<T> {
  readonly capacity: number;
  #items: T[] = [];
  #closed = false;
  #waiters: Array<() => void> = [];

  constructor(capacity: number) {
    this.capacity = capacity;
  }

  get size(): number {
    return this.#items.length;
  }

  get closed(): boolean {
    return this.#closed;
  }

  async push(item: T, signal?: AbortSignal): Promise<boolean> {
    void signal;
    if (this.#closed) return false;
    // BUG: ignore capacity — always enqueue.
    this.#items.push(item);
    this.#wake();
    return true;
  }

  async pop(signal?: AbortSignal): Promise<T | undefined> {
    void signal;
    while (this.#items.length === 0) {
      if (this.#closed) return undefined;
      await new Promise<void>((r) => this.#waiters.push(r));
    }
    return this.#items.shift();
  }

  close(): void {
    this.#closed = true;
    this.#wake();
  }

  /** Present but unused in the broken baseline (drain never clears). */
  clear(): number {
    const n = this.#items.length;
    this.#items = [];
    this.#wake();
    return n;
  }

  #wake(): void {
    const waiters = this.#waiters.splice(0);
    for (const w of waiters) w();
  }
}
