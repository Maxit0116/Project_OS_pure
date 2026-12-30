import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createFramer, createRpcSession } from "./src/index.ts";
import type { JsonRpcMessage } from "./src/index.ts";

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

describe("JSON-RPC framer", () => {
  it("roundtrips Content-Length framing", () => {
    const framer = createFramer({ mode: "content-length" });
    const msg: JsonRpcMessage = { jsonrpc: "2.0", method: "ping", id: 1 };
    const encoded = framer.encode(msg);
    const decoded = framer.push(encoded);
    assert.equal(decoded.length, 1);
    assert.deepEqual(decoded[0], msg);
  });

  it("decodes when header and body arrive in split chunks", () => {
    const framer = createFramer({ mode: "content-length" });
    const msg: JsonRpcMessage = { jsonrpc: "2.0", method: "add", params: [1, 2], id: 9 };
    const encoded = framer.encode(msg);
    const split = Math.max(1, Math.floor(encoded.byteLength / 2));
    const a = framer.push(encoded.slice(0, split));
    assert.equal(a.length, 0);
    const b = framer.push(encoded.slice(split));
    assert.equal(b.length, 1);
    assert.deepEqual(b[0], msg);
  });

  it("uses UTF-8 byte length for non-ASCII payloads", () => {
    const framer = createFramer({ mode: "content-length" });
    const msg: JsonRpcMessage = {
      jsonrpc: "2.0",
      method: "greet",
      params: { text: "你好" },
      id: 2,
    };
    const encoded = framer.encode(msg);
    const decoded = framer.push(encoded);
    assert.deepEqual(decoded[0], msg);
  });

  it("auto mode accepts NDJSON when stream starts with {", () => {
    const framer = createFramer({ mode: "auto" });
    const line = JSON.stringify({ jsonrpc: "2.0", method: "ev", params: [1] });
    const decoded = framer.push(new TextEncoder().encode(`${line}\n`));
    assert.equal(decoded.length, 1);
    assert.equal(decoded[0]?.method, "ev");
  });

  it("correlates request/response and rejects RPC errors", async () => {
    const framer = createFramer();
    const outgoing: Uint8Array[] = [];
    const session = createRpcSession(framer, {
      timeoutMs: 500,
      send: (bytes) => {
        outgoing.push(bytes);
      },
    });
    const p = session.request("sum", { a: 1, b: 2 });
    assert.equal(session.pendingCount(), 1);
    const raw = outgoing[0]!;
    const [req] = framer.push(raw);
    assert.ok(req && "id" in req);
    session.handleIncoming({
      jsonrpc: "2.0",
      id: req.id as number,
      result: 3,
    });
    assert.equal(await p, 3);
    assert.equal(session.pendingCount(), 0);

    const p2 = session.request("fail");
    const raw2 = outgoing[1]!;
    const [req2] = framer.push(raw2);
    const p2Assert = assert.rejects(p2, /boom/);
    session.handleIncoming({
      jsonrpc: "2.0",
      id: req2?.id as number,
      error: { code: -1, message: "boom" },
    });
    await p2Assert;
  });

  it("cleans pending map on timeout", async () => {
    const framer = createFramer();
    const session = createRpcSession(framer, {
      timeoutMs: 20,
      send: () => {},
    });
    const p = session.request("slow");
    assert.equal(session.pendingCount(), 1);
    await assert.rejects(p, /timeout/);
    assert.equal(session.pendingCount(), 0);
  });
});