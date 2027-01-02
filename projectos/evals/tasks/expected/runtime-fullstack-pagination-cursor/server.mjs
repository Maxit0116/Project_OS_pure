/**
 * FIXED: exclusive cursor pagination with correct nextCursor (no dupes/skips).
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);

/** Stable catalog — 10 items with string cursors item-01 .. item-10 */
const CATALOG = Array.from({ length: 10 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { id: `item-${n}`, name: `Item ${n}`, cursor: `item-${n}` };
});

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function pageItems(limit, cursor) {
  let start = 0;
  if (cursor) {
    const idx = CATALOG.findIndex((it) => it.cursor === cursor);
    if (idx < 0) {
      return { items: [], nextCursor: null, error: "invalid_cursor" };
    }
    // Exclusive: resume AFTER the cursor item.
    start = idx + 1;
  }
  const window = CATALOG.slice(start, start + limit);
  const nextCursor =
    start + limit < CATALOG.length
      ? (window[window.length - 1]?.cursor ?? null)
      : null;
  return {
    items: window.map(({ id, name }) => ({ id, name })),
    nextCursor,
  };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");

  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/items") {
    const limitRaw = url.searchParams.get("limit");
    const limit = Math.min(50, Math.max(1, Number(limitRaw || 3) || 3));
    const cursor = url.searchParams.get("cursor") || "";
    const page = pageItems(limit, cursor);
    if (page.error) {
      send(res, 400, { error: page.error, code: "BAD_CURSOR" });
      return;
    }
    send(res, 200, { items: page.items, nextCursor: page.nextCursor });
    return;
  }

  send(res, 404, { error: "not_found", code: "NOT_FOUND" });
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`pagination-server ready on ${port}`);
});
