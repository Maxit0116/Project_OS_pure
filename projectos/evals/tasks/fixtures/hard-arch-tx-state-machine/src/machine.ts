import type { Order, OrderStatus, Transition } from "./types.ts";
import { OrderStorage } from "./storage.ts";
import { StatusIndex } from "./index-map.ts";

const ALLOWED: Transition[] = [
  { from: "draft", to: "placed" },
  { from: "placed", to: "paid" },
  { from: "placed", to: "cancelled" },
  { from: "draft", to: "cancelled" },
];

/**
 * BUG: writes storage first, then index. crashAfterStorage leaves divergent
 * state; rollback is a no-op.
 */
export class OrderMachine {
  readonly storage = new OrderStorage();
  readonly index = new StatusIndex();

  create(id: string, total: number): Order {
    const order = { id, status: "draft" as const, total };
    this.storage.put(order);
    this.index.set(order);
    return order;
  }

  transition(
    id: string,
    to: OrderStatus,
    opts?: { crashAfterStorage?: boolean },
  ): Order {
    const current = this.storage.get(id);
    if (!current) throw new Error("missing order");
    const ok = ALLOWED.some((t) => t.from === current.status && t.to === to);
    if (!ok) throw new Error(`illegal ${current.status} -> ${to}`);

    const next = { ...current, status: to };
    try {
      this.storage.putWithCrash(next, opts?.crashAfterStorage === true);
      this.index.set(next);
      return next;
    } catch (err) {
      // BUG: pretend to rollback but leave storage mutated.
      void err;
      return current;
    }
  }

  byStatus(status: OrderStatus): Order[] {
    return this.index
      .ids(status)
      .map((id) => this.storage.get(id))
      .filter((o): o is Order => !!o);
  }
}
