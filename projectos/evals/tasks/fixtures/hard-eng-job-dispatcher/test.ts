import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDispatcher, DrainingError } from "./src/index.ts";

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

describe("job dispatcher", () => {
  it("runs higher priority first", async () => {
    const order: string[] = [];
    const d = createDispatcher({
      maxTokens: 10,
      refillPerMs: 1,
      idempotencyTtlMs: 5_000,
    });
    await Promise.all([
      d.submit("a", {
        id: "a",
        priority: 1,
        run: async () => {
          order.push("a");
        },
      }),
      d.submit("b", {
        id: "b",
        priority: 10,
        run: async () => {
          order.push("b");
        },
      }),
    ]);
    assert.deepEqual(order, ["b", "a"]);
  });

  it("respects token bucket rate", async () => {
    const d = createDispatcher({
      maxTokens: 1,
      refillPerMs: 0.05,
      idempotencyTtlMs: 1_000,
    });
    const started: number[] = [];
    const t0 = Date.now();
    const mk = (id: string) =>
      d.submit(id, {
        id,
        priority: 0,
        run: async () => {
          started.push(Date.now() - t0);
          await sleep(5);
        },
      });
    await Promise.all([mk("1"), mk("2")]);
    assert.ok(started[1]! - started[0]! >= 15);
  });

  it("coalesces idempotent keys", async () => {
    let runs = 0;
    const d = createDispatcher({
      maxTokens: 5,
      refillPerMs: 1,
      idempotencyTtlMs: 10_000,
    });
    const job = {
      id: "j",
      priority: 0,
      run: async () => {
        runs += 1;
        await sleep(20);
      },
    };
    await Promise.all([d.submit("same", job), d.submit("same", job)]);
    assert.equal(runs, 1);
  });

  it("stops dequeuing when AbortSignal fires", async () => {
    const ac = new AbortController();
    const d = createDispatcher({
      maxTokens: 10,
      refillPerMs: 1,
      idempotencyTtlMs: 1_000,
      signal: ac.signal,
    });
    let ran = false;
    const first = d.submit("x", {
      id: "x",
      priority: 0,
      run: async () => {
        await sleep(30);
        ran = true;
      },
    });
    ac.abort();
    await sleep(5);
    let rejected = false;
    try {
      await d.submit("y", {
        id: "y",
        priority: 0,
        run: async () => {},
      });
    } catch (e) {
      rejected = e instanceof DOMException && e.name === "AbortError";
    }
    await first;
    assert.equal(ran, true);
    assert.equal(rejected, true);
  });

  it("drain rejects new work and waits for in-flight", async () => {
    const d = createDispatcher({
      maxTokens: 10,
      refillPerMs: 1,
      idempotencyTtlMs: 1_000,
    });
    let done = false;
    const inflight = d.submit("z", {
      id: "z",
      priority: 0,
      run: async () => {
        await sleep(40);
        done = true;
      },
    });
    const draining = d.drain();
    let threw = false;
    try {
      await d.submit("nope", {
        id: "nope",
        priority: 0,
        run: async () => {},
      });
    } catch (e) {
      threw = e instanceof DrainingError;
    }
    await inflight;
    await draining;
    assert.equal(done, true);
    assert.equal(threw, true);
  });
});
