import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createDedupingClient,
  inflightSize,
  resetInflightForTests,
} from "./src/index.ts";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("async dedupe + AbortSignal", () => {
  it("dedupes concurrent identical URLs into one upstream fetch", async () => {
    resetInflightForTests();
    let calls = 0;
    const gate = deferred<string>();
    const client = createDedupingClient({
      fetch: async () => {
        calls += 1;
        return gate.promise;
      },
    });
    const a = client.get("/x");
    const b = client.get("/x");
    assert.equal(calls, 1);
    gate.resolve("ok");
    assert.deepEqual(await Promise.all([a, b]), ["ok", "ok"]);
    assert.equal(inflightSize(), 0);
  });

  it("clears inflight after settle so a later call refetches", async () => {
    resetInflightForTests();
    let calls = 0;
    const client = createDedupingClient({
      fetch: async () => {
        calls += 1;
        return `v${calls}`;
      },
    });
    assert.equal(await client.get("/y"), "v1");
    assert.equal(await client.get("/y"), "v2");
    assert.equal(calls, 2);
    assert.equal(inflightSize(), 0);
  });

  it("aborts waiters without leaking inflight entries", async () => {
    resetInflightForTests();
    let upstreamAbort = false;
    const gate = deferred<string>();
    const client = createDedupingClient({
      fetch: async (_url, init) => {
        const signal = init?.signal;
        if (signal) {
          if (signal.aborted) {
            upstreamAbort = true;
            throw new Error("aborted");
          }
          signal.addEventListener("abort", () => {
            upstreamAbort = true;
            gate.reject(new Error("aborted"));
          });
        }
        return gate.promise;
      },
    });
    const ac = new AbortController();
    const p = client.get("/z", { signal: ac.signal });
    ac.abort();
    await assert.rejects(p);
    // Allow microtasks to flush cleanup.
    await Promise.resolve();
    assert.equal(inflightSize(), 0);
    assert.equal(upstreamAbort, true);
  });
});
