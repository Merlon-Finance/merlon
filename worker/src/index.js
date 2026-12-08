import { rpc, isAddr } from "./chain.js";
import { buildIndex, TOPICS } from "./index-build.js";
import { checkAddress } from "./address.js";
import SEED from "./seed.json" with { type: "json" };
import DEMO_VAULT from "./demo-vault.json" with { type: "json" };

const VAULT = {
  deployed: true,
  chainId: 4663,
  factory: "0x370c0b63beb7e865e24ae506361e844ce81d6cf6",
  deployTx: "0xae1d91f40e4428f5ee2eed257d3751844a04876faeb4ce226aa641353f761281",
  sourcify: "https://repo.sourcify.dev/4663/0x370c0b63beb7e865e24ae506361e844ce81d6cf6",
  explorer: "https://robinhoodchain.blockscout.com/address/0x370c0b63beb7e865e24ae506361e844ce81d6cf6",
  contracts: ["MerlonVaultFactory", "MerlonVault", "XMSS"],
  signatureScheme: "XMSS-SHA2_10_256 (RFC 8391), 1024 one-time leaves",
  defaultDelaySeconds: 86400,
  delayBoundsSeconds: [3600, 2592000],
  audited: false,
  vaultCreationOnSite: false,
  demoVault: DEMO_VAULT,
};

const MAX_RANGE = 100_000;
const MAX_RANGES_PER_RUN = 4;

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
      ...extra,
    },
  });

async function loadDelta(env) {
  const raw = await env.KV.get("events:delta");
  return raw ? JSON.parse(raw) : { scannedTo: SEED.scannedTo, logs: [] };
}

async function scanNew(env) {
  const delta = await loadDelta(env);
  // Nodes disagree on the head by a few blocks; stay behind it so eth_getLogs on a slower node accepts the range.
  const head = parseInt(await rpc(env, "eth_blockNumber", []), 16) - 50;
  const addresses = [SEED.beacon, ...SEED.tokens.map((t) => t.address)];
  const range = Number(env.LOGS_RANGE) || MAX_RANGE;
  const rangesPerRun = Number(env.LOGS_RANGES_PER_RUN) || MAX_RANGES_PER_RUN;
  let from = delta.scannedTo + 1;
  const startedAt = delta.scannedTo;
  for (let i = 0; i < rangesPerRun && from <= head; i++) {
    const to = Math.min(from + range - 1, head);
    const filter = { address: addresses, fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16), topics: [Object.values(TOPICS)] };
    let res;
    // The official RPC rate-limits Worker IPs intermittently (HTTP 429); a retry a few seconds later usually passes.
    for (let attempt = 0; ; attempt++) {
      try {
        res = await rpc(env, "eth_getLogs", [filter]);
        break;
      } catch (e) {
        if (attempt >= 5) {
          if (delta.scannedTo > startedAt) await env.KV.put("events:delta", JSON.stringify(delta));
          throw e;
        }
        await new Promise((r) => setTimeout(r, Math.min(30_000, 3000 * 2 ** attempt)));
      }
    }
    for (const l of res) {
      delta.logs.push({
        address: l.address.toLowerCase(),
        topics: l.topics,
        data: l.data,
        blockNumber: parseInt(l.blockNumber, 16),
        tx: l.transactionHash,
        logIndex: parseInt(l.logIndex, 16),
      });
    }
    delta.scannedTo = to;
    from = to + 1;
  }
  await env.KV.put("events:delta", JSON.stringify(delta));
  return delta;
}

// Public RPCs rate-limit eth_getLogs from Worker IPs; a failed scan keeps the last scanned block and the
// index is still rebuilt, because every role holder is re-checked live with hasRole.
async function refresh(env, { scan = true } = {}) {
  let delta;
  let scanError = null;
  if (scan) {
    try {
      delta = await scanNew(env);
    } catch (e) {
      scanError = String(e.message || e).slice(0, 300);
    }
  }
  delta ??= await loadDelta(env);
  const { changes, ...index } = await buildIndex(env, SEED, [...SEED.logs, ...delta.logs]);
  index.scannedTo = delta.scannedTo;
  index.scanError = scanError;
  await env.KV.put("index", JSON.stringify(index));
  await env.KV.put("changes", JSON.stringify({ updatedAt: index.updatedAt, block: index.block, scannedTo: index.scannedTo, changes: await withBlockTimes(env, changes) }));
  return index;
}

// Block timestamps are cached across runs; at most BLOCK_TIMES_PER_RUN new lookups per refresh, the rest fill in later.
const BLOCK_TIMES_PER_RUN = 80;
async function withBlockTimes(env, changes) {
  const prev = JSON.parse((await env.KV.get("changes")) || "{}");
  const known = new Map((prev.changes || []).filter((c) => c.time).map((c) => [c.block, c.time]));
  let lookups = 0;
  for (const c of changes) {
    if (known.has(c.block)) {
      c.time = known.get(c.block);
      continue;
    }
    if (lookups >= BLOCK_TIMES_PER_RUN) {
      c.time = null;
      continue;
    }
    lookups++;
    try {
      const b = await rpc(env, "eth_getBlockByNumber", ["0x" + c.block.toString(16), false]);
      c.time = new Date(parseInt(b.timestamp, 16) * 1000).toISOString();
      known.set(c.block, c.time);
    } catch {
      c.time = null;
    }
  }
  return changes;
}

async function getChanges(env) {
  const raw = await env.KV.get("changes");
  if (raw) return JSON.parse(raw);
  await refresh(env, { scan: false });
  return JSON.parse((await env.KV.get("changes")) || '{"changes":[]}');
}

async function getIndex(env, ctx) {
  const raw = await env.KV.get("index");
  if (raw) return JSON.parse(raw);
  const index = await refresh(env, { scan: false });
  ctx.waitUntil(refresh(env).catch(() => {}));
  return index;
}

async function api(req, env, ctx, url) {
  const p = url.pathname.replace(/\/+$/, "");
  if (req.method === "OPTIONS") return json({}, 204, { "access-control-allow-methods": "GET", "access-control-allow-headers": "content-type" });
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);

  if (p === "/v1/health") {
    const block = parseInt(await rpc(env, "eth_blockNumber", []), 16);
    return json({ ok: true, chainId: 4663, block });
  }
  if (p === "/v1/index") {
    const index = await getIndex(env, ctx);
    const { tokens, ...rest } = index;
    return json({
      ...rest,
      tokens: tokens.map(({ roles, ...t }) => ({
        ...t,
        roleCount: roles.length,
        holders: roles.reduce((n, r) => n + r.holders.length, 0),
      })),
    });
  }
  const tm = p.match(/^\/v1\/index\/([A-Za-z0-9.\-]+)$/);
  if (tm) {
    const index = await getIndex(env, ctx);
    const sym = tm[1].toUpperCase();
    const token = index.tokens.find((t) => t.symbol.toUpperCase() === sym || t.address === tm[1].toLowerCase());
    if (!token) return json({ error: "unknown token" }, 404);
    return json({ updatedAt: index.updatedAt, block: index.block, beacon: index.beacon, token });
  }
  const am = p.match(/^\/v1\/address\/(0x[0-9a-fA-F]{40})$/);
  if (am) {
    if (!isAddr(am[1])) return json({ error: "invalid address" }, 400);
    return json(await checkAddress(env, SEED.tokens, am[1]));
  }
  if (p.startsWith("/v1/address/")) return json({ error: "expected a 0x address with 40 hex characters" }, 400);
  if (p === "/v1/changes") {
    const feed = await getChanges(env);
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 50));
    const target = (url.searchParams.get("target") || "").toLowerCase();
    let changes = feed.changes;
    if (target) changes = changes.filter((c) => (c.target || "").toLowerCase() === target || c.contract === target);
    return json({ ...feed, changes: changes.slice(0, limit) });
  }
  if (p === "/v1/vault") return json(VAULT);
  if (p === "/v1/bounty") return json({ deployed: false, status: "planned", contract: null });
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.hostname === "www.merlon.finance") {
      url.hostname = "merlon.finance";
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/v1/")) {
      try {
        return await api(req, env, ctx, url);
      } catch (e) {
        return json({ error: "upstream unavailable", detail: String(e.message || e).slice(0, 200) }, 502);
      }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(refresh(env).catch(() => {}));
  },
};
