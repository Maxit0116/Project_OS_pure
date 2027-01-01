import assert from "node:assert/strict";
import test from "node:test";
import {
  MiniSseServer,
  createFakeResponse,
  streamTicks,
  type SseWriter,
} from "./src/index.ts";

test("streamTicks stops when client aborts mid-stream", async () => {
  const ac = new AbortController();
  const frames: string[] = [];
  const writer: SseWriter = {
    closed: false,
    write(frame) {
      if (writer.closed) return false;
      frames.push(`${frame.event}:${frame.data}`);
      if (frames.length === 2) ac.abort();
      return true;
    },
    end() {
      writer.closed = true;
    },
  };
  const written = await streamTicks(writer, 20, ac.signal);
  assert.ok(written < 22, `expected early stop, wrote ${written}`);
  assert.equal(writer.closed, true);
  assert.ok(!frames.some((f) => f.startsWith("done:")));
});

test("server drain waits for in-flight SSE then reports abort", async () => {
  const server = new MiniSseServer();
  const res = createFakeResponse();
  const ac = new AbortController();
  const pending = server.handleSse(res, 30, ac.signal);
  await new Promise((r) => setTimeout(r, 15));
  ac.abort();
  server.noteAbort();
  await pending;
  const drained = await server.drain(500);
  assert.equal(drained.inFlight, 0);
  assert.equal(drained.aborted, 1);
  assert.ok(res.ended);
});
