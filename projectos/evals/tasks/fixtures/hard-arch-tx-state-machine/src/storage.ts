import type { Order } from "./types.ts";

/** Durable order map — BUG helpers mutate immediately without staging. */
export class OrderStorage {
  #rows = new Map<string, Order>();

  get(id: string): Order | undefined {
    const row = this.#rows.get(id);
    return row ? { ...row } : undefined;
  }

  put(order: Order): void {
    this.#rows.set(order.id, { ...order });
  }

  /** Simulate crash after writing storage but before index commit. */
  putWithCrash(order: Order, crash: boolean): void {
    this.#rows.set(order.id, { ...order });
    if (crash) {
      throw new Error("crash-after-storage");
    }
  }

  snapshot(): Order[] {
    return [...this.#rows.values()]
      .map((o) => ({ ...o }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
