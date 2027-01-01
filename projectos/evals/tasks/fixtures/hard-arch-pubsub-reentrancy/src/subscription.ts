import type { Listener, Subscription } from "./types.ts";

/** BUG: unsubscribe during emit leaves zombie entries in the live array. */
export function createSubscriptionList<T>() {
  const listeners: Array<Listener<T> | null> = [];

  function subscribe(listener: Listener<T>): Subscription {
    listeners.push(listener);
    let active = true;
    return {
      unsubscribe() {
        if (!active) return;
        active = false;
        const idx = listeners.indexOf(listener);
        // BUG: splice during iteration shifts indices / or leave null holes
        // that still count toward size without being skipped consistently.
        if (idx >= 0) listeners[idx] = null;
      },
    };
  }

  function snapshot(): Array<Listener<T>> {
    // BUG: returns live array reference, not a snapshot copy.
    return listeners.filter((l): l is Listener<T> => l !== null);
  }

  function size(): number {
    return listeners.filter((l) => l !== null).length;
  }

  /** Expose raw for leak assertions. */
  function rawLength(): number {
    return listeners.length;
  }

  return { subscribe, snapshot, size, rawLength, listeners };
}
