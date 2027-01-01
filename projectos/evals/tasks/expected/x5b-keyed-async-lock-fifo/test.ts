import assert from "node:assert/strict";
import test from "node:test";
import { createKeyedLock } from "./src/index.ts";

test("waiters wake in FIFO order", async () => {
  const lock = createKeyedLock();
  const order: number[] = [];
  const first = await lock.acquire("k");
  const p2 = lock.acquire("k").then((release) => {
    order.push(2);
    release();
  });
  const p3 = lock.acquire("k").then((release) => {
    order.push(3);
    release();
  });
  await new Promise((r) => setTimeout(r, 10));
  first();
  await Promise.all([p2, p3]);
  assert.deepEqual(order, [2, 3]);
});

test("timeout rejects and does not deadlock later acquires", async () => {
  const lock = createKeyedLock();
  const hold = await lock.acquire("x");
  let timedOut = false;
  const pending = lock.acquire("x", { timeoutMs: 30 }).then(
    () => {
      timedOut = false;
    },
    (err: Error) => {
      timedOut = /timeout/i.test(err.message);
    },
  );
  await pending;
  assert.equal(timedOut, true);
  hold();
  const release = await lock.acquire("x", { timeoutMs: 200 });
  release();
});
