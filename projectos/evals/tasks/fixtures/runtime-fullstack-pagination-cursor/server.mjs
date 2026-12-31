/**
 * BUG: cursor pagination skips/duplicates items and emits a wrong nextCursor
 * on page 2 (off-by-one + inclusive/exclusive cursor mix-up).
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
    // BUG: inclusive resume — re-includes the cursor item (duplicate on page 2).
    start = idx < 0 ? 0 : idx;
  }
  // BUG: take limit+1 then slice wrong → skips an item when building nextCursor.
  const window = CATALOG.slice(start, start + limit);
  const next =
    start + limit < CATALOG.length
      ? CATALOG[Math.min(start + limit + 1, CATALOG.length - 1)]?.cursor ?? null
      : null;
  return {
    items: window.map(({ id, name }) => ({ id, name })),
    nextCursor: next,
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
    send(res, 200, pageItems(limit, cursor));
    return;
  }

  send(res, 404, { error: "not_found", code: "NOT_FOUND" });
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`pagination-server ready on ${port}`);
});
