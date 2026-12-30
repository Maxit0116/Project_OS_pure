import { newNodeId, subscribe, type DepNode } from "./graph.ts";
import type { Cell, Computed, ReactiveGraph } from "./types.ts";

type CellImpl<T> = DepNode & {
  kind: "cell";
  value: T;
  get(): T;
  set(v: T): void;
};

type ComputedImpl<T> = DepNode & {
  kind: "computed";
  fn: () => T;
  value: T | undefined;
  computeCount: number;
  get(): T;
};

/**
 * BUGS: eager push notify (diamond glitch); no cycle detection; recomputes on every get().
 */
export function createGraph(): ReactiveGraph {
  let computing: ComputedImpl<unknown> | null = null;

  function trackDep(dep: DepNode): void {
    if (computing) subscribe(dep, computing);
  }

  function pushRecompute(from: DepNode): void {
    for (const sub of from.subscribers) {
      const c = sub as ComputedImpl<unknown>;
      if (c.kind === "computed") {
        c.value = c.fn();
        c.computeCount += 1;
        pushRecompute(c);
      }
    }
  }

  function cell<T>(init: T): Cell<T> {
    const c: CellImpl<T> = {
      kind: "cell",
      id: newNodeId("cell"),
      value: init,
      subscribers: new Set(),
      get() {
        trackDep(c);
        return c.value;
      },
      set(v: T) {
        c.value = v;
        pushRecompute(c);
      },
    };
    return c;
  }

  function computed<T>(fn: () => T): Computed<T> {
    const c: ComputedImpl<T> = {
      kind: "computed",
      id: newNodeId("computed"),
      fn,
      value: undefined,
      computeCount: 0,
      subscribers: new Set(),
      get() {
        computing = c as ComputedImpl<unknown>;
        try {
          const v = c.fn();
          c.value = v;
          c.computeCount += 1;
          return v;
        } finally {
          computing = null;
        }
      },
    };
    return c;
  }

  return { cell, computed };
}

export function getComputeCount(c: Computed<unknown>): number {
  return (c as ComputedImpl<unknown>).computeCount;
}