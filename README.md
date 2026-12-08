# Merlon

Custody for tokenized stocks on Robinhood Chain (chain id 4663).

- **Exposure index:** which keys can mint, pause and upgrade the tokenized stocks on Robinhood Chain, read from the chain. Live at [merlon.finance/exposure](https://merlon.finance/exposure/).
- **Key changes:** every role grant, revoke and code upgrade on the shared beacon and the stock tokens, newest first, each with its transaction. Live at [merlon.finance/changes](https://merlon.finance/changes/).
- **Address check:** paste any address and see whether its public key is already onchain, plus the tokenized stocks it holds. No wallet connection.
- **Vault contract:** a time-locked vault where an offline second key, verified onchain with XMSS (RFC 8391), can cancel a withdrawal before it executes.

Site: [merlon.finance](https://merlon.finance) · X: [@merlonfinance](https://x.com/merlonfinance)

Token: `$MRLNFI` on Robinhood Chain, [`0xbeeac5ba7e418868d69f13eeb9fc50874508cd30`](https://robinhoodchain.blockscout.com/token/0xbeeac5ba7e418868d69f13eeb9fc50874508cd30), launched on [Pons](https://ponsfamily.com/launchpad/0xbeeac5ba7e418868d69f13eeb9fc50874508cd30).

## Status

| Part | State |
| --- | --- |
| `MerlonVaultFactory` / `MerlonVault` | Deployed on Robinhood Chain, source verified on Sourcify. **Not audited.** |
| Exposure index, key changes feed and address check | Live at merlon.finance, served by the worker in `worker/` |
| Vault creation on the site, second-key signer app | In development |

## Deployed contract

- Factory: [`0x370c0b63beb7e865e24ae506361e844ce81d6cf6`](https://robinhoodchain.blockscout.com/address/0x370c0b63beb7e865e24ae506361e844ce81d6cf6)
- Deploy tx: [`0xae1d91f4…`](https://robinhoodchain.blockscout.com/tx/0xae1d91f40e4428f5ee2eed257d3751844a04876faeb4ce226aa641353f761281)
- Sourcify: [repo.sourcify.dev/4663/0x370c0b63beb7e865e24ae506361e844ce81d6cf6](https://repo.sourcify.dev/4663/0x370c0b63beb7e865e24ae506361e844ce81d6cf6)
- Compiler: solc 0.8.24, optimizer 200 runs, viaIR, EVM version cancun

`contracts/MerlonVault.sol` is the exact single-file source that Sourcify matched.

## How the vault works

Each vault has two keys:

- **Owner**: a normal Ethereum wallet (ECDSA).
- **Guardian**: an XMSS-SHA2_10_256 key held offline. It has 1024 one-time leaves; leaves must be used in increasing order, and leaf 1023 is reserved for rotating the guardian.

| Action | Who | Delay |
| --- | --- | --- |
| Request a withdrawal | Owner | Waits the delay (default 24 h, bounds 1 h to 30 days) |
| Cancel a pending withdrawal | Guardian | Instant |
| Approve a withdrawal immediately | Owner + guardian | Instant |
| Propose a new guardian | Owner | Waits the delay |
| Rotate guardian | Guardian (leaf 1023) | Instant |
| Propose a new owner | Guardian | Waits the delay, owner can cancel |
| Replace owner now, change delay | Owner + guardian | Instant |
| Increase delay | Owner | Waits the delay |

Guardian signatures cover `keccak256(abi.encode(keccak256("MerlonVault.v1"), chainid, vault, guardianRoot, action, a, b))`. Changing the owner bumps an epoch, so withdrawals requested by the old owner can no longer execute.

XMSS verification runs in Solidity using the SHA-256 precompile (address `0x02`), about 603k gas per signature (2500 bytes).

## Repository layout

```
contracts/   MerlonVault.sol (XMSS library, vault, factory), build script, tests
  xmss/      JavaScript XMSS signer and verifier used by the tests
  ref/       harness and vectors for cross-checking against the official C reference
worker/      Cloudflare Worker: /v1 API, scheduled index scans, serves site/
             local-check.mjs / local-serve.mjs run it in Node with an in-memory KV
site-src/    site generator (node site-src/build.mjs writes site/)
site/        the static site as deployed
indexer/     local backfill and catch-up scripts for the role event history
```

## Verify it yourself

```sh
cd contracts
npm install
npm run build          # compiles MerlonVault.sol with solc 0.8.24
npm test               # local hardhat node, 19 tests
npm run mainnet-check  # runs the XMSS verifier on Robinhood Chain mainnet via eth_call with a code override, no gas
```

Cross-checking against the C reference (optional):

```sh
cd contracts/ref
git clone https://github.com/XMSS/xmss-reference
# build vec.c with any C compiler, for example zig:
zig cc -O2 -Ishim -o vec.exe vec.c shim/sha256.c shim/randombytes.c \
  xmss-reference/{params,hash,fips202,hash_address,wots,xmss,xmss_core,xmss_commons,utils}.c
cd .. && npm run cross-check
```

`ref/cross-check.mjs` checks both directions: signatures from the C reference verify in JavaScript, and JavaScript signatures pass the C reference verifier; tampered signatures fail in both. It writes `test/vectors.json`, which the Solidity tests replay.

## API

```sh
curl -s https://merlon.finance/v1/index
curl -s https://merlon.finance/v1/index/TSLA
curl -s "https://merlon.finance/v1/changes?limit=10&target=beacon"
curl -s https://merlon.finance/v1/address/0x…
curl -s https://merlon.finance/v1/vault
```

## Security

The contracts are not audited. Do not put funds you cannot afford to lose into a vault. Report vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/Merlon-Finance/merlon/security/advisories/new), not in public issues.

## License

MIT
