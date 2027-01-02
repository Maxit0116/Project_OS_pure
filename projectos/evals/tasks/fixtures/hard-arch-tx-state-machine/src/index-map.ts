import type { Order, OrderStatus } from "./types.ts";

/** Secondary index by status. BUG: mutates eagerly and drifts on crash. */
export class StatusIndex {
  #byStatus = new Map<OrderStatus, Set<string>>();

  constructor() {
    for (const s of ["draft", "placed", "paid", "cancelled"] as OrderStatus[]) {
      this.#byStatus.set(s, new Set());
    }
  }

  set(order: Order): void {
    for (const set of this.#byStatus.values()) set.delete(order.id);
    this.#byStatus.get(order.status)?.add(order.id);
  }

  ids(status: OrderStatus): string[] {
    return [...(this.#byStatus.get(status) ?? [])].sort();
  }

  clear(): void {
    for (const set of this.#byStatus.values()) set.clear();
  }
}
