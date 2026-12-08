// Runs the worker's fetch/scheduled handlers in Node with an in-memory KV, for checks where `wrangler dev` cannot start.
// node merlon/worker/local-check.mjs
import worker from "./src/index.js";

const store = new Map();
const env = {
  KV: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
  ASSETS: { fetch: async () => new Response("asset", { status: 200 }) },
  LOGS_RANGE: "100000",
  LOGS_RANGES_PER_RUN: "60",
};
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };

const t0 = Date.now();
await worker.scheduled({}, env, ctx);
await Promise.all(pending);
console.log("refresh", Date.now() - t0, "ms");

const get = async (path) => (await worker.fetch(new Request("https://merlon.finance" + path), env, ctx)).json();
const index = await get("/v1/index");
console.log("index keys", Object.keys(index).join(","), "| scanError", index.scanError, "| scannedTo", index.scannedTo);
const feed = await get("/v1/changes?limit=8");
console.log("changes total kept", JSON.parse(store.get("changes")).changes.length, "| with time", JSON.parse(store.get("changes")).changes.filter((c) => c.time).length);
for (const c of feed.changes) console.log(c.time, c.type, c.target, c.roleName || "", c.account || c.implementation || "", c.holdsNow ?? "", c.holder?.verdict || "", c.tx.slice(0, 12));
const beacon = await get("/v1/changes?target=beacon&limit=3");
console.log("beacon filter", beacon.changes.length, beacon.changes.every((c) => c.target === "beacon"));
const tsla = await get("/v1/changes?target=TSLA&limit=3");
console.log("TSLA filter", tsla.changes.length);
