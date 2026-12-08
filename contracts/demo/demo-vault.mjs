// Public demo of the vault on Robinhood Chain: one vault, three withdrawals, every path onchain.
//   0: owner requests, guardian (XMSS) cancels          -> second key stops a withdrawal
//   1: owner requests, guardian approves                 -> both keys: executes at once
//   2: owner requests, early execute reverts TooEarly,   -> owner key alone waits the delay
//      executed after the delay by anyone
// The owner key is typed at a hidden terminal prompt and kept in memory only. The guardian key is generated
// in memory for this demo and discarded; the vault ends empty, all ETH back to the owner.
//
//   node contracts/demo/demo-vault.mjs --local     local hardhat node, time warped
//   node contracts/demo/demo-vault.mjs             Robinhood Chain mainnet (waits the 1 h delay)
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createPublicClient, createWalletClient, createTestClient, http, defineChain, parseEther, formatEther,
  decodeEventLog, getAddress, toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { keygen, publicKey, sign } from "../xmss/xmss.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const LOCAL = process.argv.includes("--local");
const FACTORY = "0x370c0b63beb7e865e24ae506361e844ce81d6cf6";
const RPC = LOCAL ? "http://127.0.0.1:8549" : "https://rpc.mainnet.chain.robinhood.com";
const DELAY = 3600n;
const STEP = parseEther("0.0001");
const ZERO = "0x0000000000000000000000000000000000000000";
const OUT = path.join(HERE, LOCAL ? "demo-vault.local.json" : "demo-vault.json");
const A = { CancelWithdrawal: 1, ApproveWithdrawal: 2 };

const art = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "build", f), "utf8"));
const vaultArt = art("MerlonVault.json");
const factoryArt = art("MerlonVaultFactory.json");
const V = vaultArt.abi;
const F = [...factoryArt.abi, ...V.filter((x) => x.type === "error")];

const chain = defineChain({ id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 5, retryDelay: 2000 }) });

const log = { network: LOCAL ? "local" : "robinhood-mainnet", chainId: 4663, factory: FACTORY, delaySeconds: Number(DELAY), steps: [] };
const save = () => fs.writeFileSync(OUT, JSON.stringify(log, null, 2) + "\n");
const say = (s) => console.log(new Date().toISOString().slice(11, 19), s);

function promptKey() {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error("Run in a terminal to enter the owner key."));
    process.stdout.write("Owner private key (hidden): ");
    let k = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", function onKey(c) {
      if (c === "\u0003") { process.stdin.setRawMode(false); process.stdin.pause(); return reject(new Error("Cancelled.")); }
      if (c !== "\r" && c !== "\n") { k += c; return; }
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.off("data", onKey);
      process.stdout.write("\n");
      k = k.trim();
      resolve(k.startsWith("0x") ? k : "0x" + k);
    });
  });
}

let hardhat;
async function startLocal() {
  hardhat = spawn(process.execPath, [path.join(ROOT, "node_modules", "hardhat", "internal", "cli", "bootstrap.js"), "node", "--port", "8549", "--hostname", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try { await pub.getBlockNumber(); return; } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  throw new Error("hardhat node did not start");
}

const events = (abi, receipt) => receipt.logs.map((l) => { try { return decodeEventLog({ abi, ...l }); } catch { return null; } }).filter(Boolean);

async function main() {
  let factory = FACTORY;
  let account;
  if (LOCAL) {
    await startLocal();
    account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
  } else {
    account = privateKeyToAccount(await promptKey());
  }
  const wallet = createWalletClient({ account, chain, transport: http(RPC, { retryCount: 5, retryDelay: 2000 }) });
  const owner = account.address;

  const send = async (label, to, abi, functionName, args = [], value = 0n) => {
    const hash = abi ? await wallet.writeContract({ address: to, abi, functionName, args, value }) : await wallet.sendTransaction({ to, value });
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    const blk = await pub.getBlock({ blockNumber: r.blockNumber });
    const step = { label, tx: hash, block: Number(r.blockNumber), time: new Date(Number(blk.timestamp) * 1000).toISOString(), gasUsed: Number(r.gasUsed) };
    log.steps.push(step);
    save();
    say(`${label}  ${hash}  gas ${r.gasUsed}`);
    return r;
  };

  if (LOCAL) {
    const hash = await wallet.deployContract({ abi: factoryArt.abi, bytecode: factoryArt.bytecode });
    factory = (await pub.waitForTransactionReceipt({ hash })).contractAddress;
    log.factory = factory;
  }
  const startBal = await pub.getBalance({ address: owner });
  log.owner = owner;
  log.ownerBalanceBefore = formatEther(startBal);
  say(`owner ${owner}, balance ${formatEther(startBal)} ETH`);
  if (startBal < parseEther("0.001")) throw new Error("owner needs at least 0.001 ETH");

  say("generating the guardian XMSS key in memory (about 10 s)");
  const gk = keygen();
  const { root, pubSeed } = publicKey(gk);
  log.guardian = { scheme: "XMSS-SHA2_10_256", root, pubSeed, note: "generated in memory for this demo and discarded after it" };
  let leaf = 0;
  const gsig = async (vault, action, id) => {
    const a = toHex(id, { size: 32 });
    const b = await pub.readContract({ address: vault, abi: V, functionName: "withdrawalHash", args: [id] });
    const digest = await pub.readContract({ address: vault, abi: V, functionName: "guardianDigest", args: [action, a, b] });
    const used = leaf++;
    return { sig: toHex(sign(gk, used, Buffer.from(digest.slice(2), "hex"))), leaf: used };
  };

  const created = await send("createVault (1 h delay)", factory, F, "createVault", [root, pubSeed, DELAY]);
  const vault = getAddress(events(F, created).find((e) => e.eventName === "VaultCreated").args.vault);
  log.vault = vault;
  save();
  say(`vault ${vault}`);

  await send("deposit 0.0002 ETH", vault, null, null, [], STEP * 2n);

  const request = async (label) => {
    const r = await send(label, vault, V, "requestWithdrawal", [ZERO, owner, STEP]);
    const ev = events(V, r).find((e) => e.eventName === "WithdrawalRequested");
    log.steps.at(-1).withdrawal = { id: Number(ev.args.id), eta: new Date(Number(ev.args.eta) * 1000).toISOString() };
    save();
    return ev.args;
  };

  // 0: second key stops a withdrawal
  const w0 = await request("withdrawal 0 requested by owner");
  const g0 = await gsig(vault, A.CancelWithdrawal, w0.id);
  await send("withdrawal 0 cancelled by the second key", vault, V, "guardianCancelWithdrawal", [w0.id, g0.sig]);
  log.steps.at(-1).guardianLeaf = g0.leaf;

  // 1: both keys, no wait
  const w1 = await request("withdrawal 1 requested by owner");
  const g1 = await gsig(vault, A.ApproveWithdrawal, w1.id);
  await send("withdrawal 1 approved by the second key, executed at once", vault, V, "guardianApproveWithdrawal", [w1.id, g1.sig]);
  log.steps.at(-1).guardianLeaf = g1.leaf;
  save();

  // 2: owner key alone has to wait
  const w2 = await request("withdrawal 2 requested by owner, no second key");
  let early;
  try {
    await pub.simulateContract({ account: owner, address: vault, abi: V, functionName: "executeWithdrawal", args: [w2.id] });
  } catch (e) {
    early = e.cause?.data?.errorName || e.cause?.cause?.data?.errorName || "";
  }
  if (early !== "TooEarly") throw new Error(`expected executeWithdrawal(2) to revert TooEarly before the delay, got: ${early || "success"}`);
  log.earlyExecute = { withdrawal: Number(w2.id), result: "reverted", error: "TooEarly", checkedAt: new Date().toISOString() };
  save();
  say("early executeWithdrawal(2) reverts: TooEarly");

  const eta = Number(w2.eta);
  if (LOCAL) {
    const testc = createTestClient({ chain, transport: http(RPC), mode: "hardhat" });
    await testc.increaseTime({ seconds: Number(DELAY) + 5 });
    await testc.mine({ blocks: 1 });
  } else {
    for (;;) {
      const now = Number((await pub.getBlock()).timestamp);
      if (now > eta + 5) break;
      say(`waiting for the delay: ${Math.ceil((eta + 5 - now) / 60)} min left`);
      await new Promise((r) => setTimeout(r, Math.min(300, eta + 6 - now) * 1000));
    }
  }
  await send("withdrawal 2 executed after the 1 h delay", vault, V, "executeWithdrawal", [w2.id]);

  const statuses = [];
  for (let i = 0n; i < 3n; i++) statuses.push(Number((await pub.readContract({ address: vault, abi: V, functionName: "withdrawal", args: [i] })).status));
  log.final = {
    vaultBalance: formatEther(await pub.getBalance({ address: vault })),
    withdrawalStatus: statuses.map((s) => ["None", "Pending", "Executed", "Cancelled"][s]),
    nextGuardianLeaf: Number(await pub.readContract({ address: vault, abi: V, functionName: "nextLeaf" })),
    ownerBalanceAfter: formatEther(await pub.getBalance({ address: owner })),
    finishedAt: new Date().toISOString(),
  };
  save();
  say(`done: ${JSON.stringify(log.final)}`);
}

main()
  .catch((e) => {
    log.error = String(e.message || e).slice(0, 400);
    save();
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => hardhat?.kill());
