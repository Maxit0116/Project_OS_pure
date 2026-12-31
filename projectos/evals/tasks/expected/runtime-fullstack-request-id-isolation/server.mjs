/**
 * FIXED: per-request locals — x-request-id never leaks across concurrent clients.
 */
import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT || 0);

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
  const requestId =
    req.headers["x-request-id"]?.toString().trim() || randomUUID();

  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true }, { "x-request-id": requestId });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/echo") {
    const raw = await readBody(req).catch(() => "");
    await new Promise((r) => setImmediate(r));
    let message = "";
    try {
      message = JSON.parse(raw || "{}").message ?? "";
    } catch {
      message = "";
    }
    send(
      res,
      200,
      { message, requestId },
      { "x-request-id": requestId },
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
