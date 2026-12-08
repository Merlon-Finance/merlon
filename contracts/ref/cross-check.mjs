// Cross-checks xmss/xmss.mjs against the official xmss-reference C code (ref/vec.exe).
//  1. Reference signatures (ref-vectors.txt) must verify in JS, and fail when tampered.
//  2. JS signatures must pass the reference verifier, and fail when tampered.
// Writes ../test/vectors.json for the Solidity tests.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { keygen, sign, verify, SIG_BYTES } from "../xmss/xmss.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VEC = path.join(HERE, "vec.exe");
const hex = (b) => Buffer.from(b).toString("hex");
const flip = (b, i) => { const c = Buffer.from(b); c[i] ^= 1; return c; };
let failures = 0;
const check = (cond, label) => { console.log(`${cond ? "ok  " : "FAIL"} ${label}`); if (!cond) failures++; };

const raw = fs.readFileSync(path.join(HERE, "ref-vectors.txt"));
const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.subarray(2).toString("utf16le") : raw.toString("utf8");
const lines = text.trim().split(/\r?\n/);
const pk = Buffer.from(lines[0].split(" ")[1], "hex");
check(pk.readUInt32BE(0) === 1, "reference OID is XMSS-SHA2_10_256");
const root = pk.subarray(4, 36), pubSeed = pk.subarray(36, 68);
const refSigs = [];
for (const l of lines.slice(1)) {
  const [, m, s] = l.split(" ");
  const sig = Buffer.from(s, "hex");
  const idx = sig.readUInt32BE(0);
  if (idx === 0xffffffff) continue; // reference wipes its key before signing the last leaf
  refSigs.push({ idx, message: "0x" + m, sig: "0x" + s });
  check(sig.length === SIG_BYTES, `reference sig idx ${idx} is ${SIG_BYTES} bytes`);
  check(verify(sig, Buffer.from(m, "hex"), root, pubSeed), `JS verifies reference sig idx ${idx}`);
  check(!verify(flip(sig, 40), Buffer.from(m, "hex"), root, pubSeed), `JS rejects tampered reference sig idx ${idx}`);
  check(!verify(sig, flip(Buffer.from(m, "hex"), 0), root, pubSeed), `JS rejects reference sig idx ${idx} on another message`);
}

console.time("JS keygen (1024 leaves)");
const key = keygen({ skSeed: Buffer.alloc(32, 1), skPrf: Buffer.alloc(32, 2), pubSeed: Buffer.alloc(32, 3) });
console.timeEnd("JS keygen (1024 leaves)");
const jsPk = Buffer.concat([Buffer.from([0, 0, 0, 1]), key.root, key.pubSeed]);
const jsSigs = [];
for (const idx of [0, 1, 514, 1023]) {
  const m = Buffer.alloc(32, idx & 0xff);
  const sig = sign(key, idx, m);
  jsSigs.push({ idx, message: "0x" + hex(m), sig: "0x" + hex(sig) });
  const open = (s, msg) => execFileSync(VEC, ["open", hex(jsPk), hex(msg), hex(s)]).toString().trim();
  check(open(sig, m) === "ok", `reference verifies JS sig idx ${idx}`);
  check(open(flip(sig, 2000), m) === "fail", `reference rejects tampered JS sig idx ${idx}`);
}

fs.mkdirSync(path.join(HERE, "..", "test"), { recursive: true });
fs.writeFileSync(path.join(HERE, "..", "test", "vectors.json"), JSON.stringify({
  reference: { root: "0x" + hex(root), pubSeed: "0x" + hex(pubSeed), sigs: refSigs },
  js: { root: "0x" + hex(key.root), pubSeed: "0x" + hex(key.pubSeed), sigs: jsSigs },
}, null, 2));
console.log(failures ? `${failures} FAILED` : "all cross-checks passed");
process.exit(failures ? 1 : 0);
