// Catches up the worker's role-event scan from this machine, where the official RPC allows eth_getLogs.
// Reads events:delta from the production KV, scans scannedTo+1 .. head in 100k-block ranges, writes it back.
// node merlon/indexer/catchup.mjs [--dry-run]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const WORKER = path.join(HERE, "..", "worker");
const WRANGLER = path.join(ROOT, "worker", "node_modules", "wrangler", "bin", "wrangler.js");
const RPC = "https://rpc.mainnet.chain.robinhood.com";
const RANGE = 100_000;
const dryRun = process.argv.includes("--dry-run");

const seed = JSON.parse(fs.readFileSync(path.join(WORKER, "src", "seed.json"), "utf8"));
const { TOPICS } = await import(new URL("../worker/src/index-build.js", import.meta.url));

const wrangler = (args, input) =>
  execFileSync(process.execPath, [WRANGLER, ...args], { cwd: WORKER, input, stdio: ["pipe", "pipe", "pipe"] }).toString();

async function rpc(method, params) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    if (r.ok) {
      const j = await r.json();
      if (!j.error) return j.result;
      if (attempt === 5) throw new Error(j.error.message);
    }
    await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
  }
  throw new Error(`${method} failed`);
}

let delta;
try {
  delta = JSON.parse(wrangler(["kv", "key", "get", "events:delta", "--binding", "KV", "--remote"]));
} catch {
  delta = { scannedTo: seed.scannedTo, logs: [] };
}
const head = parseInt(await rpc("eth_blockNumber", []), 16);
const addresses = [seed.beacon, ...seed.tokens.map((t) => t.address)];
console.log(`KV scannedTo=${delta.scannedTo} (${delta.logs.length} delta logs), head=${head}, behind=${head - delta.scannedTo}`);

let added = 0;
for (let from = delta.scannedTo + 1; from <= head; ) {
  const to = Math.min(from + RANGE - 1, head);
  const res = await rpc("eth_getLogs", [{ address: addresses, fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16), topics: [Object.values(TOPICS)] }]);
  for (const l of res) {
    delta.logs.push({ address: l.address.toLowerCase(), topics: l.topics, data: l.data, blockNumber: parseInt(l.blockNumber, 16), tx: l.transactionHash, logIndex: parseInt(l.logIndex, 16) });
    added++;
  }
  delta.scannedTo = to;
  console.log(`  ${from}..${to}: ${res.length} logs`);
  from = to + 1;
}

if (dryRun) {
  console.log(`dry run: would write scannedTo=${delta.scannedTo}, +${added} logs`);
} else {
  const tmp = path.join(os.tmpdir(), `merlon-delta-${Date.now()}.json`);
  fs.writeFileSync(tmp, JSON.stringify(delta));
  wrangler(["kv", "key", "put", "events:delta", "--path", tmp, "--binding", "KV", "--remote"]);
  fs.unlinkSync(tmp);
  console.log(`wrote events:delta scannedTo=${delta.scannedTo}, +${added} logs`);
}
