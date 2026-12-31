import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createBackpressure,
  createSseProxy,
  indexAfterCursor,
  type SseEvent,
} from "./src/index.ts";

const history: SseEvent[] = [
  { id: "1", data: "a" },
  { id: "2", data: "b" },
  { id: "3", data: "c" },
  { id: "4", data: "d" },
];

describe("tier3 sse proxy backpressure resume", () => {
  it("Last-Event-ID resumes at the next event (no skip / no duplicate)", () => {
    assert.equal(indexAfterCursor(["1", "2", "3", "4"], "2"), 2);
    const proxy = createSseProxy(history, { highWater: 10, lowWater: 2 });
    proxy.resumeFrom("2");
    assert.deepEqual(
      proxy.buffered().map((e) => e.id),
      ["3", "4"],
    );
    assert.equal(proxy.pull()?.id, "3");
    assert.equal(proxy.pull()?.id, "4");
  });

  it("slow consumer: pauses at highWater and resumes after drain to lowWater", () => {
    const bp = createBackpressure({ highWater: 3, lowWater: 1 });
    bp.enqueue();
    bp.enqueue();
    bp.enqueue();
    assert.equal(bp.shouldPause(), true);
    assert.equal(bp.paused(), true);
    bp.dequeue();
    bp.dequeue();
    assert.equal(bp.size(), 1);
    assert.equal(bp.shouldResume(), true);
    assert.equal(bp.paused(), false);

    const proxy = createSseProxy([], { highWater: 2, lowWater: 0 });
    proxy.push({ id: "10", data: "x" });
    proxy.push({ id: "11", data: "y" });
    assert.equal(proxy.upstreamPaused(), true);
    // Consumer can still pull while we also clear pause via shouldResume.
    assert.equal(proxy.pull()?.id, "10");
    assert.equal(proxy.pull()?.id, "11");
    assert.equal(proxy.upstreamPaused(), false);
  });

  it("graceful shutdown drains buffered events before finishing", async () => {
    const proxy = createSseProxy(
      [
        { id: "1", data: "a" },
        { id: "2", data: "b" },
      ],
      { highWater: 100, lowWater: 0 },
    );
    proxy.beginShutdown();
    assert.equal(proxy.pull(), undefined);
    const flushed = await proxy.drain();
    assert.deepEqual(
      flushed.map((e) => e.id),
      ["1", "2"],
    );
    assert.equal(proxy.buffered().length, 0);
  });
});
