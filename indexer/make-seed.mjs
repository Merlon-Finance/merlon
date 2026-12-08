// Packs the backfill output into worker/src/seed.json and runs the index build once locally as a check.
// node merlon/indexer/make-seed.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { beacon, tokens } = JSON.parse(readFileSync(path.join(HERE, "data", "tokens.json"), "utf8"));
const { scannedTo, logs } = JSON.parse(readFileSync(path.join(HERE, "data", "events.json"), "utf8"));

const seen = new Set();
const unique = logs.filter((l) => {
  const k = `${l.tx}|${l.logIndex}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});
const seed = { beacon, tokens, scannedTo, logs: unique };
writeFileSync(path.join(HERE, "..", "worker", "src", "seed.json"), JSON.stringify(seed));
console.log(`seed: ${tokens.length} tokens, ${unique.length} logs, scanned to ${scannedTo}`);

const { buildIndex } = await import("../worker/src/index-build.js");
const t0 = Date.now();
const ix = await buildIndex({}, seed, unique);
console.log(`index built in ${Date.now() - t0} ms`);
console.log(JSON.stringify(ix.summary, null, 2));
console.log("beacon", JSON.stringify(ix.beacon, null, 2).slice(0, 4000));
const withRoles = ix.tokens.filter((t) => t.roles.length);
console.log("tokens with token-level roles:", withRoles.length);
if (withRoles[0]) console.log(JSON.stringify(withRoles[0].roles, null, 2).slice(0, 2500));
const unknown = new Set([...ix.beacon.roles, ...ix.tokens.flatMap((t) => t.roles)].filter((r) => r.name.startsWith("role ")).map((r) => r.role));
console.log("unnamed roles:", [...unknown]);
writeFileSync(path.join(HERE, "data", "index-local.json"), JSON.stringify(ix, null, 2));
