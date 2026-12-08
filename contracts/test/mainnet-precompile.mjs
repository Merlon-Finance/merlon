// Runs the XMSS harness on Robinhood Chain mainnet via eth_call with a code override (no deployment, no gas spent).
// Confirms the chain's SHA-256 precompile gives the same result as the local EVM on the reference vectors.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeFunctionData, decodeFunctionResult } from "viem";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const harness = JSON.parse(fs.readFileSync(path.join(HERE, "..", "build", "mocks", "XmssHarness.json"), "utf8"));
const { reference } = JSON.parse(fs.readFileSync(path.join(HERE, "vectors.json"), "utf8"));
const RPC = "https://rpc.mainnet.chain.robinhood.com";
const AT = "0x00000000000000000000000000000000000Ae7a1";

let failures = 0;
for (const s of reference.sigs) {
  for (const tamper of [false, true]) {
    const sig = tamper ? s.sig.slice(0, 100) + (s.sig[100] === "0" ? "1" : "0") + s.sig.slice(101) : s.sig;
    const data = encodeFunctionData({ abi: harness.abi, functionName: "verifyGas", args: [sig, s.message, reference.root, reference.pubSeed] });
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: AT, data, gas: "0x1c9c380" }, "latest", { [AT]: { code: harness.deployedBytecode } }] }),
    }).then((r) => r.json());
    if (res.error) { console.log(`FAIL leaf ${s.idx}: ${JSON.stringify(res.error)}`); failures++; continue; }
    const [ok, used] = decodeFunctionResult({ abi: harness.abi, functionName: "verifyGas", data: res.result });
    const pass = ok === !tamper;
    console.log(`${pass ? "ok  " : "FAIL"} mainnet leaf ${s.idx}${tamper ? " tampered" : ""}: valid=${ok} gas=${used}`);
    if (!pass) failures++;
  }
}
console.log(failures ? `${failures} FAILED` : "mainnet precompile matches");
process.exit(failures ? 1 : 0);
