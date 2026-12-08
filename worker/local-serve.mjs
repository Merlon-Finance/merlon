// Serves ../site and the worker API from Node on http://127.0.0.1:8793, with an in-memory KV.
// node merlon/worker/local-serve.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "./src/index.js";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "site");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };
const store = new Map();
const env = {
  KV: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
  LOGS_RANGE: "100000",
  LOGS_RANGES_PER_RUN: "60",
  ASSETS: {
    fetch: async (req) => {
      let p = decodeURIComponent(new URL(req.url).pathname);
      if (p.endsWith("/")) p += "index.html";
      const f = path.join(SITE, p);
      if (!f.startsWith(SITE) || !fs.existsSync(f)) return new Response(fs.readFileSync(path.join(SITE, "404.html")), { status: 404, headers: { "content-type": TYPES[".html"] } });
      return new Response(fs.readFileSync(f), { headers: { "content-type": TYPES[path.extname(f)] || "application/octet-stream" } });
    },
  },
};
const ctx = { waitUntil: () => {} };
await worker.scheduled({}, env, { waitUntil: (p) => p });
await new Promise((r) => setTimeout(r, 15000));

http
  .createServer(async (req, res) => {
    const r = await worker.fetch(new Request("http://127.0.0.1:8793" + req.url, { method: req.method }), env, ctx);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  })
  .listen(8793, "127.0.0.1", () => console.log("serving http://127.0.0.1:8793"));
