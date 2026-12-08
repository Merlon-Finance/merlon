// Static site generator for merlon.finance. Writes merlon/site/.
// node merlon/site-src/build.mjs
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "..", "site");
const ORIGIN = "https://merlon.finance";
const CA = /^0x[0-9a-fA-F]{40}$/.test(process.env.MERLON_CA || "") ? process.env.MERLON_CA : "{CA}";
const TICKER = "MRLNFI";
const FACTORY = "0x370c0b63beb7e865e24ae506361e844ce81d6cf6";
const FACTORY_SHORT = "0x370c…6cf6";
const SOURCIFY = `https://repo.sourcify.dev/4663/${FACTORY}`;
const BLOCKSCOUT = `https://robinhoodchain.blockscout.com/address/${FACTORY}`;
const GITHUB = "https://github.com/Merlon-Finance/merlon";
const REPORT = `${GITHUB}/security/advisories/new`;
const EXPLORER = "https://robinhoodchain.blockscout.com";
const short = (h) => `${h.slice(0, 6)}…${h.slice(-4)}`;

let DEMO = null;
try {
  DEMO = JSON.parse(readFileSync(path.join(HERE, "..", "contracts", "demo", "demo-vault.json"), "utf8"));
  if (DEMO.network !== "robinhood-mainnet" || !DEMO.final) DEMO = null;
} catch {}

const DEMO_STEPS = [
  [/^createVault/, "Vault created by the owner wallet, 1 hour time lock"],
  [/^deposit/, "0.0002 ETH deposited"],
  [/^withdrawal 0 requested/, "Withdrawal #0 requested by the wallet"],
  [/^withdrawal 0 cancelled/, "Withdrawal #0 cancelled by the second key (XMSS signature, leaf 0)"],
  [/^withdrawal 1 requested/, "Withdrawal #1 requested by the wallet"],
  [/^withdrawal 1 approved/, "Withdrawal #1 approved by the second key (leaf 1), paid out in the same transaction"],
  [/^withdrawal 2 requested/, "Withdrawal #2 requested by the wallet, no second key"],
  [/^withdrawal 2 executed/, "Withdrawal #2 executed after the time lock"],
];

const demoSection = () => {
  if (!DEMO) return "";
  const rows = DEMO.steps.map((s) => {
    const text = (DEMO_STEPS.find(([re]) => re.test(s.label)) || [null, s.label])[1];
    return `<li><span class="n mono">${s.time.slice(11, 16)}</span><p><strong>${text}</strong><a class="mono" href="${EXPLORER}/tx/${s.tx}">${short(s.tx)}</a> · ${s.gasUsed.toLocaleString("en-US")} gas</p></li>`;
  });
  const early = DEMO.earlyExecute;
  rows.splice(7, 0, `<li><span class="n mono">${early.checkedAt.slice(11, 16)}</span><p><strong>Executing withdrawal #2 before the time lock reverted with ${early.error}</strong>A read-only call, so there is no transaction. Anyone can repeat it on a fresh request.</p></li>`);
  return `
<section class="section" id="demo"><div class="wrap">
  <div class="head"><p class="label">03 / <b>Live demo vault</b></p><div><h2>Every withdrawal path, run on mainnet.</h2><p>On ${DEMO.steps[0].time.slice(0, 10)} we created a vault from the factory and sent it through cancel, instant approve and the time lock. Each step below is a transaction on Robinhood Chain. Times are UTC.</p></div></div>
  <p class="status"><span class="dot"></span><span>Vault <a class="mono" href="${EXPLORER}/address/${DEMO.vault}">${short(DEMO.vault)}</a> · final balance ${DEMO.final.vaultBalance} · withdrawals ${DEMO.final.withdrawalStatus.join(", ")} · next second-key leaf ${DEMO.final.nextGuardianLeaf}</span></p>
  <ul class="list" style="margin-top:20px">
    ${rows.join("\n    ")}
  </ul>
  <p class="faint small" style="margin-top:20px">The demo's second key was generated in memory for this run and then discarded, so the vault can no longer be used. All ETH went back to the owner. Script: <a href="${GITHUB}/blob/main/contracts/demo/demo-vault.mjs">contracts/demo/demo-vault.mjs</a>. Machine-readable log: <a href="/v1/vault">/v1/vault</a>.</p>
</div></section>`;
};

const MARK = `<svg viewBox="300 300 400 400" aria-hidden="true"><path fill="currentColor" d="M455 320H680V630H590V410H455Z"/><path fill="currentColor" d="M545 680H320V370H410V590H545Z"/><rect fill="#4FD1A8" x="455" y="455" width="90" height="90"/></svg>`;

const NAV = [
  ["/exposure/", "Index"],
  ["/changes/", "Changes"],
  ["/vault/", "Vault"],
  ["/developers/", "Developers"],
  ["/security/", "Security"],
  ["/docs/", "Docs"],
];

const page = ({ path: p, title, description, body, paper = false }) => {
  const nav = NAV.map(([href, label]) => `<a href="${href}"${p.startsWith(href) ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${ORIGIN}${p}">
<meta name="theme-color" content="${paper ? "#E3EFEA" : "#0D2B27"}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Merlon">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${ORIGIN}${p}">
<meta property="og:image" content="${ORIGIN}/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${ORIGIN}/assets/og.png">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/IBMPlexSans-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/Newsreader-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css">
<script defer src="/assets/app.js"></script>
</head>
<body${paper ? ' class="paper"' : ""}>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
  <a class="brand" href="/" aria-label="Merlon home">${MARK}<span>MERLON</span></a>
  <nav class="nav" aria-label="Primary">${nav}</nav>
  <span class="ca" data-ca="${CA}" hidden>$${TICKER} <span id="ca-text">${CA}</span> <button type="button" data-copy="${CA}" aria-label="Copy contract address">Copy</button></span>
  <details class="mnav"><summary>Menu</summary><nav aria-label="Mobile">${nav}</nav></details>
</div></header>
<main id="main">
${body}
</main>
<footer class="foot"><div class="wrap">
  <div>
    <a class="brand" href="/" aria-label="Merlon home">${MARK}<span>MERLON</span></a>
    <p>Independent software. Not affiliated with Robinhood Markets, Inc. Tokenized stocks are issued by third parties; Merlon does not issue, price, or redeem them. Nothing here is investment advice.</p>
    <p class="faint">© 2026 Merlon</p>
  </div>
  <div class="links">${NAV.map(([h, l]) => `<a href="${h}">${l}</a>`).join("")}<a href="${GITHUB}">GitHub</a><a href="https://x.com/merlonfinance">X</a><span class="ca" data-ca="${CA}" hidden>$${TICKER} ${CA}</span></div>
</div></footer>
</body>
</html>
`;
};

const diagram = `
<svg class="diagram" viewBox="0 0 1120 300" role="img" aria-labelledby="dg-t dg-d">
  <title id="dg-t">Vault withdrawal lifecycle</title>
  <desc id="dg-d">A deposit sits in the vault. A withdrawal request signed by the wallet waits behind a time lock, then executes. During the lock, the second key can cancel it. The second key can also execute instantly.</desc>
  <g fill="none" stroke="#1F4A43" stroke-width="1">
    <rect x="1" y="40" width="200" height="88"/>
    <rect x="300" y="40" width="200" height="88"/>
    <rect x="600" y="40" width="220" height="88" stroke="#5E847A"/>
    <rect x="918" y="40" width="200" height="88"/>
    <rect x="600" y="200" width="220" height="88" stroke="#4FD1A8"/>
  </g>
  <g stroke="#5E847A" stroke-width="1">
    <path d="M201 84H292M286 79l6 5-6 5" fill="none"/>
    <path d="M500 84H592M586 79l6 5-6 5" fill="none"/>
    <path d="M820 84H910M904 79l6 5-6 5" fill="none"/>
    <path d="M710 128V192M705 186l5 6 5-6" fill="none" stroke="#4FD1A8"/>
  </g>
  <g font-size="11" fill="#5E847A" letter-spacing="1">
    <text x="20" y="66">01 · DEPOSIT</text>
    <text x="319" y="66">02 · REQUEST</text>
    <text x="619" y="66">03 · TIME LOCK</text>
    <text x="937" y="66">04 · EXECUTES</text>
    <text x="619" y="226" fill="#4FD1A8">OR · CANCELLED</text>
  </g>
  <g font-size="14" fill="#E3EFEA">
    <text x="20" y="98">Stock tokens or ETH</text>
    <text x="20" y="116" fill="#8FB3A9" font-size="12">into your vault</text>
    <text x="319" y="98">Wallet signature</text>
    <text x="319" y="116" fill="#8FB3A9" font-size="12">ECDSA, as today</text>
    <text x="619" y="98">23:59:59 remaining</text>
    <text x="619" y="116" fill="#8FB3A9" font-size="12">default 24 h, set per vault</text>
    <text x="937" y="98">Funds leave</text>
    <text x="937" y="116" fill="#8FB3A9" font-size="12">to the requested address</text>
    <text x="619" y="258">Second key cancels</text>
    <text x="619" y="276" fill="#8FB3A9" font-size="12">Winternitz one-time signature</text>
  </g>
</svg>`;

const home = page({
  path: "/",
  title: "Merlon · Custody for tokenized stocks on Robinhood Chain",
  description: "Time-locked custody for tokenized stocks with a hash-signature veto, plus a live index of who controls every stock token on Robinhood Chain.",
  body: `
<section class="hero"><div class="wrap">
  <div>
    <p class="label">Robinhood Chain · Custody</p>
    <h1>A stolen seed should not be enough.</h1>
    <p class="lede">Merlon is custody for tokenized stocks. Withdrawals wait behind a time lock, and a second, offline key can cancel any withdrawal you did not make.</p>
    <div class="actions">
      <a class="btn" href="#check-section">Check an address</a>
      <a class="btn ghost" href="/vault/">How the vault works</a>
    </div>
    <p class="status"><span class="dot"></span><span>Live: the exposure index and address check read Robinhood Chain directly.</span></p>
    <p class="status" style="margin-top:8px"><span class="dot"></span><span>Deployed: the vault contract, source verified on <a href="${SOURCIFY}">Sourcify</a>. Not audited.</span></p>
    <p class="status" style="margin-top:8px"><span class="dot off"></span><span>In development: creating a vault and the second-key app on this site.</span></p>
  </div>
  <div class="held"><div class="core" data-beacon="compact"><p class="skeleton mono small">Reading Robinhood Chain…</p></div></div>
</div></section>

<section class="section" id="check-section"><div class="wrap">
  <div class="head"><p class="label">01 / <b>Address check</b></p><div><h2>Is your public key already onchain?</h2><p>Any address that has sent a transaction has published its public key. Paste an address to see that, plus the tokenized stocks it holds. No wallet connection.</p></div></div>
  <form id="check" class="check" autocomplete="off"><label class="skip" for="addr">Address</label><input id="addr" name="address" placeholder="0x… any Robinhood Chain address" spellcheck="false" inputmode="text"><button class="btn" type="submit">Check</button></form>
  <div id="check-result" class="result" aria-live="polite"></div>
</div></section>

<section class="section"><div class="wrap">
  <div class="head"><p class="label">02 / <b>Exposure index</b></p><div><h2>Who can change the stock tokens you hold.</h2><p>Every tokenized stock on Robinhood Chain is a proxy. The index reads which keys hold admin, mint, pause and upgrade roles, and whether each is a single key, a multisig or a timelock.</p></div></div>
  <div class="cols">
    <div class="span4"><p class="label">Tokens indexed</p><p style="font:400 56px/1.1 var(--serif);margin-top:10px" data-summary="tokens" class="skeleton">…</p></div>
    <div class="span4"><p class="label">Role holders on the shared beacon</p><p style="font:400 56px/1.1 var(--serif);margin-top:10px" data-summary="holders" class="skeleton">…</p></div>
    <div class="span4"><p class="label">Of them, single keys with an exposed public key</p><p style="font:400 56px/1.1 var(--serif);margin-top:10px;color:var(--amber)" data-summary="exposed" class="skeleton">…</p></div>
  </div>
  <p class="muted" style="margin-top:28px">Upgrade role on the beacon: <span data-summary="upgrader" class="skeleton">…</span></p>
  <p style="margin-top:36px"><a class="btn ghost" href="/exposure/">Open the index</a></p>
</div></section>

<section class="section"><div class="wrap">
  <div class="head"><p class="label">03 / <b>The vault</b></p><div><h2>Two paths out. Only one is fast.</h2><p>A withdrawal signed by your wallet waits in a queue. A one-time hash-based signature (XMSS, RFC 8391) from a second key, kept offline, can cancel it, or approve it so it executes at once. Hash-based signatures are not broken by Shor's algorithm.</p></div></div>
  ${diagram}
  <p class="faint small" style="margin-top:20px">Vault factory <a class="mono" href="${BLOCKSCOUT}">${FACTORY_SHORT}</a> on Robinhood Chain, <a href="${SOURCIFY}">verified source</a>. Not audited.</p>
</div></section>

<section class="section"><div class="wrap">
  <div class="head"><p class="label">04 / <b>Limits</b></p><div><h2>What Merlon does not do.</h2></div></div>
  <ul class="list">
    <li><span class="n">01</span><p><strong>It does not make Robinhood Chain quantum-safe.</strong>The chain's sequencer and bridge use ECDSA. Merlon protects the keys that control your vault, not the chain.</p></li>
    <li><span class="n">02</span><p><strong>It does not protect against the token issuer.</strong>Whoever holds the upgrade or mint roles on a stock token can change it. The index shows who that is; Merlon cannot override it.</p></li>
    <li><span class="n">03</span><p><strong>It does not recover lost keys.</strong>Lose both the wallet and the second key and the vault is locked for good.</p></li>
    <li><span class="n">04</span><p><strong>It is not audited yet.</strong>This line changes only when an audit is published.</p></li>
  </ul>
</div></section>

<section class="section"><div class="wrap">
  <div class="head"><p class="label">05 / <b>Developers</b></p><div><h2>The same data, as JSON.</h2><p>Public read-only API on the same origin. No key needed.</p></div></div>
  <div class="codehead"><span class="label">GET /v1/address/{address}</span><button type="button" data-copy="curl -s https://merlon.finance/v1/address/0x0000000000000000000000000000000000000000">Copy</button></div>
  <pre><code>curl -s https://merlon.finance/v1/address/0x…
<span class="c"># { "kind": "key", "txCount": 41, "publicKeyExposed": true, "holdings": [ … ] }</span></code></pre>
  <p style="margin-top:24px"><a href="/developers/">API reference</a></p>
</div></section>`,
});

const exposure = page({
  path: "/exposure/",
  title: "Exposure index · Merlon",
  description: "Live index of the admin, mint, pause and upgrade keys behind every tokenized stock on Robinhood Chain.",
  body: `
<section class="hero" style="padding-bottom:48px"><div class="wrap" style="display:block">
  <p class="label">Exposure index · <span data-summary="updated" class="skeleton">loading</span></p>
  <h1 style="max-width:16em">All <span data-summary="tokens">205</span> tokenized stocks on Robinhood Chain share one upgrade beacon.</h1>
  <p class="lede">Each token is a proxy whose code comes from the same beacon contract. Whoever holds the upgrade role on that beacon can replace the code of every stock token in one transaction. Below: who holds which role, and what kind of key it is.</p>
</div></section>
<section class="section" style="padding-top:48px"><div class="wrap">
  <div class="head"><p class="label">01 / <b>The beacon</b></p><div><h2>Roles on the shared beacon.</h2></div></div>
  <div class="held"><div class="core" data-beacon="compact"><p class="skeleton mono small">Reading Robinhood Chain…</p></div></div>
  <div style="margin-top:32px" data-beacon="table"></div>
  <p class="muted small" style="margin-top:20px">Every grant, revoke and upgrade, newest first: <a href="/changes/">key changes</a>.</p>
</div></section>
<section class="section"><div class="wrap">
  <div class="head"><p class="label">02 / <b>Tokens</b></p><div><h2>Every stock token.</h2><p>Supply, status, and any roles granted on the token contract itself. Mint, burn, pause and upgrade roles for stock tokens are granted on the shared beacon above. Select a token for its detail page.</p></div></div>
  <div class="check" style="margin-bottom:20px;max-width:420px"><label class="skip" for="index-filter">Filter tokens</label><input id="index-filter" placeholder="Filter: TSLA, Apple…" style="border-right:1px solid var(--line);border-radius:2px"></div>
  <div id="index-table"><p class="skeleton mono small">Loading 205 tokens…</p></div>
</div></section>
<section class="section"><div class="wrap">
  <div class="head"><p class="label">03 / <b>Method</b></p><div><h2>How this is measured.</h2></div></div>
  <ul class="list">
    <li><span class="n">01</span><p><strong>Token list</strong>From Robinhood's public asset registry, filtered to deployments on chain 4663.</p></li>
    <li><span class="n">02</span><p><strong>Roles</strong>Every RoleGranted and RoleRevoked event on the beacon and on each token since block 0, replayed in order, then each holder re-checked live with hasRole.</p></li>
    <li><span class="n">03</span><p><strong>Key type</strong>A holder without code is a single key; if it has sent a transaction, its public key is onchain. Contracts are checked for a Safe threshold and owners, or a timelock delay. Anything else is reported as an unclassified contract.</p></li>
    <li><span class="n">04</span><p><strong>Refresh</strong>Every 15 minutes each holder is re-checked live and new blocks are read for role events. Role events are read up to block <span class="mono" data-summary="scanned">…</span>.</p></li>
  </ul>
  <p class="muted small" style="margin-top:24px">Full methodology in the <a href="/docs/#index">docs</a>. Raw data at <a class="mono" href="/v1/index">/v1/index</a>.</p>
</div></section>`,
});

const changes = page({
  path: "/changes/",
  title: "Key changes · Merlon",
  description: "Every role grant, role revoke and code upgrade on the shared beacon and the tokenized stocks on Robinhood Chain, newest first.",
  body: `
<section class="hero" style="padding-bottom:48px"><div class="wrap" style="display:block">
  <p class="label">Key changes · <span data-changes-meta class="skeleton">loading</span></p>
  <h1 style="max-width:15em">Every time a key behind the stock tokens changes.</h1>
  <p class="lede">Role grants and revokes, ownership transfers and code upgrades on the shared beacon and on each of the 205 stock token contracts, read from Robinhood Chain events. Newest first, with the transaction for each.</p>
</div></section>
<section class="section" style="padding-top:48px"><div class="wrap">
  <div class="chips" role="group" aria-label="Filter changes" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px">
    <button type="button" class="chip on" data-filter="keys">Key changes</button>
    <button type="button" class="chip" data-filter="grant">Grants</button>
    <button type="button" class="chip" data-filter="revoke">Revokes</button>
    <button type="button" class="chip" data-filter="code">Upgrades and ownership</button>
    <button type="button" class="chip" data-filter="listing">New stock tokens</button>
    <button type="button" class="chip" data-filter="all">All</button>
  </div>
  <div id="changes-table"><p class="skeleton mono small">Reading role events…</p></div>
  <p class="muted small" style="margin-top:24px">The key type and "holds now" are checked live on every refresh, every 15 minutes. Raw data at <a class="mono" href="/v1/changes">/v1/changes</a>.</p>
</div></section>`,
});

const token = page({
  path: "/exposure/token/",
  title: "Token admin keys · Merlon",
  description: "Who can mint, pause or upgrade this tokenized stock on Robinhood Chain, and what kind of key they use.",
  body: `<section class="hero"><div class="wrap" style="display:block" id="token-detail"><p class="skeleton mono small">Reading Robinhood Chain…</p></div></section>`,
});

const vault = page({
  path: "/vault/",
  title: "Vault · Merlon",
  description: "How the Merlon vault works: time-locked withdrawals, a Winternitz second key that can cancel or execute, and a hybrid design.",
  body: `
<section class="hero" style="padding-bottom:48px"><div class="wrap">
  <div>
    <p class="label">Vault · Deployed, not audited</p>
    <h1>Your wallet asks. The clock decides. Your second key can say no.</h1>
    <p class="lede">The vault contract is live on Robinhood Chain with verified source. Creating a vault from this site, and the app that holds the second key, are still in development.</p>
    <p class="status"><span class="dot"></span><span>Factory <a class="mono" href="${BLOCKSCOUT}">${FACTORY_SHORT}</a> · <a href="${SOURCIFY}">Sourcify</a> · <a href="${BLOCKSCOUT}">Blockscout</a> · <a href="${GITHUB}">GitHub</a></span></p>${DEMO ? `
    <p class="status" style="margin-top:8px"><span class="dot"></span><span>Withdrawal flow tested on mainnet: <a href="#demo">demo vault transactions</a>.</span></p>` : ""}
  </div>
  <div class="held"><div class="core">
    <p class="label">Withdrawal queue · example</p>
    <h3>12,000 TSLA requested to 0x7a1e…c09d</h3>
    <dl class="kv">
      <dt>Requested by</dt><dd>Wallet signature</dd>
      <dt>Executable in</dt><dd>23:41:07</dd>
      <dt>Second key</dt><dd><span class="tag core">Can cancel</span></dd>
    </dl>
    <p class="faint small" style="margin-top:18px">Illustration of the interface. Not live data.</p>
  </div></div>
</div></section>
<section class="section"><div class="wrap">
  <div class="head"><p class="label">01 / <b>Lifecycle</b></p><div><h2>One request, one lock, one veto.</h2></div></div>
  ${diagram}
</div></section>
<section class="section"><div class="wrap">
  <div class="head"><p class="label">02 / <b>Design</b></p><div><h2>Parameters.</h2></div></div>
  <ul class="list">
    <li><span class="n">01</span><p><strong>Slow path</strong>Your wallet (ECDSA) requests a withdrawal of ETH or any token. It can execute after the vault's time lock: 24 hours by default, between 1 hour and 30 days. After that anyone may trigger it; funds only go to the recipient in the request.</p></li>
    <li><span class="n">02</span><p><strong>Veto</strong>The second key cancels any pending withdrawal with one signature.</p></li>
    <li><span class="n">03</span><p><strong>Fast path</strong>The second key approves a withdrawal your wallet already requested, and it executes at once. The signature covers the chain, this vault, the current second key, the request ID, token, recipient and amount.</p></li>
    <li><span class="n">04</span><p><strong>Key tree</strong>XMSS-SHA2_10_256 (RFC 8391): 1,024 one-time keys under one root. The contract accepts each leaf once, in increasing order, and keeps the last leaf for rotating to a new tree.</p></li>
    <li><span class="n">05</span><p><strong>Changing keys</strong>The second key alone can propose a new wallet owner; it waits the time lock and your wallet can cancel it. Your wallet alone can propose a new second key; it waits, and the second key can cancel it. Both keys together change either at once.</p></li>
    <li><span class="n">06</span><p><strong>Verification</strong>The Solidity verifier and our signer were checked in both directions against the official xmss-reference C code. One signature check costs about 600,000 gas.</p></li>
    <li><span class="n">07</span><p><strong>Second seed</strong>In development: generated in your browser, shown once, never sent anywhere.</p></li>
    <li><span class="n">08</span><p><strong>Public bounty vault</strong>Planned, not live: a vault holding real ETH under a published wallet key, guarded only by its second key.</p></li>
  </ul>
  <p class="muted small" style="margin-top:24px">Threat model and limits on the <a href="/security/">security page</a>.</p>
</div></section>${demoSection()}`,
});

const developers = page({
  path: "/developers/",
  title: "Developers · Merlon API",
  description: "Public read-only JSON API for the Merlon exposure index and address check on Robinhood Chain.",
  paper: true,
  body: `
<div class="wrap doc">
  <nav aria-label="On this page"><a href="#base">Base URL</a><a href="#address">Address check</a><a href="#index">Index</a><a href="#token">Token</a><a href="#changes">Changes</a><a href="#vault">Vault</a><a href="#source">Source</a><a href="#limits">Limits</a></nav>
  <article class="prose">
    <p class="label">Developers</p>
    <h1>API reference</h1>
    <p>Read-only JSON over HTTPS. No key, no account. CORS is open for GET requests. All values are read from Robinhood Chain (chain ID 4663) at request time or from the last index refresh.</p>
    <h2 id="base">Base URL</h2>
    <pre><code>https://merlon.finance/v1</code></pre>
    <h2 id="address">GET /v1/address/{address}</h2>
    <p>Key type, transaction count, whether the public key is exposed, ETH balance, and every tokenized stock the address holds. USD values use Chainlink feeds where one exists for the symbol; other holdings have <code>usd: null</code>.</p>
    <pre><code>curl -s https://merlon.finance/v1/address/0x…

{
  "address": "0x…",
  "kind": "key",            // "key" or "contract"
  "delegated": false,       // EIP-7702 delegation code present
  "txCount": 41,
  "publicKeyExposed": true, // key that has sent at least one transaction
  "eth": "0.0132",
  "holdings": [{ "symbol": "TSLA", "amount": "3.5", "usd": 1520.4, "token": "0x…" }],
  "pricedUsd": 1520.4,
  "unpricedHoldings": 0,
  "checkedAt": "2026-12-07T16:00:00.000Z"
}</code></pre>
    <h2 id="index">GET /v1/index</h2>
    <p>The shared beacon (address, implementation, upgrade history, role holders with key type) and a summary row per stock token.</p>
    <pre><code>curl -s https://merlon.finance/v1/index</code></pre>
    <p>Each role holder carries a <code>verdict</code>: <code>single-key-exposed</code>, <code>single-key</code>, <code>multisig-1</code>, <code>multisig</code>, <code>timelock</code> or <code>contract</code>.</p>
    <h2 id="token">GET /v1/index/{symbol}</h2>
    <p>Full role holders for one token, by symbol or contract address.</p>
    <pre><code>curl -s https://merlon.finance/v1/index/TSLA</code></pre>
    <h2 id="changes">GET /v1/changes</h2>
    <p>Role grants and revokes, role admin changes, ownership transfers and code upgrades on the shared beacon and every stock token, newest first. Optional <code>limit</code> (1 to 500, default 50) and <code>target</code> (<code>beacon</code>, a symbol, or a contract address).</p>
    <pre><code>curl -s "https://merlon.finance/v1/changes?limit=5"

{
  "changes": [{
    "type": "RoleGranted",       // RoleRevoked, RoleAdminChanged, OwnershipTransferred, Upgraded, BeaconUpgraded, AdminChanged
    "target": "beacon",          // "beacon" or a token symbol
    "roleName": "MINTER_ROLE",
    "account": "0x…",
    "sender": "0x…",
    "holdsNow": true,            // re-checked live with hasRole
    "holder": { "kind": "key", "txCount": 0, "verdict": "single-key" },
    "block": 132626140,
    "time": "2026-12-07T23:14:10.000Z",
    "tx": "0x…"
  }]
}</code></pre>
    <h2 id="vault">GET /v1/vault</h2>
    <p>The deployed vault factory: chain ID, address, deployment transaction, Sourcify link, signature scheme and audit status. <code>demoVault</code> is the log of the mainnet demo vault: every step with its transaction, block, time and gas.</p>
    <pre><code>curl -s https://merlon.finance/v1/vault</code></pre>
    <h2 id="source">Source</h2>
    <p>Contracts, tests, the worker behind this API and the site are public at <a href="${GITHUB}">github.com/Merlon-Finance/merlon</a> (MIT).</p>
    <h2 id="limits">Limits</h2>
    <p>Be reasonable: the API reads public RPC endpoints. Errors return HTTP 502 with <code>{"error": "upstream unavailable"}</code>; the API never returns estimated or cached-as-live values in that case.</p>
  </article>
</div>`,
});

const security = page({
  path: "/security/",
  title: "Security · Merlon",
  description: "Merlon threat model: what the vault protects, what it does not, the hybrid design, one-time key reuse, and audit status.",
  paper: true,
  body: `
<div class="wrap doc">
  <nav aria-label="On this page"><a href="#protects">What it protects</a><a href="#not">What it does not</a><a href="#hybrid">Hybrid design</a><a href="#reuse">One-time keys</a><a href="#audit">Audit status</a><a href="#disclosure">Disclosure</a></nav>
  <article class="prose">
    <p class="label">Security</p>
    <h1>Threat model</h1>
    <p>This page states what Merlon is designed to resist and where it stops. It is updated before the copy elsewhere on the site.</p>
    <h2 id="protects">1. What it protects</h2>
    <p>Theft of the wallet key that controls a vault: phishing, a drainer approval, malware that copies a seed, and later, recovery of an exposed ECDSA public key by a quantum computer. In each case the attacker can only queue a withdrawal; the owner cancels it with the second key before the time lock ends.</p>
    <h2 id="not">2. What it does not protect</h2>
    <ul>
      <li>Robinhood Chain itself. Its sequencer, bridge and system contracts use ECDSA.</li>
      <li>The stock tokens' own admin keys. Anyone holding the upgrade or mint role on a token or on the shared beacon can change that token regardless of where it is held. The <a href="/exposure/">exposure index</a> shows who they are.</li>
      <li>A compromised browser or device at the moment you create the vault or sign with the second key.</li>
      <li>Losing both the wallet and the second seed.</li>
      <li>An owner who does not watch the queue. The time lock only helps if someone acts within it.</li>
    </ul>
    <h2 id="hybrid">3. Hybrid design</h2>
    <p>Either key acting alone has to wait out the time lock, and the other key can stop it. The wallet alone can withdraw or propose a new second key, after the lock. The second key alone can cancel, rotate itself, or propose a new wallet owner, after the lock. Only both keys together act at once.</p>
    <p>If the hash-signature verifier had a flaw, a forged second-key signature could cancel withdrawals or propose a new owner; that proposal still waits the time lock, and the wallet can cancel it. If your wallet key is copied, use it together with the second key to move ownership to a new wallet in one transaction.</p>
    <p class="note">Hash-based signatures rely only on the hash function, which Shor's algorithm does not break. This is a property of the second key, not of the chain.</p>
    <h2 id="reuse">4. One-time key reuse</h2>
    <p>A Winternitz key is safe for one signature. The contract only accepts a leaf index above every index it has already seen, so no leaf can sign twice. The signer must also never sign two different messages with one leaf, even if only one reaches the chain.</p>
    <h2 id="audit">5. Audit status</h2>
    <p><strong>Not audited.</strong> The vault factory is deployed at <a class="mono" href="${BLOCKSCOUT}">${FACTORY}</a> with <a href="${SOURCIFY}">source verified on Sourcify</a>. The verifier was tested against signatures from the official xmss-reference C code, and our signer against its verifier.</p>
    <h2 id="disclosure">6. Responsible disclosure</h2>
    <p>Report vulnerabilities privately through <a href="${REPORT}">GitHub private vulnerability reporting</a> on the Merlon repository, not in public issues. Merlon holds no user funds.</p>
  </article>
</div>`,
});

const docs = page({
  path: "/docs/",
  title: "Docs · Merlon",
  description: "Concepts behind Merlon: tokenized stocks on Robinhood Chain, public key exposure, the shared upgrade beacon, and the vault lifecycle.",
  paper: true,
  body: `
<div class="wrap doc">
  <nav aria-label="On this page"><a href="#exposure">Public key exposure</a><a href="#tokens">How stock tokens are built</a><a href="#index">Index methodology</a><a href="#vault">Vault lifecycle</a><a href="#glossary">Glossary</a></nav>
  <article class="prose">
    <p class="label">Docs</p>
    <h1>Concepts</h1>
    <h2 id="exposure">Public key exposure</h2>
    <p>An Ethereum-style address is the last 20 bytes of the hash of a public key. Until the address sends a transaction, only that hash is public. The first signed transaction lets anyone recover the full public key from the signature.</p>
    <p>For ECDSA on secp256k1, a sufficiently large quantum computer running Shor's algorithm could derive the private key from a public key. It could not do so from the hash alone. That is why the address check reports whether an address has sent a transaction.</p>
    <p>No such computer exists today. The same exposure matters now for a simpler reason: it tells you which keys have been used, and how often.</p>
    <h2 id="tokens">How stock tokens are built</h2>
    <p>Each tokenized stock on Robinhood Chain is a beacon proxy. The token contract holds balances; its code is read from an implementation address stored in a separate beacon contract. All stock tokens point to the same beacon.</p>
    <p>Access is managed with role-based permissions. Roles exist on the beacon (including the right to change the implementation) and on each token (for example minting, burning and pausing).</p>
    <h2 id="index">Index methodology</h2>
    <ol>
      <li>Load the token list from Robinhood's public asset registry, keep deployments on chain 4663.</li>
      <li>Read the beacon address from each token's EIP-1967 beacon slot.</li>
      <li>Scan every block from 0 for RoleGranted, RoleRevoked, OwnershipTransferred and Upgraded events on the beacon and all tokens.</li>
      <li>Replay grants and revocations in order, then confirm each remaining holder with a live <code>hasRole</code> call.</li>
      <li>Classify each holder: no code means a single key (public key exposed if it has sent a transaction); a contract with a Safe threshold and owners is a multisig, with each owner classified the same way; a contract with a minimum delay is a timelock; anything else is an unclassified contract.</li>
      <li>Repeat for new blocks every 15 minutes.</li>
    </ol>
    <p>Role names are recovered by matching role IDs against the hashes of common role names. Unmatched roles are shown by their ID.</p>
    <h2 id="vault">Vault lifecycle</h2>
    <p>Deposit, request with the wallet, wait out the time lock, execute. During the lock the second key can cancel the request, or approve it so it executes immediately. See the <a href="/vault/">vault page</a> for parameters.</p>
    <h2 id="glossary">Glossary</h2>
    <table><tbody>
      <tr><td><b>Beacon</b></td><td>A contract that stores the implementation address used by many proxies.</td></tr>
      <tr><td><b>Single key</b></td><td>An externally owned account: one private key, no contract logic.</td></tr>
      <tr><td><b>Safe</b></td><td>A multisig contract that needs a threshold of owner signatures.</td></tr>
      <tr><td><b>Timelock</b></td><td>A contract that delays execution of queued actions.</td></tr>
      <tr><td><b>WOTS+</b></td><td>Winternitz one-time signature, a hash-based scheme. One key, one signature.</td></tr>
      <tr><td><b>XMSS</b></td><td>A Merkle tree of one-time keys, so one root covers many signatures (RFC 8391).</td></tr>
    </tbody></table>
  </article>
</div>`,
});

const notFound = page({
  path: "/404",
  title: "Not found · Merlon",
  description: "This page does not exist.",
  body: `<section class="hero"><div class="wrap" style="display:block"><p class="label">404</p><h1>Nothing is held here.</h1><p class="lede" style="margin-top:20px">The page does not exist. Try the <a href="/exposure/">exposure index</a> or the <a href="/">home page</a>.</p></div></section>`,
});

const files = {
  "index.html": home,
  "exposure/index.html": exposure,
  "exposure/token/index.html": token,
  "changes/index.html": changes,
  "vault/index.html": vault,
  "developers/index.html": developers,
  "security/index.html": security,
  "docs/index.html": docs,
  "404.html": notFound,
};

for (const [f, html] of Object.entries(files)) {
  mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true });
  writeFileSync(path.join(OUT, f), html);
}

const fonts = readFileSync(path.join(HERE, "fonts.css"), "utf8");
const mnav = `
.mnav { display: none; margin-left: auto; position: relative; }
.mnav summary { list-style: none; cursor: pointer; font: 500 13px/1 var(--mono); color: var(--text2); border: 1px solid var(--line); padding: 8px 10px; }
.mnav summary::-webkit-details-marker { display: none; }
.mnav nav { position: absolute; right: 0; top: 40px; background: var(--raised); border: 1px solid var(--line); padding: 8px 0; min-width: 180px; z-index: 5; }
.mnav nav a { display: block; padding: 10px 16px; text-decoration: none; color: var(--text); }
body.paper .mnav nav { background: var(--paper); border-color: #c7d8d1; }
body.paper .mnav nav a { color: var(--ink); }
@media (max-width: 960px) { .mnav { display: block; } }
`;
mkdirSync(path.join(OUT, "assets"), { recursive: true });
writeFileSync(path.join(OUT, "assets", "site.css"), fonts + readFileSync(path.join(HERE, "site.css"), "utf8") + mnav);
writeFileSync(path.join(OUT, "assets", "app.js"), readFileSync(path.join(HERE, "app.js"), "utf8").replaceAll("{CA}", CA));
writeFileSync(
  path.join(OUT, "robots.txt"),
  `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`,
);
writeFileSync(
  path.join(OUT, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", "/exposure/", "/changes/", "/vault/", "/developers/", "/security/", "/docs/"].map((u) => `  <url><loc>${ORIGIN}${u}</loc></url>`).join("\n")}\n</urlset>\n`,
);
console.log("built", Object.keys(files).length, "pages to", OUT);
