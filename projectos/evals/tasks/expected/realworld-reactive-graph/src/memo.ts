import { newNodeId, subscribe, unsubscribe, type DepNode } from "./graph.ts";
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
  stale: boolean;
  computeCount: number;
  deps: Set<DepNode>;
  get(): T;
};

type AnyNode = CellImpl<unknown> | ComputedImpl<unknown>;

export function createGraph(): ReactiveGraph {
  const context: ComputedImpl<unknown>[] = [];

  function addDep(dep: DepNode): void {
    const active = context[context.length - 1];
    if (!active) return;
    if (!active.deps.has(dep)) {
      subscribe(dep, active);
      active.deps.add(dep);
    }
  }

  function markStale(node: DepNode): void {
    const stack: DepNode[] = [node];
    const seen = new Set<DepNode>();
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (seen.has(n)) continue;
      seen.add(n);
      if ((n as ComputedImpl<unknown>).kind === "computed") {
        const c = n as ComputedImpl<unknown>;
        c.stale = true;
      }
      for (const sub of n.subscribers) {
        stack.push(sub);
      }
    }
  }

  function updateComputed<T>(c: ComputedImpl<T>): T {
    if (context.includes(c as ComputedImpl<unknown>)) {
      throw new Error(`cycle detected: ${c.id}`);
    }
    for (const d of c.deps) {
      unsubscribe(d, c);
    }
    c.deps.clear();
    c.stale = false;
    c.computeCount += 1;
    context.push(c as ComputedImpl<unknown>);
    try {
      const v = c.fn();
      c.value = v;
      return v;
    } finally {
      context.pop();
    }
  }

  function cell<T>(init: T): Cell<T> {
    const c: CellImpl<T> = {
      kind: "cell",
      id: newNodeId("cell"),
      value: init,
      subscribers: new Set(),
      get() {
        addDep(c);
        return c.value;
      },
      set(v: T) {
        if (Object.is(v, c.value)) return;
        c.value = v;
        markStale(c as DepNode);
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
      stale: true,
      computeCount: 0,
      deps: new Set(),
      subscribers: new Set(),
      get() {
        // Always register as a dependency of the active computed *before*
        // possibly recomputing — otherwise pull-based parents never subscribe
        // when a child was already stale (breaks diamond invalidation).
        addDep(c);
        if (c.stale || c.value === undefined) {
          return updateComputed(c);
        }
        return c.value;
      },
    };
    return c;
  }

  return { cell, computed };
}

export function getComputeCount(c: Computed<unknown>): number {
  return (c as ComputedImpl<unknown>).computeCount;
}