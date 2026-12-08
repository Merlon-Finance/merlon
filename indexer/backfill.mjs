// One-time scan of Robinhood Chain history for admin events on the stock-token beacon and every stock token.
// node merlon/indexer/backfill.mjs [--from <block>] [--to <block>]
// Writes merlon/indexer/data/events.json (raw logs) and prints progress.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, "data");
mkdirSync(DATA, { recursive: true });

const RPC = "https://rpc.mainnet.chain.robinhood.com";
const STEP = 100_000;
const CONCURRENCY = 2;
const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";

export const TOPICS = {
  RoleGranted: "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d",
  RoleRevoked: "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b",
  RoleAdminChanged: "0xbd79b86ffe0ab8e8776151514217cd7cacd52c909f66475c3af44e129f0b00ff",
  OwnershipTransferred: "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
  Upgraded: "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
  BeaconUpgraded: "0x1cf3b03a6cf19fa2baba4df148e9dcabedea7f8a5c07840e207e5c089be95d3e",
  AdminChanged: "0x7e644d79422f17c01e4894b5f4f588d331ebfa28653d42ae832dc59e38c9798f",
};

async function rpc(method, params, tries = 9) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(30_000),
      });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((res) => setTimeout(res, Math.min(1000 * 2 ** i, 30_000)));
    }
  }
}

const args = Object.fromEntries(
  process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a), []),
);

const reg = (await fetch("https://api.robinhood.com/rhj/assets").then((r) => r.json())).assets;
const tokens = reg
  .map((a) => ({
    symbol: a.tokenSymbol,
    name: a.tokenName.replace(/\s*•\s*Robinhood Token$/, ""),
    address: a.deployments.find((d) => d.chainId === 4663)?.contractAddress?.toLowerCase(),
    decimals: a.tokenDecimals,
    isin: a.isin || null,
  }))
  .filter((t) => t.address);

const beacon = "0x" + (await rpc("eth_getStorageAt", [tokens[0].address, BEACON_SLOT, "latest"])).slice(26);
const head = parseInt(await rpc("eth_blockNumber", []), 16);
const from = Number(args.from ?? 0);
const to = Number(args.to ?? head);
const addresses = [beacon, ...tokens.map((t) => t.address)];
console.log(`tokens ${tokens.length}, beacon ${beacon}, blocks ${from}..${to}`);

const ranges = [];
for (let b = from; b <= to; b += STEP) ranges.push([b, Math.min(b + STEP - 1, to)]);

const logs = [];
let done = 0;
let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < ranges.length) {
      const [a, b] = ranges[next++];
      const res = await rpc("eth_getLogs", [
        { address: addresses, fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16), topics: [Object.values(TOPICS)] },
      ]);
      logs.push(...res);
      done++;
      if (done % 50 === 0 || done === ranges.length) console.log(`${done}/${ranges.length} ranges, ${logs.length} logs`);
    }
  }),
);

logs.sort((x, y) => parseInt(x.blockNumber, 16) - parseInt(y.blockNumber, 16) || parseInt(x.logIndex, 16) - parseInt(y.logIndex, 16));

const outFile = path.join(DATA, "events.json");
const prev = existsSync(outFile) && from > 0 ? JSON.parse(readFileSync(outFile, "utf8")) : { logs: [] };
const merged = [...prev.logs, ...logs.map((l) => ({ address: l.address.toLowerCase(), topics: l.topics, data: l.data, blockNumber: parseInt(l.blockNumber, 16), tx: l.transactionHash, logIndex: parseInt(l.logIndex, 16) }))];
writeFileSync(path.join(DATA, "tokens.json"), JSON.stringify({ beacon, tokens }, null, 2));
writeFileSync(outFile, JSON.stringify({ scannedTo: to, logs: merged }, null, 2));
console.log(`wrote ${merged.length} logs, scanned to ${to}`);
