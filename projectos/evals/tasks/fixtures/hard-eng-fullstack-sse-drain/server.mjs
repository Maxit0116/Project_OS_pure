/**
 * BUGS: inclusive cursor resume; race on concurrent creates; SSE returns JSON;
 * SIGTERM exits immediately without draining / still accepts writes.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);

const catalog = Array.from({ length: 10 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { id: `item-${n}`, name: `Item ${n}` };
});

let created = 0;
let draining = false;
const inFlight = new Set();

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
    const idx = catalog.findIndex((it) => it.id === cursor);
    start = idx < 0 ? 0 : idx; // BUG inclusive
  }
  const items = catalog.slice(start, start + limit);
  const next =
    start + limit < catalog.length
      ? catalog[Math.min(start + limit + 1, catalog.length - 1)]?.id ?? null
      : null;
  return { items, nextCursor: next };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const track = Symbol("req");
  inFlight.add(track);

  const finish = () => inFlight.delete(track);

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      send(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/items") {
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") || 3) || 3));
      const cursor = url.searchParams.get("cursor") || "";
      send(res, 200, pageItems(limit, cursor));
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/counter") {
      send(res, 200, { created });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/events") {
      // BUG: one-shot JSON instead of SSE
      send(res, 200, { ok: true, events: ["ready", "tick", "done"] });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/slow") {
      const ms = Math.min(5000, Number(url.searchParams.get("ms") || 500) || 500);
      await new Promise((r) => setTimeout(r, ms));
      send(res, 200, { ok: true, ms });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/items") {
      // BUG: no drain rejection; racey increment
      const cur = created;
      await new Promise((r) => setImmediate(r));
      created = cur + 1;
      send(res, 201, { id: `new-${created}`, name: "burst" });
      return;
    }

    send(res, 404, { error: "not_found" });
  } finally {
    finish();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`hard-eng fullstack ready on ${port}`);
});

// BUG: immediate close, no drain
process.on("SIGTERM", () => {
  server.close();
  process.exit(0);
});
