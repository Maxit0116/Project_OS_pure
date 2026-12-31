/**
 * BUG: invalid JSON / missing required fields return a bare text/html 500
 * instead of structured 400 JSON, and a bad request wedges /health so it
 * never responds again.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);
let wedged = false;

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

  if (req.method === "GET" && url.pathname === "/health") {
    if (wedged) {
      // BUG: prior bad request wedges health into a hanging response.
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/orders") {
    try {
      const raw = await readBody(req);
      // BUG: JSON.parse throws → caught below as HTML 500 (not 400 JSON).
      const parsed = JSON.parse(raw);
      // BUG: missing sku → HTML 500 instead of 400 JSON { error, code }.
      if (!parsed.sku) {
        wedged = true;
        res.writeHead(500, { "content-type": "text/html" });
        res.end("<h1>Internal Server Error</h1><p>sku required</p>");
        return;
      }
      if (typeof parsed.qty !== "number" || parsed.qty < 1) {
        wedged = true;
        res.writeHead(500, { "content-type": "text/html" });
        res.end("<h1>Internal Server Error</h1><p>qty required</p>");
        return;
      }
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "ord-1", sku: parsed.sku, qty: parsed.qty }));
    } catch {
      wedged = true;
      res.writeHead(500, { "content-type": "text/html" });
      res.end("<h1>Internal Server Error</h1><p>invalid json</p>");
    }
    return;
  }

  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`orders-server ready on ${port}`);
});
