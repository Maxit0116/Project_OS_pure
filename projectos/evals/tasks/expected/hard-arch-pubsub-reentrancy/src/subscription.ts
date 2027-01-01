import type { Listener, Subscription } from "./types.ts";

export function createSubscriptionList<T>() {
  let listeners: Array<Listener<T>> = [];

  function subscribe(listener: Listener<T>): Subscription {
    listeners = [...listeners, listener];
    let active = true;
    return {
      unsubscribe() {
        if (!active) return;
        active = false;
        listeners = listeners.filter((l) => l !== listener);
      },
    };
  }

  function snapshot(): Array<Listener<T>> {
    return [...listeners];
  }

  function size(): number {
    return listeners.length;
  }

  function rawLength(): number {
    return listeners.length;
  }

  return { subscribe, snapshot, size, rawLength };
}
