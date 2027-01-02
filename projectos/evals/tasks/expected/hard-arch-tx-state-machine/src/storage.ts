import type { Order } from "./types.ts";

export class OrderStorage {
  #rows = new Map<string, Order>();

  get(id: string): Order | undefined {
    const row = this.#rows.get(id);
    return row ? { ...row } : undefined;
  }

  put(order: Order): void {
    this.#rows.set(order.id, { ...order });
  }

  /** Staging-aware write used by the state machine transaction. */
  replaceAll(next: Map<string, Order>): void {
    this.#rows = new Map([...next.entries()].map(([k, v]) => [k, { ...v }]));
  }

  cloneMap(): Map<string, Order> {
    return new Map([...this.#rows.entries()].map(([k, v]) => [k, { ...v }]));
  }

  snapshot(): Order[] {
    return [...this.#rows.values()]
      .map((o) => ({ ...o }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}
