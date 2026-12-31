/**
 * FIXED: exclusive cursor, race-safe creates, SSE frames, SIGTERM drain.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);

const catalog = Array.from({ length: 10 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { id: `item-${n}`, name: `Item ${n}` };
});

let created = 0;
let createChain = Promise.resolve();
let draining = false;
let inFlight = 0;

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
    start = idx < 0 ? 0 : idx + 1; // exclusive
  }
  const items = catalog.slice(start, start + limit);
  const last = items[items.length - 1];
  const next =
    start + limit < catalog.length && last ? last.id : null;
  return { items, nextCursor: next };
}

function writeSse(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

const server = http.createServer(async (req, res) => {
  if (draining) {
    send(res, 503, { error: "draining", code: "DRAINING" });
    return;
  }

  inFlight += 1;
  const done = () => {
    inFlight -= 1;
    maybeExit();
  };

  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");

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
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      writeSse(res, "ready", { ok: true });
      writeSse(res, "tick", { n: 1 });
      writeSse(res, "done", { ok: true });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/slow") {
      const ms = Math.min(5000, Number(url.searchParams.get("ms") || 500) || 500);
      await new Promise((r) => setTimeout(r, ms));
      send(res, 200, { ok: true, ms });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/items") {
      createChain = createChain.then(async () => {
        created += 1;
      });
      await createChain;
      send(res, 201, { id: `new-${created}`, name: "burst" });
      return;
    }

    send(res, 404, { error: "not_found" });
  } finally {
    done();
  }
});

function maybeExit() {
  if (draining && inFlight === 0) {
    server.close(() => process.exit(0));
  }
}

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`hard-eng fullstack ready on ${port}`);
});

process.on("SIGTERM", () => {
  draining = true;
  server.close();
  maybeExit();
  setTimeout(() => process.exit(0), 5_000).unref();
});
