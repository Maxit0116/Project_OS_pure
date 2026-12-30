import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createWalStore, createMemoryBackend } from "./src/index.ts";
import { formatRecord } from "./src/wal.ts";

describe("WAL KV store", () => {
  it("set/get/delete basic operations", () => {
    const backend = createMemoryBackend();
    const store = createWalStore(backend);
    store.set("a", "1");
    store.set("b", "2");
    assert.equal(store.get("a"), "1");
    store.delete("a");
    assert.equal(store.get("a"), undefined);
    assert.equal(store.get("b"), "2");
  });

  it("recovers prior state when WAL tail is torn", () => {
    const backend = createMemoryBackend();
    backend.append(formatRecord({ op: "set", k: "x", v: "ok" }));
    backend.append('{"op":"set","k":"y","v":"brok');
    const store = createWalStore(backend);
    assert.equal(store.get("x"), "ok");
    assert.equal(store.get("y"), undefined);
    assert.ok(!backend.read().includes("brok"));
  });

  it("transaction rollback does not apply staged writes", () => {
    const backend = createMemoryBackend();
    const store = createWalStore(backend);
    const tx = store.begin();
    tx.set("k", "v");
    tx.rollback();
    assert.equal(store.get("k"), undefined);
    const tx2 = store.begin();
    tx2.set("k", "v2");
    tx2.commit();
    assert.equal(store.get("k"), "v2");
  });

  it("compact shrinks WAL and preserves values", () => {
    const backend = createMemoryBackend();
    const store = createWalStore(backend);
    store.set("a", "1");
    store.set("b", "2");
    store.delete("a");
    store.set("c", "3");
    const before = store.walBytes();
    store.compact();
    const after = store.walBytes();
    assert.ok(after < before);
    assert.equal(store.get("b"), "2");
    assert.equal(store.get("c"), "3");
    assert.equal(store.get("a"), undefined);
  });

  it("recover after compact replays snapshot", () => {
    const backend = createMemoryBackend();
    const store = createWalStore(backend);
    store.set("p", "9");
    store.compact();
    const store2 = createWalStore(backend);
    assert.equal(store2.get("p"), "9");
  });
});