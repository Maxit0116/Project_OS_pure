/**
 * BUG: GET /api/events dumps a single JSON blob instead of a proper SSE
 * stream (text/event-stream with event:/data: frames). Clients that expect
 * Server-Sent Events never see incremental frames.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/events") {
    // BUG: wrong content-type + one-shot JSON instead of SSE frames.
    const payload = {
      events: [
        { event: "ready", data: { ok: true } },
        { event: "tick", data: { n: 1 } },
        { event: "done", data: { ok: true } },
      ],
    };
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(payload));
    return;
  }

  res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ error: "not_found", code: "NOT_FOUND" }));
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`sse-events-server ready on ${port}`);
});
