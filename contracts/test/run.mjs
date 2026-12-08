// Contract tests: starts a local hardhat node (chain id 4663), deploys the XMSS harness, MerlonVaultFactory and mocks.
// node build.mjs && node ref/cross-check.mjs && node test/run.mjs
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import {
  createPublicClient, createWalletClient, createTestClient, http, defineChain,
  keccak256, encodeAbiParameters, toHex, stringToHex, getAddress, parseEther, decodeEventLog,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { keygen, sign, rootFromSig, publicKey, SIG_BYTES } from "../xmss/xmss.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const PORT = 8547;
const art = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, "build", p), "utf8"));
const vectors = JSON.parse(fs.readFileSync(path.join(HERE, "vectors.json"), "utf8"));

// Hardhat's well-known development keys. Test-only.
const KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
];
const [ownerAcc, strangerAcc, newOwnerAcc, recipientAcc] = KEYS.map((k) => privateKeyToAccount(k));

const chain = defineChain({ id: 4663, name: "local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [`http://127.0.0.1:${PORT}`] } } });
const pub = createPublicClient({ chain, transport: http() });
const testc = createTestClient({ chain, transport: http(), mode: "hardhat" });
const wallet = (account) => createWalletClient({ account, chain, transport: http() });

const HOUR = 3600n, DAY = 86400n;
const A = { None: 0, CancelWithdrawal: 1, ApproveWithdrawal: 2, ProposeOwner: 3, CancelGuardianProposal: 4, RotateGuardian: 5, SetOwnerNow: 6, SetDelay: 7 };
const ST = { None: 0, Pending: 1, Executed: 2, Cancelled: 3 };

let node, harness, factory, token, rejecter;
const abis = {};
let keyA, keyB;

async function waitForNode() {
  for (let i = 0; i < 80; i++) {
    try { await pub.getChainId(); return; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  throw new Error("hardhat node did not start");
}

async function deploy(a, args = [], account = ownerAcc) {
  const hash = await wallet(account).deployContract({ abi: a.abi, bytecode: a.bytecode, args });
  return (await pub.waitForTransactionReceipt({ hash })).contractAddress;
}

async function send(account, address, abi, functionName, args = [], value) {
  const hash = await wallet(account).writeContract({ address, abi, functionName, args, value, gas: 3_000_000n });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${functionName} reverted`);
  return r;
}
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

async function expectRevert(p, name) {
  try { await p; } catch (e) {
    const text = `${e.shortMessage || ""} ${e.message || ""} ${e.cause?.data?.errorName || ""} ${e.cause?.cause?.data?.errorName || ""}`;
    assert.ok(text.includes(name), `expected revert ${name}, got: ${text.slice(0, 400)}`);
    return;
  }
  assert.fail(`expected revert ${name}, but the call succeeded`);
}

async function warp(sec) { await testc.increaseTime({ seconds: Number(sec) }); await testc.mine({ blocks: 1 }); }

const V = () => abis.vault.abi;
const ethBal = (a) => pub.getBalance({ address: a });
const tokBal = (a) => read(token, abis.token.abi, "balanceOf", [a]);

async function newVault(key = keyA, delay = DAY, account = ownerAcc) {
  const { root, pubSeed } = publicKey(key);
  const r = await send(account, factory, abis.factory.abi, "createVault", [root, pubSeed, delay]);
  const ev = r.logs.map((l) => { try { return decodeEventLog({ abi: abis.factory.abi, ...l }); } catch { return null; } }).find((e) => e?.eventName === "VaultCreated");
  return getAddress(ev.args.vault);
}

// Signs exactly what the contract asks for: guardianDigest(action, a, b) as a 32-byte message.
async function gsig(vault, key, leaf, action, a, b = "0x" + "00".repeat(32)) {
  const digest = await read(vault, V(), "guardianDigest", [action, a, b]);
  return toHex(sign(key, leaf, Buffer.from(digest.slice(2), "hex")));
}
const b32 = (n) => toHex(BigInt(n), { size: 32 });
const addr32 = (a) => toHex(BigInt(a), { size: 32 });

async function requestEth(vault, to, amount) {
  const r = await send(ownerAcc, vault, V(), "requestWithdrawal", ["0x0000000000000000000000000000000000000000", to, amount]);
  const ev = r.logs.map((l) => { try { return decodeEventLog({ abi: V(), ...l }); } catch { return null; } }).find((e) => e?.eventName === "WithdrawalRequested");
  return ev.args.id;
}

before(async () => {
  node = spawn(process.execPath, [path.join(ROOT, "node_modules", "hardhat", "internal", "cli", "bootstrap.js"), "node", "--port", String(PORT), "--hostname", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
  await waitForNode();
  abis.vault = art("MerlonVault.json"); abis.factory = art("MerlonVaultFactory.json");
  abis.token = art("mocks/MockToken.json"); abis.harness = art("mocks/XmssHarness.json"); abis.rejecter = art("mocks/Rejecter.json");
  harness = await deploy(abis.harness);
  factory = await deploy(abis.factory);
  token = await deploy(abis.token);
  rejecter = await deploy(abis.rejecter);
  // Same seeds as ref/cross-check.mjs, so keyA's signatures are the ones the C reference accepted.
  keyA = keygen({ skSeed: Buffer.alloc(32, 1), skPrf: Buffer.alloc(32, 2), pubSeed: Buffer.alloc(32, 3) });
  keyB = keygen();
  assert.equal(publicKey(keyA).root, vectors.js.root);
});

after(() => { node?.kill(); });

describe("XMSS verifier (Solidity) against the RFC 8391 reference", () => {
  test("accepts every signature produced by the official xmss-reference C code", async () => {
    const { root, pubSeed, sigs } = vectors.reference;
    assert.ok(sigs.length >= 5);
    for (const s of sigs) {
      assert.equal(await read(harness, abis.harness.abi, "verify", [s.sig, s.message, root, pubSeed]), true, `leaf ${s.idx}`);
    }
  });

  test("accepts JS signatures the reference verifier accepted, including leaf 1023", async () => {
    const { root, pubSeed, sigs } = vectors.js;
    for (const s of sigs) assert.equal(await read(harness, abis.harness.abi, "verify", [s.sig, s.message, root, pubSeed]), true, `leaf ${s.idx}`);
  });

  test("rejects tampered idx, r, chain values, auth path, message and seed", async () => {
    const { root, pubSeed, sigs } = vectors.reference;
    const s = sigs[3];
    const flipAt = (hex, byte) => { const b = Buffer.from(hex.slice(2), "hex"); b[byte] ^= 0x01; return toHex(b); };
    for (const at of [3, 4, 36, 36 + 32 * 66 + 31, 2180, 2499]) {
      assert.equal(await read(harness, abis.harness.abi, "verify", [flipAt(s.sig, at), s.message, root, pubSeed]), false, `byte ${at}`);
    }
    assert.equal(await read(harness, abis.harness.abi, "verify", [s.sig, flipAt(s.message, 31), root, pubSeed]), false);
    assert.equal(await read(harness, abis.harness.abi, "verify", [s.sig, s.message, root, flipAt(pubSeed, 0)]), false);
    assert.equal(await read(harness, abis.harness.abi, "verify", [s.sig, s.message, flipAt(root, 0), pubSeed]), false);
  });

  test("rejects leaf index >= 1024 and wrong lengths", async () => {
    const { root, pubSeed, sigs } = vectors.reference;
    const b = Buffer.from(sigs[0].sig.slice(2), "hex");
    b.writeUInt32BE(1024, 0);
    assert.equal(await read(harness, abis.harness.abi, "verify", [toHex(b), sigs[0].message, root, pubSeed]), false);
    await expectRevert(read(harness, abis.harness.abi, "verify", [sigs[0].sig.slice(0, -2), sigs[0].message, root, pubSeed]), "BadSignatureLength");
    await expectRevert(read(harness, abis.harness.abi, "verify", [sigs[0].sig + "00", sigs[0].message, root, pubSeed]), "BadSignatureLength");
  });

  test("computes the same root as the JS implementation on 12 random garbage signatures", async () => {
    for (let t = 0; t < 12; t++) {
      const sig = randomBytes(SIG_BYTES);
      sig.writeUInt32BE(Math.floor(Math.random() * 1024), 0);
      const msg = randomBytes(32), root = randomBytes(32), seed = randomBytes(32);
      const [node] = await read(harness, abis.harness.abi, "computeRoot", [toHex(sig), toHex(msg), toHex(root), toHex(seed)]);
      assert.equal(node, toHex(rootFromSig(sig, msg, root, seed)));
    }
  });

  test("gas for one verification stays under 1.2M", async () => {
    const { root, pubSeed, sigs } = vectors.reference;
    let max = 0n;
    for (const s of sigs) {
      const [ok, used] = await read(harness, abis.harness.abi, "verifyGas", [s.sig, s.message, root, pubSeed]);
      assert.equal(ok, true);
      if (used > max) max = used;
    }
    console.log(`    max XMSS verify gas over ${sigs.length} reference sigs: ${max}`);
    assert.ok(max < 1_200_000n);
  });
});

describe("MerlonVault", () => {
  test("factory deploys a vault owned by the caller with the given guardian and delay", async () => {
    const v = await newVault();
    const { root, pubSeed } = publicKey(keyA);
    assert.equal(getAddress(await read(v, V(), "owner")), ownerAcc.address);
    assert.equal(await read(v, V(), "guardianRoot"), root);
    assert.equal(await read(v, V(), "guardianSeed"), pubSeed);
    assert.equal(await read(v, V(), "delay"), DAY);
    const list = await read(factory, abis.factory.abi, "vaultsOf", [ownerAcc.address]);
    assert.ok(list.map(getAddress).includes(v));
  });

  test("constructor rejects delays outside 1 hour .. 30 days and a zero guardian root", async () => {
    const { root, pubSeed } = publicKey(keyA);
    const fabi = [...abis.factory.abi, ...V().filter((e) => e.type === "error")];
    await expectRevert(send(ownerAcc, factory, fabi, "createVault", [root, pubSeed, HOUR - 1n]), "BadDelay");
    await expectRevert(send(ownerAcc, factory, fabi, "createVault", [root, pubSeed, 31n * DAY]), "BadDelay");
    await expectRevert(send(ownerAcc, factory, fabi, "createVault", ["0x" + "00".repeat(32), pubSeed, DAY]), "BadGuardian");
  });

  test("guardian digest is keccak(abi.encode(DOMAIN, chainId, vault, guardianRoot, action, a, b))", async () => {
    const v = await newVault();
    const a = b32(7), b = b32(9);
    const expected = keccak256(encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "bytes32" }, { type: "uint8" }, { type: "bytes32" }, { type: "bytes32" }],
      [keccak256(stringToHex("MerlonVault.v1")), 4663n, v, publicKey(keyA).root, A.CancelWithdrawal, a, b],
    ));
    assert.equal(await read(v, V(), "guardianDigest", [A.CancelWithdrawal, a, b]), expected);
  });

  test("owner alone: ETH and token withdrawals execute only after the delay", async () => {
    const v = await newVault();
    await wallet(ownerAcc).sendTransaction({ to: v, value: parseEther("2") });
    await send(ownerAcc, token, abis.token.abi, "mint", [v, 1000n]);
    await expectRevert(send(strangerAcc, v, V(), "requestWithdrawal", [token, recipientAcc.address, 1n]), "NotOwner");

    const idEth = await requestEth(v, recipientAcc.address, parseEther("1"));
    const r = await send(ownerAcc, v, V(), "requestWithdrawal", [token, recipientAcc.address, 400n]);
    const idTok = idEth + 1n;
    assert.ok(r);
    await expectRevert(send(strangerAcc, v, V(), "executeWithdrawal", [idEth]), "TooEarly");
    await warp(DAY - 60n);
    await expectRevert(send(strangerAcc, v, V(), "executeWithdrawal", [idTok]), "TooEarly");
    await warp(61n);
    const before = await ethBal(recipientAcc.address);
    await send(strangerAcc, v, V(), "executeWithdrawal", [idEth]);
    await send(strangerAcc, v, V(), "executeWithdrawal", [idTok]);
    assert.equal((await ethBal(recipientAcc.address)) - before, parseEther("1"));
    assert.equal(await tokBal(recipientAcc.address), 400n);
    assert.equal((await read(v, V(), "withdrawal", [idEth])).status, ST.Executed);
    await expectRevert(send(strangerAcc, v, V(), "executeWithdrawal", [idEth]), "NotPending");
  });

  test("guardian alone cancels a withdrawal; the leaf is spent and cannot sign again", async () => {
    const v = await newVault();
    await wallet(ownerAcc).sendTransaction({ to: v, value: parseEther("1") });
    const id = await requestEth(v, strangerAcc.address, parseEther("1"));
    const wh = await read(v, V(), "withdrawalHash", [id]);
    const sig = await gsig(v, keyA, 0, A.CancelWithdrawal, b32(id), wh);
    const r = await send(strangerAcc, v, V(), "guardianCancelWithdrawal", [id, sig]);
    console.log(`    guardianCancelWithdrawal gas: ${r.gasUsed}`);
    assert.equal((await read(v, V(), "withdrawal", [id])).status, ST.Cancelled);
    assert.equal(await read(v, V(), "nextLeaf"), 1);
    await warp(DAY + 1n);
    await expectRevert(send(strangerAcc, v, V(), "executeWithdrawal", [id]), "NotPending");

    const id2 = await requestEth(v, strangerAcc.address, 1n);
    const reuse = await gsig(v, keyA, 0, A.CancelWithdrawal, b32(id2), await read(v, V(), "withdrawalHash", [id2]));
    await expectRevert(send(strangerAcc, v, V(), "guardianCancelWithdrawal", [id2, reuse]), "LeafSpent");
    await expectRevert(send(strangerAcc, v, V(), "guardianCancelWithdrawal", [id2, sig]), "BadGuardianSignature");
  });

  test("both keys: owner requests, guardian approves, funds move without waiting", async () => {
    const v = await newVault();
    await send(ownerAcc, token, abis.token.abi, "mint", [v, 500n]);
    await send(ownerAcc, v, V(), "requestWithdrawal", [token, newOwnerAcc.address, 500n]);
    const id = 0n;
    const sig = await gsig(v, keyA, 5, A.ApproveWithdrawal, b32(id), await read(v, V(), "withdrawalHash", [id]));
    const r = await send(strangerAcc, v, V(), "guardianApproveWithdrawal", [id, sig]);
    console.log(`    guardianApproveWithdrawal gas: ${r.gasUsed}`);
    assert.equal(await tokBal(newOwnerAcc.address), 500n);
    assert.equal(await read(v, V(), "nextLeaf"), 6);
  });

  test("a guardian signature for one vault or one action does not work on another", async () => {
    const v1 = await newVault(), v2 = await newVault();
    await wallet(ownerAcc).sendTransaction({ to: v1, value: 10n });
    await wallet(ownerAcc).sendTransaction({ to: v2, value: 10n });
    const id1 = await requestEth(v1, strangerAcc.address, 10n);
    const id2 = await requestEth(v2, strangerAcc.address, 10n);
    const sig = await gsig(v1, keyA, 0, A.ApproveWithdrawal, b32(id1), await read(v1, V(), "withdrawalHash", [id1]));
    await expectRevert(send(strangerAcc, v2, V(), "guardianApproveWithdrawal", [id2, sig]), "BadGuardianSignature");
    await expectRevert(send(strangerAcc, v1, V(), "guardianCancelWithdrawal", [id1, sig]), "BadGuardianSignature");
    await send(strangerAcc, v1, V(), "guardianApproveWithdrawal", [id1, sig]);
  });

  test("guardian proposes a new owner: waits the delay, owner can cancel, old withdrawals go stale", async () => {
    const v = await newVault();
    await wallet(ownerAcc).sendTransaction({ to: v, value: 100n });
    const stale = await requestEth(v, strangerAcc.address, 100n);

    await send(strangerAcc, v, V(), "guardianProposeOwner", [newOwnerAcc.address, await gsig(v, keyA, 0, A.ProposeOwner, addr32(newOwnerAcc.address))]);
    await expectRevert(send(strangerAcc, v, V(), "finalizeOwner"), "TooEarly");
    await send(ownerAcc, v, V(), "cancelOwnerProposal");
    await warp(DAY + 1n);
    await expectRevert(send(strangerAcc, v, V(), "finalizeOwner"), "NothingProposed");

    await send(strangerAcc, v, V(), "guardianProposeOwner", [newOwnerAcc.address, await gsig(v, keyA, 1, A.ProposeOwner, addr32(newOwnerAcc.address))]);
    await warp(DAY + 1n);
    await send(strangerAcc, v, V(), "finalizeOwner");
    assert.equal(getAddress(await read(v, V(), "owner")), newOwnerAcc.address);
    assert.equal(await read(v, V(), "epoch"), 1);
    await expectRevert(send(strangerAcc, v, V(), "executeWithdrawal", [stale]), "StaleEpoch");
    await expectRevert(send(ownerAcc, v, V(), "requestWithdrawal", [token, ownerAcc.address, 1n]), "NotOwner");
  });

  test("both keys change the owner at once; owner alone cannot", async () => {
    const v = await newVault();
    await expectRevert(send(ownerAcc, v, V(), "setOwnerNow", [newOwnerAcc.address, await gsig(v, keyA, 0, A.ProposeOwner, addr32(newOwnerAcc.address))]), "BadGuardianSignature");
    const sig = await gsig(v, keyA, 1, A.SetOwnerNow, addr32(newOwnerAcc.address));
    await expectRevert(send(strangerAcc, v, V(), "setOwnerNow", [newOwnerAcc.address, sig]), "NotOwner");
    await send(ownerAcc, v, V(), "setOwnerNow", [newOwnerAcc.address, sig]);
    assert.equal(getAddress(await read(v, V(), "owner")), newOwnerAcc.address);
  });

  test("owner proposes a new guardian: guardian can cancel; otherwise it replaces the key after the delay", async () => {
    const v = await newVault();
    const b = publicKey(keyB);
    await send(ownerAcc, v, V(), "proposeGuardian", [b.root, b.pubSeed]);
    await send(strangerAcc, v, V(), "guardianCancelGuardianProposal", [await gsig(v, keyA, 0, A.CancelGuardianProposal, b.root, b.pubSeed)]);
    assert.equal(await read(v, V(), "pendingGuardianRoot"), "0x" + "00".repeat(32));

    await send(ownerAcc, v, V(), "proposeGuardian", [b.root, b.pubSeed]);
    await expectRevert(send(strangerAcc, v, V(), "finalizeGuardian"), "TooEarly");
    await warp(DAY + 1n);
    await send(strangerAcc, v, V(), "finalizeGuardian");
    assert.equal(await read(v, V(), "guardianRoot"), b.root);
    assert.equal(await read(v, V(), "nextLeaf"), 0);

    await wallet(ownerAcc).sendTransaction({ to: v, value: 5n });
    const id = await requestEth(v, strangerAcc.address, 5n);
    const wh = await read(v, V(), "withdrawalHash", [id]);
    await expectRevert(send(strangerAcc, v, V(), "guardianCancelWithdrawal", [id, await gsig(v, keyA, 3, A.CancelWithdrawal, b32(id), wh)]), "BadGuardianSignature");
    await send(strangerAcc, v, V(), "guardianCancelWithdrawal", [id, await gsig(v, keyB, 0, A.CancelWithdrawal, b32(id), wh)]);
  });

  test("leaf 1023 is reserved for rotation, and rotation resets leaves for the new key", async () => {
    const v = await newVault();
    await expectRevert(send(strangerAcc, v, V(), "guardianProposeOwner", [newOwnerAcc.address, await gsig(v, keyA, 1023, A.ProposeOwner, addr32(newOwnerAcc.address))]), "LeafReserved");
    await send(strangerAcc, v, V(), "guardianProposeOwner", [newOwnerAcc.address, await gsig(v, keyA, 1022, A.ProposeOwner, addr32(newOwnerAcc.address))]);
    assert.equal(await read(v, V(), "nextLeaf"), 1023);
    const b = publicKey(keyB);
    await send(strangerAcc, v, V(), "guardianRotate", [b.root, b.pubSeed, await gsig(v, keyA, 1023, A.RotateGuardian, b.root, b.pubSeed)]);
    assert.equal(await read(v, V(), "guardianRoot"), b.root);
    assert.equal(await read(v, V(), "nextLeaf"), 0);
  });

  test("delay: owner may only raise it alone; lowering needs the guardian; bounds hold", async () => {
    const v = await newVault();
    await expectRevert(send(ownerAcc, v, V(), "increaseDelay", [HOUR]), "BadDelay");
    await send(ownerAcc, v, V(), "increaseDelay", [2n * DAY]);
    assert.equal(await read(v, V(), "delay"), 2n * DAY);
    await expectRevert(send(ownerAcc, v, V(), "increaseDelay", [31n * DAY]), "BadDelay");
    await expectRevert(send(ownerAcc, v, V(), "setDelay", [HOUR - 1n, await gsig(v, keyA, 0, A.SetDelay, b32(HOUR - 1n))]), "BadDelay");
    await send(ownerAcc, v, V(), "setDelay", [HOUR, await gsig(v, keyA, 1, A.SetDelay, b32(HOUR))]);
    assert.equal(await read(v, V(), "delay"), HOUR);
  });

  test("a failed ETH transfer reverts and leaves the withdrawal pending", async () => {
    const v = await newVault(keyA, HOUR);
    await wallet(ownerAcc).sendTransaction({ to: v, value: 10n });
    const id = await requestEth(v, rejecter, 10n);
    await warp(HOUR + 1n);
    await expectRevert(send(strangerAcc, v, V(), "executeWithdrawal", [id]), "TransferFailed");
    assert.equal((await read(v, V(), "withdrawal", [id])).status, ST.Pending);
    await send(ownerAcc, v, V(), "cancelWithdrawal", [id]);
    await expectRevert(send(ownerAcc, v, V(), "cancelWithdrawal", [id]), "NotPending");
  });
});
