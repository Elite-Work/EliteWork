# Testnet setup with deterministic wallet fixtures

This guide sets up a working Stellar testnet environment for the escrow
contract, the backend and the web app, using a fixed set of fixture wallets.

The wallets are deterministic. They all come from one published seed, so
every contributor who follows this guide gets the **same addresses**, and you
get them back after a testnet reset. Docs, seed data and bug reports can refer
to "the buyer fixture" and everyone means the same account.

> **Testnet only.** The seed is in this file, so anyone can derive these keys.
> Never fund them on mainnet, and never import them into a wallet that holds
> real funds.

For a local standalone network instead of testnet, see
[contract-deployment-local-network.md](./contract-deployment-local-network.md).

## Prerequisites

- Node.js 22 and pnpm (the versions CI uses in `.github/workflows/ci.yml`).
- Rust stable with the `wasm32-unknown-unknown` target, the same target CI
  builds the contract for:
  ```bash
  rustup target add wasm32-unknown-unknown
  ```
- The [Stellar CLI](https://developers.stellar.org/docs/tools/cli/stellar-cli)
  (`stellar`). The commands below were written against stellar-cli v30.1.0.
  `scripts/deploy-contract-local.sh` still calls the older `soroban` binary,
  so this guide uses `stellar` commands directly instead of that script.
- The Freighter browser extension, switched to **Testnet**, if you want to
  use the web app as one of the fixtures.

Set the network once for your shell so you don't have to pass `--network` on
every command (`stellar` reads `STELLAR_NETWORK`):

```bash
export STELLAR_NETWORK=testnet
```

## 1. Create the fixture wallets

All fixtures are derived from one seed with a different SEP-5 `--hd-path`
each:

```bash
SEED="amana-testnet-fixtures-seed-v001"   # exactly 32 characters, see below

for pair in admin:0 treasury:1 issuer:2 buyer:3 seller:4 mediator:5; do
  name="amana-${pair%%:*}"
  path="${pair##*:}"
  stellar keys generate "$name" --seed "$SEED" --hd-path "$path" --as-secret --fund
done
```

- `--seed` is used as BIP-39 entropy, so it must be 16, 20, 24, 28 or 32
  bytes long. The fixture seed is 32 characters. Changing even one character
  gives completely different wallets.
- `--as-secret` stores the key derived at that `--hd-path`. That keeps each
  identity on its own path on older CLI versions too, which don't save the
  path with the identity.
- `--fund` asks Friendbot for testnet XLM.

You should get exactly these addresses:

| Identity | `--hd-path` | Address | Used as |
|---|---|---|---|
| `amana-admin` | 0 | `GDJX7ACWH5UBDHRGNILTNWZEMZXTGMIH6EGJOJWM6XBJBHZZD57MKAIJ` | Contract admin; backend `ADMIN_STELLAR_PUBKEYS`; frontend `NEXT_PUBLIC_ADMIN_WALLETS` |
| `amana-treasury` | 1 | `GAWEUETQYHKZ5PCZ2E7IIM2QAF7HOC3Y54J4GYZWTETC3OU2CVIO6QHJ` | Receives the platform fee |
| `amana-issuer` | 2 | `GADTQYCZ36KRKAKI44EQH4DUPTAXAEZH4USPJZSN6AQYNT724UKODTJ6` | Issues the test settlement token |
| `amana-buyer` | 3 | `GCG2GLXRGGB53TOWHHIE4WXJXNORN4QM4XZ6I77S3JGBBGEA3APFNCLE` | Buyer in trades |
| `amana-seller` | 4 | `GCBVDS7HJW7KLGYBUF2B7U6KXQ27LPOY5AMYVZYU475V5XA7VHDOX24U` | Seller in trades |
| `amana-mediator` | 5 | `GCAMRJFKHDLQ2QHQ5TWV4CESWN7XTY4A6IWCLBMZLZV6JDDHWIUDWLXB` | Registered mediator |

Check what you got:

```bash
stellar keys address amana-buyer
```

If an address doesn't match the table, see
[Troubleshooting](#troubleshooting) before going on.

## 2. Create a test settlement token

The contract settles every trade in the token passed to `initialize` as
`cngn_contract`. On testnet, use a token the fixtures control: a classic
asset `TNGN` issued by `amana-issuer`, wrapped in its Stellar Asset Contract
(SAC).

```bash
# Wrap the asset in a SAC and save its contract ID under the alias "tngn"
stellar contract asset deploy --asset TNGN:amana-issuer --source amana-issuer --alias tngn

# The SAC ID only depends on the asset and the network, so this prints the
# same ID every time
stellar contract id asset --asset TNGN:amana-issuer
```

Accounts need a trustline before they can hold `TNGN`. The buyer pays into
escrow, and the seller and treasury get paid out of it:

```bash
for who in buyer seller treasury; do
  stellar tx new change-trust --source "amana-$who" --line TNGN:amana-issuer
done
```

Give the buyer some tokens to trade with. Amounts are in stroops (7
decimals), so this is 10,000 TNGN:

```bash
stellar tx new payment --source amana-issuer --destination amana-buyer \
  --asset TNGN:amana-issuer --amount 100000000000
```

## 3. Build, deploy and initialise the escrow

Build the WASM the same way CI does:

```bash
cd contracts/amana_escrow
cargo build --target wasm32-unknown-unknown --features wasm --release
```

Deploy it, then initialise it. `initialize` calls `admin.require_auth()`, so
the admin fixture must be the source:

```bash
stellar contract deploy \
  --wasm target/wasm32-unknown-unknown/release/amana_escrow.wasm \
  --source amana-admin --alias amana-escrow

TNGN_ID=$(stellar contract id asset --asset TNGN:amana-issuer)

stellar contract invoke --id amana-escrow --source amana-admin -- initialize \
  --admin amana-admin \
  --cngn_contract "$TNGN_ID" \
  --treasury amana-treasury \
  --fee_bps 100 \
  --source_token "$TNGN_ID"
```

`--fee_bps 100` is the 1% platform fee. The contract rejects anything above
`10000`.

Register the mediator fixture (admin only):

```bash
stellar contract invoke --id amana-escrow --source amana-admin -- add_mediator \
  --mediator_address amana-mediator
```

Write down the escrow contract ID for the app config:

```bash
stellar contract alias show amana-escrow
```

## 4. Point the apps at testnet

**Backend** (`backend/.env`, copied from `.env.example`):

```bash
STELLAR_NETWORK=testnet
STELLAR_RPC_URL=https://soroban-testnet.stellar.org
AMANA_ESCROW_CONTRACT_ID=<escrow contract ID from step 3>
USDC_CONTRACT_ID=<TNGN SAC ID from step 2>
ADMIN_STELLAR_PUBKEYS=GDJX7ACWH5UBDHRGNILTNWZEMZXTGMIH6EGJOJWM6XBJBHZZD57MKAIJ
```

`AMANA_ESCROW_CONTRACT_ID` and `USDC_CONTRACT_ID` are both required by
`backend/src/config/env.ts`. `USDC_CONTRACT_ID` holds the settlement token,
whatever its symbol. `backend/src/config/assets.ts` also falls back to it for
cNGN when `CNGN_CONTRACT_ID` is unset.

**Frontend** (`frontend/.env.local`, copied from `.env.example`):

```bash
NEXT_PUBLIC_STELLAR_NETWORK=testnet
NEXT_PUBLIC_CONTRACT_ID=<escrow contract ID from step 3>
NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_ADMIN_WALLETS=GDJX7ACWH5UBDHRGNILTNWZEMZXTGMIH6EGJOJWM6XBJBHZZD57MKAIJ
```

**Mobile** (`mobile/.env.local`): `EXPO_PUBLIC_STELLAR_NETWORK=testnet` is
already the default in `mobile/.env.example`.

Then start the stacks as described in the README's
[Local Environments](../README.md#-local-environments-folder-based) section.

To act as a fixture in the web app, import its secret into Freighter (on
Testnet, ideally in a separate browser profile):

```bash
stellar keys secret amana-buyer
```

The web app signs in by asking the wallet to sign a one-time challenge from
`POST /auth/challenge`. The challenge expires after 5 minutes, and five failed
signature checks lock that wallet out of sign-in for 15 minutes.

## 5. Check it works

```bash
# Contract is initialised and not paused
stellar contract invoke --id amana-escrow --source amana-buyer -- is_paused

# Buyer holds the test token (in stroops)
stellar contract invoke --id tngn --source amana-buyer -- balance --id amana-buyer

# Mediator is registered
stellar contract invoke --id amana-escrow --source amana-buyer -- is_mediator \
  --address amana-mediator
```

The nightly testnet suite in
[`frontend/tests/e2e/testnet-lifecycle.spec.ts`](../frontend/tests/e2e/testnet-lifecycle.spec.ts)
runs only when `E2E_MODE=testnet` is set. It reads `STELLAR_RPC_URL` and
`STELLAR_HORIZON_URL` (both default to the public testnet endpoints). See
[nightly-e2e-lifecycle.md](./runbooks/nightly-e2e-lifecycle.md).

## After a testnet reset

Stellar testnet is wiped from time to time. Everything on chain is gone:
accounts, trustlines, the token and the escrow. Your local identities and
their addresses are not affected. To rebuild:

1. Fund the fixtures again: `stellar keys fund amana-<name>` for each.
2. Repeat step 2. The `TNGN` SAC ID comes back the same.
3. Repeat step 3. The **escrow contract ID changes**, so update
   `AMANA_ESCROW_CONTRACT_ID` and `NEXT_PUBLIC_CONTRACT_ID`.
4. Clear any local database rows that point at the old escrow's trades.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Addresses don't match the table | Seed not exactly `amana-testnet-fixtures-seed-v001`, wrong `--hd-path`, or `--as-secret` left out on an older CLI | Re-run step 1 with `--overwrite` added |
| `stellar keys generate` errors on the seed | Seed is not 16, 20, 24, 28 or 32 bytes | Use the fixture seed exactly as written |
| "identity already exists" | You ran step 1 before | Add `--overwrite`, or skip to `stellar keys fund` |
| "Unable to fund account" | Friendbot is rate-limiting, or the account is already funded | Check `https://horizon-testnet.stellar.org/accounts/<address>`. If it exists, carry on; otherwise wait and run `stellar keys fund amana-<name>` |
| Payment fails with `op_no_trust` | The receiver has no `TNGN` trustline | Run the `change-trust` step for that fixture |
| `initialize` fails with an auth error | Source account isn't the `--admin` you passed | Use `--source amana-admin` with `--admin amana-admin` |
| `initialize` panics with `AlreadyInitialized` | That contract was already initialised | Deploy a fresh contract (step 3) or keep using the existing one |
| `fee_bps must not exceed 10000` | Fee above 100% | Use a value from 0 to 10000 |
| Backend exits on start-up with a config error | `AMANA_ESCROW_CONTRACT_ID` or `USDC_CONTRACT_ID` missing | Set both (step 4) |
| Web sign-in says the challenge expired | More than 5 minutes between challenge and signature | Start sign-in again |
| Freighter signs for the wrong network | Freighter is set to Public | Switch Freighter to Testnet |
