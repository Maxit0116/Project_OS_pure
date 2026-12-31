/**
 * BUG: concurrent POST /api/inc lost-updates — naive read/modify/write on a
 * shared in-memory counter without serialization, so parallel increments
 * drop updates under load.
 */
import http from "node:http";

const PORT = Number(process.env.PORT || 0);
let counter = 0;

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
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

async function bump() {
  // BUG: yield between read and write so concurrent requests race.
  const current = counter;
  await new Promise((r) => setTimeout(r, 15));
  counter = current + 1;
  return counter;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");

  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/counter") {
    send(res, 200, { value: counter });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/inc") {
    await readBody(req).catch(() => "");
    const value = await bump();
    send(res, 200, { value });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/reset") {
    counter = 0;
    send(res, 200, { value: 0 });
    return;
  }

  send(res, 404, { error: "not_found", code: "NOT_FOUND" });
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`json-store-race-server ready on ${port}`);
});
