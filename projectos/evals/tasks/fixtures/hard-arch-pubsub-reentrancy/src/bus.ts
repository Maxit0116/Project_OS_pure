import type { Listener, Subscription } from "./types.ts";
import { createSubscriptionList } from "./subscription.ts";

/**
 * BUG: re-entrant publish mutates the same listener list mid-iteration,
 * reordering / double-firing; unsubscribe during emit leaks slots.
 */
export class EventBus<T> {
  #subs = createSubscriptionList<T>();

  subscribe(listener: Listener<T>): Subscription {
    return this.#subs.subscribe(listener);
  }

  publish(event: T): void {
    const list = this.#subs.listeners;
    for (let i = 0; i < list.length; i += 1) {
      const listener = list[i];
      if (!listener) continue;
      listener(event);
    }
  }

  size(): number {
    return this.#subs.size();
  }

  rawLength(): number {
    return this.#subs.rawLength();
  }
}
