import { rpc, multicall, SEL, pad32, word } from "./chain.js";

// Chainlink USD proxies on Robinhood Chain for the stock tokens that have one (8 decimals).
export const FEEDS = {
  NVDA: "0x321A36e441DfBadA01Aa6f9884F14a344E133D1F",
  TSLA: "0x39eDf5ef54150A30d2C4F1b982FbB8f93050BC37",
  MSTR: "0x396118bdFB181e6240E74D243F266B061c0edc3D",
  COIN: "0xA3a468A452940B7D6b69991207B508c609a98Ef2",
  AAPL: "0x6B22A786bAa607d76728168703a39Ea9C99f2cD0",
  PLTR: "0x820ABedFF239034956B7A9d2F0a331f9F075eB4c",
  AMD: "0x943A29E7ae51A4798823ca9eEd2ed533B2A22C72",
  MSFT: "0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E",
  AMZN: "0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C",
  META: "0x7C38C00C30BEe9378381E7B6135d7283356D71b1",
  GOOGL: "0x53e040D2C8c9278cBc4b702328aC652068a0E063",
  SPY: "0x319724394D3A0e3669269846abE664Cd621f9f6A",
  QQQ: "0x80901d846d5D7B030F26B480776EE3b29374C2ae",
};

export function formatUnits(raw, decimals) {
  const v = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export async function checkAddress(env, tokens, address) {
  const a = address.toLowerCase();
  const [code, nonceHex, balHex] = await Promise.all([
    rpc(env, "eth_getCode", [a, "latest"]),
    rpc(env, "eth_getTransactionCount", [a, "latest"]),
    rpc(env, "eth_getBalance", [a, "latest"]),
  ]);
  const txCount = parseInt(nonceHex, 16);
  const delegated = code.toLowerCase().startsWith("0xef0100");
  const kind = code === "0x" || delegated ? "key" : "contract";

  const feedSymbols = Object.keys(FEEDS).filter((s) => tokens.some((t) => t.symbol === s));
  const res = await multicall(env, [
    ...tokens.map((t) => ({ target: t.address, data: SEL.balanceOf + pad32(a) })),
    ...feedSymbols.map((s) => ({ target: FEEDS[s], data: SEL.latestRoundData })),
  ]);

  const prices = {};
  feedSymbols.forEach((s, i) => {
    const r = res[tokens.length + i];
    if (!r.success || r.data.length < 2 + 64 * 5) return;
    const answer = BigInt("0x" + word(r.data, 1));
    const updatedAt = parseInt(word(r.data, 3), 16);
    if (answer > 0n) prices[s] = { usd: Number(answer) / 1e8, updatedAt };
  });

  const holdings = [];
  tokens.forEach((t, i) => {
    const r = res[i];
    if (!r.success || r.data === "0x") return;
    const raw = BigInt(r.data);
    if (raw === 0n) return;
    const amount = formatUnits(raw, t.decimals);
    const price = prices[t.symbol];
    holdings.push({
      symbol: t.symbol,
      name: t.name,
      token: t.address,
      amount,
      usd: price ? Number(amount) * price.usd : null,
    });
  });
  holdings.sort((x, y) => (y.usd ?? -1) - (x.usd ?? -1));

  return {
    address: a,
    kind,
    delegated,
    txCount,
    publicKeyExposed: kind === "key" && txCount > 0,
    eth: formatUnits(BigInt(balHex), 18),
    holdings,
    pricedUsd: holdings.reduce((n, h) => n + (h.usd || 0), 0),
    unpricedHoldings: holdings.filter((h) => h.usd === null).length,
    checkedAt: new Date().toISOString(),
  };
}
