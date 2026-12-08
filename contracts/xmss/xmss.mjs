// XMSS-SHA2_10_256 (RFC 8391, OID 0x00000001): n = 32, w = 16, len = 67, h = 10.
// Signatures use the RFC wire format: idx (4 bytes) || r || 67 WOTS+ chains || 10 auth nodes = 2500 bytes.
// Secret-key expansion (PRF_keygen with padding 4) is local to this signer; verification only needs root and SEED.
import { createHash, randomBytes } from "node:crypto";

export const N = 32, W = 16, LEN1 = 64, LEN2 = 3, LEN = 67, H = 10, LEAVES = 1 << H;
export const SIG_BYTES = 4 + N + LEN * N + H * N;
export const OID = 0x00000001;

const sha = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();

export function toByte(x, n) {
  const b = Buffer.alloc(n);
  let v = BigInt(x);
  for (let i = n - 1; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
}

const PAD = [0, 1, 2, 3, 4].map((i) => toByte(i, N));
const F = (key, m) => sha(PAD[0], key, m);
const Hh = (key, m) => sha(PAD[1], key, m);
const Hmsg = (key, m) => sha(PAD[2], key, m);
const PRF = (key, m) => sha(PAD[3], key, m);
const PRFkeygen = (key, m) => sha(PAD[4], key, m);

// ADRS for a single-tree XMSS: layer = 0, tree = 0. Words 4..7 depend on the type.
function adrs(type, w4, w5, w6, keyAndMask) {
  const b = Buffer.alloc(32);
  b.writeUInt32BE(type, 12);
  b.writeUInt32BE(w4 >>> 0, 16);
  b.writeUInt32BE(w5 >>> 0, 20);
  b.writeUInt32BE(w6 >>> 0, 24);
  b.writeUInt32BE(keyAndMask, 28);
  return b;
}

function xor(a, b) {
  const o = Buffer.alloc(N);
  for (let i = 0; i < N; i++) o[i] = a[i] ^ b[i];
  return o;
}

function chain(x, start, steps, seed, ots, chainIdx) {
  for (let j = start; j < start + steps; j++) {
    const key = PRF(seed, adrs(0, ots, chainIdx, j, 0));
    const bm = PRF(seed, adrs(0, ots, chainIdx, j, 1));
    x = F(key, xor(x, bm));
  }
  return x;
}

export function msgDigits(m) {
  const d = [];
  for (const b of m) d.push(b >> 4, b & 15);
  let csum = 0;
  for (const v of d) csum += W - 1 - v;
  csum <<= 4;
  const c = toByte(csum, 2);
  d.push(c[0] >> 4, c[0] & 15, c[1] >> 4);
  return d;
}

function randHash(left, right, seed, type, w4, w5, w6) {
  const key = PRF(seed, adrs(type, w4, w5, w6, 0));
  const bm0 = PRF(seed, adrs(type, w4, w5, w6, 1));
  const bm1 = PRF(seed, adrs(type, w4, w5, w6, 2));
  return Hh(key, Buffer.concat([xor(left, bm0), xor(right, bm1)]));
}

function ltree(pk, seed, idx) {
  pk = pk.slice();
  let l = pk.length, height = 0;
  while (l > 1) {
    const parents = l >> 1;
    for (let i = 0; i < parents; i++) pk[i] = randHash(pk[2 * i], pk[2 * i + 1], seed, 1, idx, height, i);
    if (l & 1) pk[parents] = pk[l - 1];
    l = (l + 1) >> 1;
    height++;
  }
  return pk[0];
}

function wotsSecret(key, idx, j) {
  return PRFkeygen(key.skSeed, Buffer.concat([key.pubSeed, adrs(0, idx, j, 0, 0)]));
}

function leaf(key, idx) {
  const pk = [];
  for (let j = 0; j < LEN; j++) pk.push(chain(wotsSecret(key, idx, j), 0, W - 1, key.pubSeed, idx, j));
  return ltree(pk, key.pubSeed, idx);
}

// Builds the full tree (2047 nodes). ~3.4M SHA-256 calls, a few seconds in Node.
export function keygen(seeds = {}) {
  const key = {
    skSeed: Buffer.from(seeds.skSeed ?? randomBytes(N)),
    skPrf: Buffer.from(seeds.skPrf ?? randomBytes(N)),
    pubSeed: Buffer.from(seeds.pubSeed ?? randomBytes(N)),
  };
  const levels = [[]];
  for (let i = 0; i < LEAVES; i++) levels[0].push(leaf(key, i));
  for (let k = 0; k < H; k++) {
    const next = [];
    for (let t = 0; t < levels[k].length / 2; t++) next.push(randHash(levels[k][2 * t], levels[k][2 * t + 1], key.pubSeed, 2, 0, k, t));
    levels.push(next);
  }
  key.levels = levels;
  key.root = levels[H][0];
  return key;
}

export function publicKey(key) {
  return { root: "0x" + key.root.toString("hex"), pubSeed: "0x" + key.pubSeed.toString("hex") };
}

// Caller must persist the next unused index before releasing the signature: an index must never sign twice.
export function sign(key, idx, message) {
  if (!Number.isInteger(idx) || idx < 0 || idx >= LEAVES) throw new Error("leaf index out of range");
  const M = Buffer.from(message);
  const r = PRF(key.skPrf, toByte(idx, N));
  const mp = Hmsg(Buffer.concat([r, key.root, toByte(idx, N)]), M);
  const digits = msgDigits(mp);
  const ots = [];
  for (let j = 0; j < LEN; j++) ots.push(chain(wotsSecret(key, idx, j), 0, digits[j], key.pubSeed, idx, j));
  const auth = [];
  for (let k = 0; k < H; k++) auth.push(key.levels[k][(idx >> k) ^ 1]);
  return Buffer.concat([toByte(idx, 4), r, ...ots, ...auth]);
}

export function rootFromSig(sig, message, root, pubSeed) {
  sig = Buffer.from(sig);
  if (sig.length !== SIG_BYTES) throw new Error(`signature must be ${SIG_BYTES} bytes`);
  const idx = sig.readUInt32BE(0);
  if (idx >= LEAVES) throw new Error("leaf index out of range");
  const r = sig.subarray(4, 4 + N);
  const mp = Hmsg(Buffer.concat([r, root, toByte(idx, N)]), Buffer.from(message));
  const digits = msgDigits(mp);
  const pk = [];
  for (let j = 0; j < LEN; j++) {
    const s = sig.subarray(4 + N + j * N, 4 + N + (j + 1) * N);
    pk.push(chain(Buffer.from(s), digits[j], W - 1 - digits[j], pubSeed, idx, j));
  }
  let node = ltree(pk, pubSeed, idx);
  const authOff = 4 + N + LEN * N;
  for (let k = 0; k < H; k++) {
    const a = sig.subarray(authOff + k * N, authOff + (k + 1) * N);
    node = ((idx >> k) & 1) === 0
      ? randHash(node, a, pubSeed, 2, 0, k, idx >> (k + 1))
      : randHash(a, node, pubSeed, 2, 0, k, idx >> (k + 1));
  }
  return node;
}

export function verify(sig, message, root, pubSeed) {
  root = Buffer.from(root); pubSeed = Buffer.from(pubSeed);
  return rootFromSig(sig, message, root, pubSeed).equals(root);
}
