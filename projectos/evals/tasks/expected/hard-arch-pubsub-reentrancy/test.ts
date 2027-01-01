import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EventBus } from "./src/index.ts";

describe("pubsub reentrancy", () => {
  it("unsubscribe during emit does not leak slots", () => {
    const bus = new EventBus<number>();
    const seen: number[] = [];
    const sub = bus.subscribe((n) => {
      seen.push(n);
      sub.unsubscribe();
    });
    bus.subscribe((n) => seen.push(n + 100));
    bus.publish(1);
    bus.publish(2);
    assert.deepEqual(seen, [1, 101, 102]);
    assert.equal(bus.size(), 1);
    assert.equal(bus.rawLength(), 1);
  });

  it("re-entrant publish preserves outer listener order", () => {
    const bus = new EventBus<string>();
    const seen: string[] = [];
    bus.subscribe((e) => {
      seen.push(`a:${e}`);
      if (e === "outer") bus.publish("inner");
    });
    bus.subscribe((e) => seen.push(`b:${e}`));
    bus.publish("outer");
    assert.deepEqual(seen, ["a:outer", "a:inner", "b:inner", "b:outer"]);
  });

  it("double unsubscribe is idempotent", () => {
    const bus = new EventBus<number>();
    const sub = bus.subscribe(() => undefined);
    sub.unsubscribe();
    sub.unsubscribe();
    assert.equal(bus.size(), 0);
    assert.equal(bus.rawLength(), 0);
  });
});
