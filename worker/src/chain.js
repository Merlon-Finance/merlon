// Minimal Robinhood Chain JSON-RPC client with RPC failover and a Multicall3 encoder (no dependencies).

export const CHAIN_ID = 4663;
export const EXPLORER = "https://robinhoodchain.blockscout.com";
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
export const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";

const DEFAULT_RPCS = [
  "https://rpc.mainnet.chain.robinhood.com",
  "https://robinhood-rpc.publicnode.com",
  "https://robinhood.drpc.org",
];

// RPC_URL carries log scans only when RPC_URL_LOGS = "1": QuickNode's free plan caps eth_getLogs at 5 blocks.
export function rpcList(env, method) {
  if (!env?.RPC_URL || (method === "eth_getLogs" && env.RPC_URL_LOGS !== "1")) return DEFAULT_RPCS;
  return [env.RPC_URL, ...DEFAULT_RPCS];
}

export async function rpc(env, method, params) {
  const errors = [];
  for (const url of rpcList(env, method)) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) {
      errors.push(`${new URL(url).hostname}: ${String(e.message || e).slice(0, 80)}`);
    }
  }
  throw new Error(`${method} failed on all RPCs (${errors.join("; ")})`);
}

export const strip0x = (h) => (h.startsWith("0x") ? h.slice(2) : h);
export const pad32 = (h) => strip0x(h).toLowerCase().padStart(64, "0");
export const word = (hex, i) => strip0x(hex).slice(i * 64, i * 64 + 64);
export const toAddr = (w) => "0x" + strip0x(w).slice(-40).toLowerCase();
export const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a);

// aggregate3((address target, bool allowFailure, bytes callData)[]) -> (bool success, bytes returnData)[]
export function encodeAggregate3(calls) {
  const n = calls.length;
  const tuples = calls.map(({ target, data }) => {
    const body = strip0x(data);
    const len = body.length / 2;
    const padded = body.padEnd(Math.ceil(len / 32) * 64, "0");
    return pad32(target) + pad32("1") + pad32((0x60).toString(16)) + pad32(len.toString(16)) + padded;
  });
  let offset = n * 32;
  const heads = [];
  for (const t of tuples) {
    heads.push(pad32(offset.toString(16)));
    offset += t.length / 2;
  }
  return "0x82ad56cb" + pad32("20") + pad32(n.toString(16)) + heads.join("") + tuples.join("");
}

export function decodeAggregate3(ret) {
  const h = strip0x(ret);
  const base = parseInt(h.slice(0, 64), 16) * 2;
  const n = parseInt(h.slice(base, base + 64), 16);
  const arr = base + 64;
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = arr + parseInt(h.slice(arr + i * 64, arr + i * 64 + 64), 16) * 2;
    const success = parseInt(h.slice(t, t + 64), 16) === 1;
    const b = t + parseInt(h.slice(t + 64, t + 128), 16) * 2;
    const len = parseInt(h.slice(b, b + 64), 16);
    out.push({ success, data: "0x" + h.slice(b + 64, b + 64 + len * 2) });
  }
  return out;
}

export async function multicall(env, calls, chunk = 120) {
  const out = [];
  for (let i = 0; i < calls.length; i += chunk) {
    const part = calls.slice(i, i + chunk);
    const ret = await rpc(env, "eth_call", [{ to: MULTICALL3, data: encodeAggregate3(part) }, "latest"]);
    out.push(...decodeAggregate3(ret));
  }
  return out;
}

export const SEL = {
  balanceOf: "0x70a08231",
  totalSupply: "0x18160ddd",
  paused: "0x5c975abb",
  hasRole: "0x91d14854",
  implementation: "0x5c60da1b",
  getThreshold: "0xe75235b8",
  getOwners: "0xa0e67e2b",
  getMinDelay: "0xf27a0c92",
  latestRoundData: "0xfeaf968c",
};

export function decodeAddressArray(hex) {
  const h = strip0x(hex);
  if (h.length < 128) return [];
  const base = parseInt(h.slice(0, 64), 16) * 2;
  const n = parseInt(h.slice(base, base + 64), 16);
  return Array.from({ length: n }, (_, i) => toAddr(h.slice(base + 64 + i * 64, base + 128 + i * 64)));
}
