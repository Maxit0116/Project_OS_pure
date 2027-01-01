import assert from "node:assert/strict";
import test from "node:test";
import {
  MiniHttpServer,
  createFakeResponse,
} from "./src/index.ts";

test("rejects new work after close", async () => {
  const server = new MiniHttpServer();
  server.close();
  const res = createFakeResponse();
  await server.handle({ id: "late" }, res, 5);
  assert.equal(res.status, 503);
  assert.equal(res.ended, true);
  assert.equal(server.stats().accepting, false);
});

test("drain waits for in-flight requests after close", async () => {
  const server = new MiniHttpServer();
  const res = createFakeResponse();
  const pending = server.handle({ id: "slow" }, res, 40);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(server.stats().inFlight, 1);
  server.close();
  const drained = await server.drain(500);
  assert.equal(drained.inFlight, 0);
  assert.equal(drained.accepting, false);
  await pending;
  assert.equal(res.ended, true);
  assert.equal(res.body, "ok:slow");
});

test("client abort stops in-flight work and records abort", async () => {
  const server = new MiniHttpServer();
  const ac = new AbortController();
  const res = createFakeResponse();
  const pending = server.handle({ id: "ab", signal: ac.signal }, res, 80);
  await new Promise((r) => setTimeout(r, 5));
  ac.abort();
  server.noteAbort();
  await pending;
  const drained = await server.drain(200);
  assert.equal(drained.inFlight, 0);
  assert.equal(drained.aborted, 1);
  assert.ok(res.ended);
  assert.notEqual(res.body, "ok:ab");
});
