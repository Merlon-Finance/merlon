import { rpc, multicall, SEL, pad32, toAddr, word, decodeAddressArray } from "./chain.js";
import ROLE_NAMES from "./roles.json" with { type: "json" };

export const TOPICS = {
  RoleGranted: "0x2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d",
  RoleRevoked: "0xf6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b",
  RoleAdminChanged: "0xbd79b86ffe0ab8e8776151514217cd7cacd52c909f66475c3af44e129f0b00ff",
  OwnershipTransferred: "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
  Upgraded: "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
  BeaconUpgraded: "0x1cf3b03a6cf19fa2baba4df148e9dcabedea7f8a5c07840e207e5c089be95d3e",
  AdminChanged: "0x7e644d79422f17c01e4894b5f4f588d331ebfa28653d42ae832dc59e38c9798f",
};

export const roleName = (id) => ROLE_NAMES[id] || `role ${id.slice(0, 10)}…`;

// Replays role events into the current holder set per contract and role.
function replayRoles(logs) {
  const roles = new Map();
  const grants = new Map();
  for (const l of logs) {
    const t0 = l.topics[0];
    if (t0 !== TOPICS.RoleGranted && t0 !== TOPICS.RoleRevoked) continue;
    const key = `${l.address}|${l.topics[1]}`;
    const acct = toAddr(l.topics[2]);
    if (!roles.has(key)) roles.set(key, new Set());
    if (t0 === TOPICS.RoleGranted) {
      roles.get(key).add(acct);
      grants.set(`${key}|${acct}`, { block: l.blockNumber, tx: l.tx });
    } else roles.get(key).delete(acct);
  }
  return { roles, grants };
}

async function classify(env, addrs) {
  const out = {};
  const contracts = [];
  for (const a of addrs) {
    const code = await rpc(env, "eth_getCode", [a, "latest"]);
    if (code === "0x" || code.toLowerCase().startsWith("0xef0100")) {
      const nonce = parseInt(await rpc(env, "eth_getTransactionCount", [a, "latest"]), 16);
      out[a] = {
        kind: "key",
        delegated: code !== "0x",
        txCount: nonce,
        exposed: nonce > 0,
      };
    } else contracts.push(a);
  }
  if (contracts.length) {
    const res = await multicall(
      env,
      contracts.flatMap((a) => [
        { target: a, data: SEL.getThreshold },
        { target: a, data: SEL.getOwners },
        { target: a, data: SEL.getMinDelay },
      ]),
    );
    for (let i = 0; i < contracts.length; i++) {
      const [th, ow, md] = res.slice(i * 3, i * 3 + 3);
      const owners = ow.success ? decodeAddressArray(ow.data) : [];
      if (th.success && th.data.length === 66 && owners.length) {
        out[contracts[i]] = { kind: "multisig", threshold: parseInt(th.data, 16), owners };
      } else if (md.success && md.data.length === 66) {
        out[contracts[i]] = { kind: "timelock", delaySeconds: parseInt(md.data, 16) };
      } else out[contracts[i]] = { kind: "contract" };
    }
    const ownerKeys = [...new Set(Object.values(out).flatMap((c) => c.owners || []))].filter((a) => !out[a]);
    const sub = ownerKeys.length ? await classify(env, ownerKeys) : {};
    for (const c of Object.values(out)) {
      if (c.kind !== "multisig") continue;
      c.ownersDetail = c.owners.map((a) => ({ address: a, ...(sub[a] || out[a]) }));
      c.exposedOwners = c.ownersDetail.filter((o) => o.kind === "key" && o.exposed).length;
    }
  }
  return out;
}

// verdict: the weakest point of a single role holder
export function verdict(c) {
  if (!c) return "unknown";
  if (c.kind === "key") return c.exposed ? "single-key-exposed" : "single-key";
  if (c.kind === "multisig") return c.threshold <= 1 ? "multisig-1" : "multisig";
  if (c.kind === "timelock") return "timelock";
  return "contract";
}

const EVENT_NAMES = Object.fromEntries(Object.entries(TOPICS).map(([k, v]) => [v, k]));
const CHANGES_KEPT = 100;

// Newest-first feed of role, ownership and code changes on the beacon and the stock tokens.
function buildChanges(logs, { beacon, tokens }, liveSet, kinds) {
  const symbols = new Map(tokens.map((t) => [t.address, t.symbol]));
  const holder = (a) => (kinds[a] ? { ...kinds[a], verdict: verdict(kinds[a]) } : null);
  const all = logs
    .filter((l) => EVENT_NAMES[l.topics[0]])
    .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
    .map((l) => {
      const type = EVENT_NAMES[l.topics[0]];
      const base = {
        type,
        contract: l.address,
        target: l.address === beacon ? "beacon" : symbols.get(l.address) || null,
        block: l.blockNumber,
        tx: l.tx,
        logIndex: l.logIndex,
      };
      if (type === "RoleGranted" || type === "RoleRevoked") {
        const account = toAddr(l.topics[2]);
        return {
          ...base,
          role: l.topics[1],
          roleName: roleName(l.topics[1]),
          account,
          sender: toAddr(l.topics[3]),
          holdsNow: liveSet.has(`${l.address}|${l.topics[1]}|${account}`),
          holder: holder(account),
        };
      }
      if (type === "RoleAdminChanged") {
        return { ...base, role: l.topics[1], roleName: roleName(l.topics[1]), previousAdminRole: roleName(l.topics[2]), newAdminRole: roleName(l.topics[3]) };
      }
      if (type === "OwnershipTransferred") return { ...base, from: toAddr(l.topics[1]), to: toAddr(l.topics[2]) };
      if (type === "Upgraded") return { ...base, implementation: toAddr(l.topics[1]) };
      if (type === "BeaconUpgraded") {
        const newBeacon = toAddr(l.topics[1]);
        // A token proxy emits this once at deployment when it is pointed at the shared beacon.
        return { ...base, newBeacon, linksSharedBeacon: newBeacon === beacon };
      }
      return { ...base, from: toAddr(word(l.data, 0)), to: toAddr(word(l.data, 1)) };
    });
  // Key and code changes are kept in full; token deployments are capped so they do not push them out.
  let listings = 0;
  return all.filter((c) => !c.linksSharedBeacon || listings++ < CHANGES_KEPT);
}

export async function buildIndex(env, { beacon, tokens }, logs) {
  const head = parseInt(await rpc(env, "eth_blockNumber", []), 16);
  const { roles, grants } = replayRoles(logs);

  const pairs = [];
  for (const [key, set] of roles) {
    const [contract, role] = key.split("|");
    for (const acct of set) pairs.push({ contract, role, acct });
  }
  const checks = pairs.length
    ? await multicall(env, pairs.map((p) => ({ target: p.contract, data: SEL.hasRole + pad32(p.role) + pad32(p.acct) })))
    : [];
  const live = pairs.filter((_, i) => checks[i].success && parseInt(checks[i].data, 16) === 1);

  const accounts = [...new Set(live.map((p) => p.acct))];
  const kinds = await classify(env, accounts);

  const holdersOf = (contract) => {
    const byRole = {};
    for (const p of live.filter((x) => x.contract === contract)) {
      (byRole[p.role] ??= []).push({
        address: p.acct,
        since: grants.get(`${p.contract}|${p.role}|${p.acct}`) || null,
        ...kinds[p.acct],
        verdict: verdict(kinds[p.acct]),
      });
    }
    return Object.entries(byRole).map(([role, holders]) => ({ role, name: roleName(role), holders }));
  };

  const implWord = await rpc(env, "eth_call", [{ to: beacon, data: SEL.implementation }, "latest"]);
  const upgrades = logs
    .filter((l) => l.address === beacon && l.topics[0] === TOPICS.Upgraded)
    .map((l) => ({ block: l.blockNumber, tx: l.tx, implementation: toAddr(l.topics[1]) }));

  const meta = await multicall(
    env,
    tokens.flatMap((t) => [
      { target: t.address, data: SEL.totalSupply },
      { target: t.address, data: SEL.paused },
    ]),
  );
  const tokenRows = tokens.map((t, i) => {
    const sup = meta[i * 2];
    const pau = meta[i * 2 + 1];
    const tokenRoles = holdersOf(t.address);
    return {
      ...t,
      totalSupply: sup.success ? BigInt(sup.data).toString() : null,
      paused: pau.success ? parseInt(pau.data, 16) === 1 : null,
      roles: tokenRoles,
      singleKeyRoles: tokenRoles.filter((r) => r.holders.some((h) => h.kind === "key")).length,
    };
  });

  const beaconRoles = holdersOf(beacon);
  return {
    updatedAt: new Date().toISOString(),
    block: head,
    beacon: {
      address: beacon,
      implementation: toAddr(word(implWord, 0)),
      upgrades,
      roles: beaconRoles,
    },
    tokens: tokenRows,
    changes: buildChanges(logs, { beacon, tokens }, new Set(live.map((p) => `${p.contract}|${p.role}|${p.acct}`)), kinds),
    summary: {
      tokens: tokenRows.length,
      sharedBeacon: true,
      beaconRoleHolders: beaconRoles.reduce((n, r) => n + r.holders.length, 0),
      beaconSingleKeyHolders: beaconRoles.flatMap((r) => r.holders).filter((h) => h.kind === "key").length,
      beaconExposedKeyHolders: beaconRoles.flatMap((r) => r.holders).filter((h) => h.verdict === "single-key-exposed").length,
      tokensWithSingleKeyRole: tokenRows.filter((t) => t.singleKeyRoles > 0).length,
      upgrades: upgrades.length,
    },
  };
}