(() => {
  const EXPLORER = "https://robinhoodchain.blockscout.com";
  window.MERLON = { ticker: "MRLNFI", ca: "0xbeeac5ba7e418868d69f13eeb9fc50874508cd30", chainId: 4663 };
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
  const addrLink = (a, full) => `<a class="mono" href="${EXPLORER}/address/${a}" target="_blank" rel="noopener">${full ? a : short(a)}</a>`;
  const txLink = (h, text) => `<a class="mono" href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">${esc(text || short(h))}</a>`;
  const blockLink = (b) => `<a class="mono" href="${EXPLORER}/block/${b}" target="_blank" rel="noopener">${Number(b).toLocaleString("en-US")}</a>`;
  const usd = (n) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 100 ? 2 : 0 });
  const num = (s, d = 4) => {
    const n = Number(s);
    return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 0 : d });
  };
  const supply = (raw, decimals) => {
    if (raw == null) return "n/a";
    const s = BigInt(raw);
    const base = 10n ** BigInt(decimals);
    return Number(s / base).toLocaleString("en-US");
  };
  const ago = (iso) => {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 90) return `${s} s ago`;
    if (s < 5400) return `${Math.round(s / 60)} min ago`;
    return `${Math.round(s / 3600)} h ago`;
  };
  const hours = (s) => (s >= 86400 ? `${+(s / 86400).toFixed(1)} d` : `${+(s / 3600).toFixed(1)} h`);

  const verdictTag = (h) => {
    switch (h.verdict) {
      case "single-key-exposed":
        return `<span class="tag amber">Single key · public key exposed</span>`;
      case "single-key":
        return `<span class="tag amber">Single key</span>`;
      case "multisig-1":
        return `<span class="tag amber">Safe 1 of ${h.owners.length}</span>`;
      case "multisig":
        return `<span class="tag core">Safe ${h.threshold} of ${h.owners.length}</span>${h.exposedOwners ? ` <span class="tag dim">${h.exposedOwners} of ${h.owners.length} signers exposed</span>` : ""}`;
      case "timelock":
        return `<span class="tag core">Timelock ${hours(h.delaySeconds)}</span>`;
      case "contract":
        return `<span class="tag dim">Contract, not classified</span>`;
      default:
        return `<span class="tag dim">Unknown</span>`;
    }
  };

  const api = async (path) => {
    const r = await fetch(path, { headers: { accept: "application/json" } });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };

  // CA chip: hidden until the launch script patches a real address in.
  $$("[data-ca]").forEach((el) => {
    const ca = el.getAttribute("data-ca");
    if (/^0x[0-9a-fA-F]{40}$/.test(ca)) el.hidden = false;
  });

  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    const text = b.getAttribute("data-copy") || $(b.getAttribute("data-copy-from"))?.textContent || "";
    try {
      await navigator.clipboard.writeText(text.trim());
      const old = b.textContent;
      b.textContent = "Copied";
      setTimeout(() => (b.textContent = old), 1200);
    } catch {}
  });

  // Address check
  const form = $("#check");
  if (form) {
    const out = $("#check-result");
    const input = form.querySelector("input");
    const run = async (addr) => {
      out.innerHTML = `<p class="skeleton mono small">Reading Robinhood Chain…</p>`;
      const t0 = performance.now();
      try {
        const r = await api(`/v1/address/${addr}`);
        const ms = Math.round(performance.now() - t0);
        let sentence;
        if (r.kind === "contract") sentence = `This address is a <strong>contract</strong>. It has no private key, so there is no public key to expose. Its safety depends on who controls it.`;
        else if (r.publicKeyExposed) sentence = `This key has signed <em>${r.txCount.toLocaleString("en-US")} transaction${r.txCount === 1 ? "" : "s"}</em>, so its public key is already onchain.${r.holdings.length ? ` It holds ${r.holdings.length} tokenized stock${r.holdings.length === 1 ? "" : "s"}${r.pricedUsd ? `, about <em>${usd(r.pricedUsd)}</em> where a price feed exists` : ""}.` : ""}`;
        else sentence = `This key has <strong>never sent a transaction</strong>. Only the hash of its public key is onchain.`;
        const rows = r.holdings
          .map((h) => `<tr><td><b>${esc(h.symbol)}</b> <span class="faint">${esc(h.name)}</span></td><td class="num mono">${num(h.amount)}</td><td class="num mono">${h.usd == null ? '<span class="faint">no feed</span>' : usd(h.usd)}</td><td>${addrLink(h.token)}</td></tr>`)
          .join("");
        out.innerHTML = `
          <p class="sentence">${sentence}</p>
          <dl class="kv">
            <dt>Address</dt><dd>${addrLink(r.address, true)}</dd>
            <dt>Type</dt><dd>${r.kind === "contract" ? "Contract" : r.delegated ? "Key with EIP-7702 delegation" : "Key (EOA)"}</dd>
            <dt>${r.kind === "contract" ? "Nonce" : "Transactions sent"}</dt><dd>${r.txCount.toLocaleString("en-US")}</dd>
            <dt>Public key</dt><dd>${r.kind === "contract" ? "None" : r.publicKeyExposed ? '<span class="tag amber">Exposed onchain</span>' : '<span class="tag core">Not exposed</span>'}</dd>
            <dt>ETH</dt><dd>${num(r.eth, 6)}</dd>
          </dl>
          ${rows ? `<div class="tablewrap" style="margin-top:24px"><table><thead><tr><th>Stock token</th><th class="num">Balance</th><th class="num">USD (Chainlink)</th><th>Contract</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="muted small" style="margin-top:20px">No tokenized stocks on this address.</p>`}
          <p class="faint small mono" style="margin-top:14px">Read live from Robinhood Chain in ${ms} ms · ${r.unpricedHoldings ? `${r.unpricedHoldings} holding${r.unpricedHoldings === 1 ? "" : "s"} without a Chainlink feed, not valued · ` : ""}${new Date(r.checkedAt).toUTCString()}</p>`;
      } catch (err) {
        out.innerHTML = `<p class="err">Could not read this address: ${esc(err.message)}. Nothing was estimated.</p>`;
      }
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(v)) {
        out.innerHTML = `<p class="err">Enter a 0x address with 40 hex characters.</p>`;
        return;
      }
      history.replaceState(null, "", `?address=${v}#check-section`);
      run(v);
    });
    const q = new URLSearchParams(location.search).get("address");
    if (q && /^0x[0-9a-fA-F]{40}$/.test(q)) {
      input.value = q;
      run(q);
    }
  }

  const rolesTable = (roles, empty) =>
    roles.length
      ? `<div class="tablewrap"><table><thead><tr><th>Role</th><th>Holder</th><th>Control</th><th>Granted</th></tr></thead><tbody>${roles
          .flatMap((r) =>
            r.holders.map(
              (h) => `<tr><td class="mono">${esc(r.name)}</td><td>${addrLink(h.address)}${h.kind === "key" ? ` <span class="faint small">${h.txCount.toLocaleString("en-US")} tx</span>` : ""}</td><td>${verdictTag(h)}</td><td>${h.since ? txLink(h.since.tx, "block " + Number(h.since.block).toLocaleString("en-US")) : '<span class="faint">n/a</span>'}</td></tr>`,
            ),
          )
          .join("")}</tbody></table></div>`
      : `<p class="muted">${empty}</p>`;

  // Beacon card (home + index)
  const beaconEls = $$("[data-beacon]");
  const indexEl = $("#index-table");
  const tokenEl = $("#token-detail");
  if (beaconEls.length || indexEl) {
    api("/v1/index")
      .then((ix) => {
        const s = ix.summary;
        const b = ix.beacon;
        const holders = b.roles.flatMap((r) => r.holders);
        const admin = b.roles.find((r) => r.name === "DEFAULT_ADMIN_ROLE");
        const upgrader = b.roles.find((r) => r.name === "BEACON_UPGRADER_ROLE");
        for (const el of beaconEls) {
          const mode = el.getAttribute("data-beacon");
          if (mode === "compact") {
            el.innerHTML = `
              <p class="label"><span class="dot" style="display:inline-block;margin-right:8px"></span>Live · block ${Number(ix.block).toLocaleString("en-US")}</p>
              <h3>All ${s.tokens} tokenized stocks on Robinhood Chain point to one upgrade beacon.</h3>
              <dl class="kv">
                <dt>Beacon</dt><dd>${addrLink(b.address)}</dd>
                <dt>Code in use</dt><dd>${addrLink(b.implementation)}</dd>
                <dt>Role holders</dt><dd>${holders.length}</dd>
                <dt>Upgrade role</dt><dd>${upgrader ? upgrader.holders.map((h) => `${addrLink(h.address)} ${verdictTag(h)}`).join("<br>") : '<span class="faint">no holder found</span>'}</dd>
                <dt>Admin role</dt><dd>${admin ? admin.holders.map((h) => `${addrLink(h.address)} ${verdictTag(h)}`).join("<br>") : '<span class="faint">no holder found</span>'}</dd>
                <dt>Code upgrades</dt><dd>${b.upgrades.length}${b.upgrades.length ? ` · last ${txLink(b.upgrades[b.upgrades.length - 1].tx, "block " + Number(b.upgrades[b.upgrades.length - 1].block).toLocaleString("en-US"))}` : ""}</dd>
              </dl>
              <p class="faint small" style="margin-top:18px">Updated ${ago(ix.updatedAt)}. <a href="/exposure/">Full index</a></p>`;
          } else {
            el.innerHTML = rolesTable(b.roles, "No role holders found on the beacon.");
          }
        }
        if (indexEl) renderIndex(ix);
        $$("[data-summary]").forEach((el) => {
          const k = el.getAttribute("data-summary");
          if (k === "tokens") el.textContent = s.tokens;
          if (k === "holders") el.textContent = s.beaconRoleHolders;
          if (k === "upgrades") el.textContent = s.upgrades;
          if (k === "updated") el.textContent = `holders checked at block ${Number(ix.block).toLocaleString("en-US")}, ${ago(ix.updatedAt)}`;
          if (k === "scanned") el.textContent = Number(ix.scannedTo).toLocaleString("en-US");
          if (k === "exposed") el.textContent = s.beaconExposedKeyHolders;
          if (k === "upgrader") {
            const up = b.roles.find((r) => r.name === "BEACON_UPGRADER_ROLE");
            el.innerHTML = up ? up.holders.map((h) => verdictTag(h)).join(" ") : '<span class="faint">no holder found</span>';
          }
          el.classList.remove("skeleton");
        });
        $$("[data-when-loaded]").forEach((el) => el.classList.remove("hide"));
      })
      .catch((err) => {
        for (const el of [...beaconEls, indexEl].filter(Boolean)) el.innerHTML = `<p class="err">The index is unavailable right now (${esc(err.message)}). No numbers are shown rather than stale ones.</p>`;
      });
  }

  function renderIndex(ix) {
    let rows = ix.tokens.slice();
    let key = "symbol";
    let dir = 1;
    const filter = $("#index-filter");
    const draw = () => {
      const q = (filter?.value || "").trim().toUpperCase();
      const list = rows
        .filter((t) => !q || t.symbol.toUpperCase().includes(q) || t.name.toUpperCase().includes(q))
        .sort((a, b) => {
          const x = a[key];
          const y = b[key];
          if (typeof x === "number" || typeof y === "number") return ((x ?? -1) - (y ?? -1)) * dir;
          return String(x).localeCompare(String(y)) * dir;
        });
      indexEl.innerHTML = `<div class="tablewrap"><table><thead><tr>
        <th><button data-k="symbol">Token</button></th>
        <th class="num"><button data-k="supplyNum">Supply</button></th>
        <th>Controlled by</th>
        <th class="num"><button data-k="holders">Roles on the token itself</button></th>
        <th>Status</th>
        <th>Contract</th>
      </tr></thead><tbody>${list
        .map(
          (t) => `<tr><td><a href="/exposure/token/?s=${encodeURIComponent(t.symbol)}"><b>${esc(t.symbol)}</b></a> <span class="faint small">${esc(t.name)}</span></td>
          <td class="num mono">${supply(t.totalSupply, t.decimals)}</td>
          <td class="small">Shared beacon roles</td>
          <td class="num mono">${t.holders}</td>
          <td>${t.paused ? '<span class="tag rust">Paused</span>' : '<span class="faint small">Active</span>'}</td>
          <td>${addrLink(t.address)}</td></tr>`,
        )
        .join("")}</tbody></table></div>
        <p class="faint small mono" style="margin-top:12px">${list.length} of ${rows.length} tokens · block ${Number(ix.block).toLocaleString("en-US")} · updated ${ago(ix.updatedAt)}</p>`;
      $$("th button", indexEl).forEach((b) =>
        b.addEventListener("click", () => {
          const k = b.getAttribute("data-k");
          dir = key === k ? -dir : k === "symbol" ? 1 : -1;
          key = k;
          draw();
        }),
      );
    };
    rows = rows.map((t) => ({ ...t, supplyNum: t.totalSupply ? Number(BigInt(t.totalSupply) / 10n ** BigInt(t.decimals)) : null }));
    filter?.addEventListener("input", draw);
    draw();
  }

  if (tokenEl) {
    const s = new URLSearchParams(location.search).get("s") || "";
    if (!s) tokenEl.innerHTML = `<p class="muted">Pick a token from the <a href="/exposure/">index</a>.</p>`;
    else
      api(`/v1/index/${encodeURIComponent(s)}`)
        .then(({ token: t, beacon: b, block, updatedAt }) => {
          document.title = `${t.symbol} admin keys · Merlon`;
          tokenEl.innerHTML = `
            <p class="label">Exposure index · ${esc(t.symbol)}</p>
            <h1 style="margin:18px 0 12px">${esc(t.name)}</h1>
            <p class="lede">Who can change the ${esc(t.symbol)} token on Robinhood Chain, and what kind of key they use.</p>
            <dl class="kv" style="margin-top:36px">
              <dt>Token contract</dt><dd>${addrLink(t.address, true)}</dd>
              <dt>ISIN</dt><dd>${esc(t.isin || "n/a")}</dd>
              <dt>Supply</dt><dd>${supply(t.totalSupply, t.decimals)}</dd>
              <dt>Status</dt><dd>${t.paused ? "Paused" : "Active"}</dd>
              <dt>Upgrade beacon</dt><dd>${addrLink(b.address, true)} <span class="faint">shared with every stock token</span></dd>
              <dt>Code in use</dt><dd>${addrLink(b.implementation, true)}</dd>
            </dl>
            <h2 style="margin:64px 0 20px">Roles on the token contract</h2>
            ${rolesTable(t.roles, "No roles are granted on this token contract itself. Permissions for stock tokens are granted on the shared beacon below.")}
            <h2 style="margin:64px 0 20px">Roles on the shared beacon</h2>
            <p class="muted" style="margin-bottom:20px">A holder of the upgrade role on the beacon can replace the code of this token and every other stock token at once.</p>
            ${rolesTable(b.roles, "No role holders found on the beacon.")}
            <p class="faint small mono" style="margin-top:16px">Block ${Number(block).toLocaleString("en-US")} · updated ${ago(updatedAt)}</p>`;
        })
        .catch((err) => (tokenEl.innerHTML = `<p class="err">${esc(err.message)}. <a href="/exposure/">Back to the index</a>.</p>`));
  }

  // Key changes feed
  const changesEl = $("#changes-table");
  if (changesEl) {
    const EVENT = {
      RoleGranted: ["Granted", "amber", "grant"],
      RoleRevoked: ["Revoked", "core", "revoke"],
      RoleAdminChanged: ["Role admin changed", "amber", "code"],
      OwnershipTransferred: ["Ownership transferred", "amber", "code"],
      Upgraded: ["Code upgraded", "rust", "code"],
      BeaconUpgraded: ["Beacon changed", "rust", "code"],
      AdminChanged: ["Proxy admin changed", "amber", "code"],
    };
    const kindOf = (c) => (c.type === "BeaconUpgraded" && c.linksSharedBeacon ? ["New stock token", "dim", "listing"] : EVENT[c.type] || [c.type, "dim", "code"]);
    const when = (c) =>
      c.time
        ? `<span title="${esc(c.time)}">${esc(new Date(c.time).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }))} UTC</span>`
        : '<span class="faint">time pending</span>';
    const where = (c) => (c.target === "beacon" ? "Shared beacon" : c.target ? `<a href="/exposure/token/?s=${encodeURIComponent(c.target)}">${esc(c.target)}</a>` : addrLink(c.contract));
    const what = (c) => {
      if (c.type === "RoleGranted" || c.type === "RoleRevoked") {
        const now = c.type === "RoleGranted" ? (c.holdsNow ? "" : ' <span class="faint small">no longer holds it</span>') : "";
        const tx = c.holder?.kind === "key" ? ` <span class="faint small">${c.holder.txCount.toLocaleString("en-US")} tx</span>` : "";
        return `<span class="mono">${esc(c.roleName)}</span> → ${addrLink(c.account)}${tx} ${c.holder && c.holdsNow ? verdictTag(c.holder) : ""}${now}<br><span class="faint small">by ${addrLink(c.sender)}</span>`;
      }
      if (c.type === "RoleAdminChanged") return `<span class="mono">${esc(c.roleName)}</span> admin: ${esc(c.previousAdminRole)} → ${esc(c.newAdminRole)}`;
      if (c.type === "Upgraded") return `New code ${addrLink(c.implementation)}`;
      if (c.type === "BeaconUpgraded") return c.linksSharedBeacon ? `Proxy deployed, code from the shared beacon ${addrLink(c.newBeacon)}` : `Pointed at a different beacon ${addrLink(c.newBeacon)}`;
      return `${addrLink(c.from)} → ${addrLink(c.to)}`;
    };
    let all = [];
    let filter = "keys";
    const draw = () => {
      const rows = all.filter((c) => filter === "all" || (filter === "keys" ? kindOf(c)[2] !== "listing" : kindOf(c)[2] === filter));
      changesEl.innerHTML = rows.length
        ? `<div class="tablewrap"><table><thead><tr><th>Time</th><th>Event</th><th>Contract</th><th>Change</th><th>Tx</th></tr></thead><tbody>${rows
            .map((c) => {
              const [label, tone] = kindOf(c);
              return `<tr><td class="small">${when(c)}<br><span class="faint small mono">block ${Number(c.block).toLocaleString("en-US")}</span></td><td><span class="tag ${tone}">${esc(label)}</span></td><td style="white-space:nowrap">${where(c)}</td><td>${what(c)}</td><td style="white-space:nowrap">${txLink(c.tx)}</td></tr>`;
            })
            .join("")}</tbody></table></div>`
        : '<p class="muted">No changes of this kind in the recent history.</p>';
    };
    $$("[data-filter]").forEach((b) =>
      b.addEventListener("click", () => {
        filter = b.getAttribute("data-filter");
        $$("[data-filter]").forEach((x) => x.classList.toggle("on", x === b));
        draw();
      }),
    );
    api("/v1/changes?limit=500")
      .then((feed) => {
        all = feed.changes;
        const meta = $("[data-changes-meta]");
        if (meta) {
          meta.classList.remove("skeleton");
          meta.textContent = `read up to block ${Number(feed.scannedTo).toLocaleString("en-US")} · updated ${ago(feed.updatedAt)}`;
        }
        draw();
      })
      .catch((err) => (changesEl.innerHTML = `<p class="err">${esc(err.message)}</p>`));
  }
})();
