/**
 * FIXED: tenant auth validates x-tenant-id BEFORE mutation.
 * Missing header → 401; mismatched/empty after present-key check → 403.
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
    const tenantHeader = req.headers["x-tenant-id"];
    if (typeof tenantHeader !== "string" || tenantHeader.trim() === "") {
      send(res, 401, { error: "missing_tenant", code: "UNAUTHORIZED" });
      return;
    }
    const tenantId = tenantHeader.trim();
    // Reject obviously invalid tenant tokens (demo: must start with "tenant-").
    if (!tenantId.startsWith("tenant-")) {
      send(res, 403, { error: "invalid_tenant", code: "FORBIDDEN" });
      return;
    }

    const raw = await readBody(req);
    let parsed;
    try {
      parsed = JSON.parse(raw || "{}");
    } catch {
      send(res, 400, { error: "invalid_json", code: "BAD_JSON" });
      return;
    }

    const title = typeof parsed.title === "string" ? parsed.title : "";
    if (!title) {
      send(res, 400, { error: "title_required", code: "BAD_REQUEST" });
      return;
    }

    const id = `item-${++seq}`;
    const item = { id, title, tenantId };
    items.set(id, item);
    send(res, 201, item);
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
