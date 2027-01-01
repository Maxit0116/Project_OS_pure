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
    while (this.#items.length >= this.capacity) {
      if (this.#closed) return false;
      if (signal?.aborted) return false;
      await waitAbortable(signal, (wake) => this.#waiters.push(wake));
    }
    if (this.#closed || signal?.aborted) return false;
    this.#items.push(item);
    this.#wake();
    return true;
  }

  async pop(signal?: AbortSignal): Promise<T | undefined> {
    while (this.#items.length === 0) {
      if (this.#closed) return undefined;
      if (signal?.aborted) return undefined;
      await waitAbortable(signal, (wake) => this.#waiters.push(wake));
    }
    const item = this.#items.shift();
    this.#wake();
    return item;
  }

  close(): void {
    this.#closed = true;
    this.#wake();
  }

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

function waitAbortable(
  signal: AbortSignal | undefined,
  register: (wake: () => void) => void,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const wake = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => wake();
    register(wake);
    if (signal) {
      if (signal.aborted) {
        wake();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}
