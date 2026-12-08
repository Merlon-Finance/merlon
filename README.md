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
| Withdrawal flow (cancel, instant approve, time lock) | Run end to end on mainnet with a demo vault, see [Demo vault](#demo-vault) |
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

## Demo vault

[`contracts/demo/demo-vault.mjs`](contracts/demo/demo-vault.mjs) creates a vault from the deployed factory on mainnet and runs every withdrawal path. The guardian key was generated in memory for the run and discarded; all ETH went back to the owner. The full log is [`contracts/demo/demo-vault.json`](contracts/demo/demo-vault.json).

Vault: [`0x2079ca53E6D994b928F8018230127BA27eFd0f08`](https://robinhoodchain.blockscout.com/address/0x2079ca53E6D994b928F8018230127BA27eFd0f08), 1 hour delay. Final state: balance 0, withdrawals Cancelled / Executed / Executed, next guardian leaf 2.

| Time (UTC) | Step | Tx | Gas |
| --- | --- | --- | --- |
| 2026-12-08 13:46 | createVault (1 h delay) | [`0xa44e58cb…`](https://robinhoodchain.blockscout.com/tx/0xa44e58cb77131d89c4292727605e7d0ab7565fd7b74c11e87008364f1832932c) | 2,416,456 |
| 2026-12-08 13:46 | deposit 0.0002 ETH | [`0xc6250229…`](https://robinhoodchain.blockscout.com/tx/0xc625022994a6828049aff7d83c94bb4b4c6d9bcca21052fe707c85f65d9e27df) | 22,479 |
| 2026-12-08 13:46 | withdrawal 0 requested by owner | [`0x423a62db…`](https://robinhoodchain.blockscout.com/tx/0x423a62db6ae705eddc8306612a86eda9e8a29628ad2c6d9f1c331151560ca8e7) | 116,184 |
| 2026-12-08 13:46 | withdrawal 0 cancelled by the second key | [`0x19367ae0…`](https://robinhoodchain.blockscout.com/tx/0x19367ae0a911646407c2829ef8f5f4c8e485ff7cb86c3279bcca924a17260eeb) | 617,471 |
| 2026-12-08 13:46 | withdrawal 1 requested by owner | [`0x3ad048f4…`](https://robinhoodchain.blockscout.com/tx/0x3ad048f424ab68d4d2ed850c5217c50bbca76d1af3d49193ca9cd21a87d6854b) | 99,084 |
| 2026-12-08 13:46 | withdrawal 1 approved by the second key, executed at once | [`0x4736f41f…`](https://robinhoodchain.blockscout.com/tx/0x4736f41f23e375eaa9a36ae87110c4dd4e95e1621ae653fca350cff5801d0abc) | 703,203 |
| 2026-12-08 13:46 | withdrawal 2 requested by owner, no second key | [`0xc3d8312c…`](https://robinhoodchain.blockscout.com/tx/0xc3d8312c25976f41da5852f5345bc31bd3c5f0481be2ad392d3c484017438475) | 99,084 |
| 2026-12-08 13:46 | early executeWithdrawal(2): reverted TooEarly (eth_call, no tx) | | |
| 2026-12-08 14:46 | withdrawal 2 executed after the 1 h delay | [`0xb56e9566…`](https://robinhoodchain.blockscout.com/tx/0xb56e9566677fb9ec7a9cffcad55e84ad58114ef562f9cffe21b50db1b802df93) | 54,015 |

Run it yourself with `node contracts/demo/demo-vault.mjs --local` (local hardhat node, time warped) or without `--local` on mainnet.

## Repository layout

```
contracts/   MerlonVault.sol (XMSS library, vault, factory), build script, tests
  xmss/      JavaScript XMSS signer and verifier used by the tests
  ref/       harness and vectors for cross-checking against the official C reference
  demo/      mainnet demo vault script and its transaction log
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
