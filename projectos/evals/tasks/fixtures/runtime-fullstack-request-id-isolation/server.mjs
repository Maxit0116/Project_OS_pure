/**
 * BUG: shared mutable `currentRequestId` is overwritten across concurrent
 * requests, so x-request-id response headers (and JSON echo) leak between
 * clients under concurrency.
 */
import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT || 0);
/** BUG: process-global request id shared across handlers. */
let currentRequestId = "";

function send(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  currentRequestId =
    req.headers["x-request-id"]?.toString().trim() || randomUUID();

  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true }, { "x-request-id": currentRequestId });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/echo") {
    const raw = await readBody(req).catch(() => "");
    // BUG: 40ms window so concurrent handlers overwrite currentRequestId
    // before the response is written (setImmediate alone is often too short).
    await new Promise((r) => setTimeout(r, 40));
    let message = "";
    try {
      message = JSON.parse(raw || "{}").message ?? "";
    } catch {
      message = "";
    }
    send(
      res,
      200,
      { message, requestId: currentRequestId },
      { "x-request-id": currentRequestId },
    );
    return;
  }

  send(res, 404, { error: "not_found", code: "NOT_FOUND" });
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`request-id-isolation-server ready on ${port}`);
});
