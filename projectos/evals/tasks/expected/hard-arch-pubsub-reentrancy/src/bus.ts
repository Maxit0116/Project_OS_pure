import type { Listener, Subscription } from "./types.ts";
import { createSubscriptionList } from "./subscription.ts";

export class EventBus<T> {
  #subs = createSubscriptionList<T>();

  subscribe(listener: Listener<T>): Subscription {
    return this.#subs.subscribe(listener);
  }

  publish(event: T): void {
    const list = this.#subs.snapshot();
    for (const listener of list) {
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
