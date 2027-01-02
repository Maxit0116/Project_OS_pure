import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appendWithOutbox,
  consumeOnce,
  createOutboxStore,
  reconcileAfterRestore,
  replayUnpublished,
} from "./src/index.ts";

describe("tier3 event-sourcing outbox idempotency", () => {
  it("transactional outbox is atomic under simulated crash", () => {
    const store = createOutboxStore();
    appendWithOutbox(
      store,
      { aggregateId: "acct-1", type: "Credit", payload: { cents: 100 } },
      "evt-1",
      { simulateCrash: true },
    );
    // Neither domain nor outbox may partially commit.
    assert.equal(store.listDomain().length, 0);
    assert.equal(store.listOutbox().length, 0);

    appendWithOutbox(
      store,
      { aggregateId: "acct-1", type: "Credit", payload: { cents: 50 } },
      "evt-2",
    );
    assert.equal(store.listDomain().length, 1);
    assert.equal(store.listOutbox(true).length, 1);
    assert.equal(store.listOutbox(true)[0]?.idempotencyKey, "evt-2");
  });

  it("consumer dedupes redelivery by idempotency key", async () => {
    const store = createOutboxStore();
    appendWithOutbox(
      store,
      { aggregateId: "a", type: "X", payload: 1 },
      "same-key",
    );
    const calls: string[] = [];
    await consumeOnce(store, (r) => {
      calls.push(r.idempotencyKey);
    }, () => 100);

    // Simulate at-least-once redelivery: same row becomes unpublished again,
    // but processed receipts must still suppress the handler.
    const snap = JSON.parse(store.snapshot()) as {
      domain: unknown[];
      outbox: Array<Record<string, unknown>>;
      processed: unknown[];
      nextSeq: number;
    };
    snap.outbox = snap.outbox.map((o) => ({ ...o, published: false }));
    store.restore(JSON.stringify(snap));
    reconcileAfterRestore(store);

    await consumeOnce(store, (r) => {
      calls.push(r.idempotencyKey);
    }, () => 200);

    assert.deepEqual(calls, ["same-key"]);
    assert.equal(store.listProcessed().length, 1);
    assert.equal(store.listOutbox(true).length, 0);
  });

  it("crash-replay preserves seq ordering and processed consistency", async () => {
    const store = createOutboxStore();
    appendWithOutbox(store, { aggregateId: "a", type: "A", payload: 1 }, "z-key");
    appendWithOutbox(store, { aggregateId: "a", type: "B", payload: 2 }, "a-key");
    appendWithOutbox(store, { aggregateId: "a", type: "C", payload: 3 }, "m-key");

    const ordered = replayUnpublished(store).map((r) => r.seq);
    assert.deepEqual(ordered, [1, 2, 3]);

    const seen: number[] = [];
    await consumeOnce(store, (r) => {
      seen.push(r.seq);
    }, () => 42);
    assert.deepEqual(seen, [1, 2, 3]);

    const snap = store.snapshot();
    const store2 = createOutboxStore();
    store2.restore(snap);
    reconcileAfterRestore(store2);
    assert.equal(store2.listProcessed().length, 3);
    assert.equal(store2.listOutbox(true).length, 0);
  });
});
