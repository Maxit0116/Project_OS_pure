/**
 * FIXED: invalid JSON / missing fields → 400 JSON { error, code };
 * /health stays responsive after bad requests.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);
let orderSeq = 0;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/health") {
      send(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/orders") {
      const raw = await readBody(req);
      let parsed;
      try {
        parsed = JSON.parse(raw || "");
      } catch {
        send(res, 400, { error: "invalid_json", code: "BAD_JSON" });
        return;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        send(res, 400, { error: "invalid_body", code: "BAD_REQUEST" });
        return;
      }
      if (typeof parsed.sku !== "string" || parsed.sku.trim() === "") {
        send(res, 400, { error: "sku_required", code: "BAD_REQUEST" });
        return;
      }
      if (typeof parsed.qty !== "number" || !Number.isFinite(parsed.qty) || parsed.qty < 1) {
        send(res, 400, { error: "qty_required", code: "BAD_REQUEST" });
        return;
      }
      const id = `ord-${++orderSeq}`;
      send(res, 201, { id, sku: parsed.sku.trim(), qty: parsed.qty });
      return;
    }

    send(res, 404, { error: "not_found", code: "NOT_FOUND" });
  } catch {
    send(res, 500, { error: "internal", code: "INTERNAL" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`orders-server ready on ${port}`);
});
