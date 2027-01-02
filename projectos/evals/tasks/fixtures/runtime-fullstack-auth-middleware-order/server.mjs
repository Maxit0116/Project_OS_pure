/**
 * BUG: tenant auth runs AFTER the mutation and still returns 200 when
 * x-tenant-id is missing or mismatched — breaking the live HTTP contract.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);
/** @type {Map<string, { id: string, title: string, tenantId: string }>} */
const items = new Map();
let seq = 0;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, payload) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");

  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/items") {
    const raw = await readBody(req);
    let parsed;
    try {
      parsed = JSON.parse(raw || "{}");
    } catch {
      send(res, 400, { error: "invalid_json", code: "BAD_JSON" });
      return;
    }

    const title = typeof parsed.title === "string" ? parsed.title : "";
    const id = `item-${++seq}`;
    const tenantHeader =
      typeof req.headers["x-tenant-id"] === "string"
        ? req.headers["x-tenant-id"]
        : "";

    // BUG: mutate store before auth checks; missing/mismatched tenant still 200.
    items.set(id, { id, title, tenantId: tenantHeader || "public" });
    send(res, 200, { id, title, tenantId: tenantHeader || "public" });
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/items/")) {
    const id = url.pathname.slice("/api/items/".length);
    const item = items.get(id);
    if (!item) {
      send(res, 404, { error: "not_found", code: "NOT_FOUND" });
      return;
    }
    send(res, 200, item);
    return;
  }

  send(res, 404, { error: "not_found", code: "NOT_FOUND" });
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`auth-server ready on ${port}`);
});
