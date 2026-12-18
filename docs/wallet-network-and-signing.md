# Wallet Network Selection and Transaction Signing

How to point the wallet, the clients and the backend at the same Stellar
network, sign a trade transaction, and recover when signing or submission fails.

The backend never holds a user's key. It returns an **unsigned XDR**, the wallet
signs it, and the client submits it (see
[escrow-lifecycle.md](./escrow-lifecycle.md)). A signature is only valid for one
network passphrase, so all three parties must agree on the network.

Owning stack docs: [frontend README](../frontend/README.md),
[wallet connection states](../frontend/docs/wallet-states.md),
[mobile README](../mobile/README.md), [backend guide](./backend.md) and the
[Stellar endpoints](./api/stellar.md).

## Prerequisites

- The backend and the client you are using are set up as described in the
  [README](../README.md#-local-environments-folder-based).
- The [Freighter](https://www.freighter.app/) browser extension is installed and
  unlocked. The web app signs through Freighter only; Albedo is named in the
  README and `.env.example`, but no signing code uses it yet.
- The wallet account exists and is funded on the chosen network. On testnet,
  fund it from [Friendbot](https://friendbot.stellar.org).
- You know which network the escrow contract ID belongs to. Contract IDs are not
  shared between testnet and mainnet.

Use testnet for development. Never test recovery steps with mainnet funds.

## Step 1: Configure one network everywhere

The stacks spell the network differently. Use the values in this table:

| Stack | Variable | Testnet | Mainnet |
|---|---|---|---|
| Backend | `STELLAR_NETWORK` | `testnet` | `mainnet` (not `public`) |
| Backend | `STELLAR_NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` | `Public Global Stellar Network ; September 2015` |
| Backend | `STELLAR_RPC_URL` | `https://soroban-testnet.stellar.org` | Your mainnet RPC provider |
| Web | `NEXT_PUBLIC_STELLAR_NETWORK` | `Test SDF Network ; September 2015` | See the limitation below |
| Web | `NEXT_PUBLIC_STELLAR_RPC_URL` and `NEXT_PUBLIC_RPC_URL` | Same RPC as the backend | Same RPC as the backend |
| Mobile | `EXPO_PUBLIC_STELLAR_NETWORK` | `testnet` | `public` |
| Mobile | `EXPO_PUBLIC_STELLAR_RPC_URL` | Optional | Optional |

The contract ID must also match: `AMANA_ESCROW_CONTRACT_ID` on the backend and
`NEXT_PUBLIC_CONTRACT_ID` on the web.

For a local testnet web client, `frontend/.env.local` should contain:

```env
NEXT_PUBLIC_STELLAR_NETWORK="Test SDF Network ; September 2015"
NEXT_PUBLIC_STELLAR_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_RPC_URL=https://soroban-testnet.stellar.org
```

`frontend/.env.example` ships the short name `testnet`. Replace it: the trade
pages pass this value to Freighter as the passphrase without translating it
([`env.ts`](../frontend/src/lib/api/env.ts)).

> **Known limitation (web on mainnet).** The trade and vault pages need the full
> passphrase in `NEXT_PUBLIC_STELLAR_NETWORK`, but the mediator panel only
> selects mainnet when the value is exactly `public`. No single value works for
> both, so do not sign on mainnet from a web build until this is fixed in code.

`NEXT_PUBLIC_*` values are fixed at build time. Restart `pnpm dev`, or rebuild a
deployed frontend, after changing them. Restart Expo after changing
`EXPO_PUBLIC_*` values, and restart the backend after changing its `.env`.

## Step 2: Select the network in Freighter

1. Open Freighter and unlock it.
2. Use the network selector to choose **Test Net** or **Main Net**, matching
   Step 1.
3. Check that the selected account is the one that will sign. Buyer, seller and
   mediator actions each need that party's own address.
4. Reload the web app and connect the wallet.

The web app does not warn about a wrong network yet: the `wrong-network` state
exists but is not wired into a page (see
[integration status](../frontend/docs/wallet-states.md#integration-status)).
Check the network yourself before every signature.

## Step 3: Verify before signing

Confirm that the RPC serves the expected passphrase:

```bash
curl -s https://soroban-testnet.stellar.org \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getNetwork"}'
```

Confirm what the backend is using. `details.stellarNetwork` should be the network
you chose:

```bash
curl -s http://localhost:4000/health | jq '.details.stellarNetwork'
```

## Step 4: Sign and submit

1. Start the action in the app. The backend builds the transaction against the
   account's current sequence number.
2. In the Freighter prompt, check the network, the account and the operation.
   Reject the prompt if any of them is wrong.
3. Approve promptly, because the transaction has an expiry:

   | Transaction | Time to sign and submit |
   |---|---|
   | Confirm delivery, release funds, open a dispute | 30 seconds |
   | Other backend-built transactions, such as create and deposit | 5 minutes |
   | Mediator ruling from the web panel | 3 minutes |

4. Know who submits it:

   | Surface | After you sign |
   |---|---|
   | Web: create trade, vault manifest, mediator panel | The app submits to the RPC |
   | Web: deposit, confirm and release on the trade page | **Signed only.** The app does not submit it |
   | Mobile: admin contract screen | The app submits to the RPC |

   For signed-only actions, follow
   [Submit outside the app](#submit-outside-the-app).

## Step 5: Confirm the result

A signature, or a hash shown in the app, does not prove success. The web create
and manifest flows display a hash without checking the RPC `status` field, so
look the hash up:

```bash
curl -s http://localhost:4000/api/v1/stellar/tx/<hash>/status
```

- `success`: the ledger accepted it. The trade status updates once the backend
  has ingested the event.
- `404` with `pending`: not visible yet. Keep polling; do not sign again until the
  expiry in Step 4 has passed. A transaction that is still missing a minute after
  it expired never landed, so it is safe to request a new one.
- Anything else: read `resultCodes` and use the table below.

See [transaction status](./api/stellar.md#transaction-status) for the response.

## Recovery

**Before any retry, find out whether the first attempt landed.** Check the hash
and the trade status. Signing a second transaction while the first is pending can
repeat the action.

| Symptom | Likely cause | What to do |
|---|---|---|
| Freighter not detected | Extension missing, disabled or blocked | Install or enable it, allow it for the site (Brave shields can block it), then reload |
| No address, or the prompt never opens | Wallet is locked, or the popup is hidden | Unlock Freighter, look for the popup behind other windows, reload and reconnect |
| Request declined (`USER_REJECTED` on mobile) | The prompt was dismissed | Nothing was submitted. Start the action again |
| Network mismatch warning in Freighter | Wallet and app disagree | Reject it, repeat Steps 1 and 2, then request a new transaction |
| `txBadAuth` | Signed for another network or by the wrong account | Correct the passphrase or account, then request a new transaction |
| `txTooLate` | The signing window expired | Request a new transaction and approve it promptly |
| `txBadSeq` | Another transaction from the account landed first | Wait for it to settle, then request a new transaction |
| `txInsufficientBalance` or `txInsufficientFee` | Not enough XLM, or a congested network | Fund the account, or check [fee stats](./api/stellar.md#fee-stats), then request a new transaction |
| `txNoAccount`, or account not found | The account is not funded on this network | Fund it on the selected network |
| Contract not found, or simulation fails | The contract ID belongs to another network, or the trade is in the wrong state | Compare the contract IDs, then the trade status |
| `TRY_AGAIN_LATER` | The RPC is busy | Check the hash first, wait, then resubmit the same signed XDR before it expires |
| Submission timed out (`SUBMISSION_FAILED` on mobile) | The outcome is unknown | Look up the transaction in the wallet's history or an explorer before retrying |
| `WALLET_UNAVAILABLE` on mobile | Freighter cannot be reached from the device | Copy the unsigned XDR from the screen and [submit outside the app](#submit-outside-the-app) |

Always request a **new** unsigned XDR rather than editing or re-signing an old
one. The network, sequence number and expiry are part of what was signed. If
creating a trade failed, check the trades list first: the abandoned attempt can
remain as `PENDING_SIGNATURE`, and a retry creates a separate trade record.

### Submit outside the app

Use this on testnet when the app signed but did not submit, or could not reach
the wallet.

1. Request a fresh unsigned XDR with the signing party's token:

   ```bash
   curl -s -X POST http://localhost:4000/api/v1/trades/<trade-id>/deposit \
     -H "Authorization: Bearer $TOKEN" | jq -r '.unsignedXdr'
   ```

   Use `/confirm` or `/release` for those actions. They expire in 30 seconds, so
   have the next step open first.
2. Open [Stellar Lab](https://lab.stellar.org), select the same network, and
   import the XDR on the sign transaction page.
3. Check the source account and operation, sign with the wallet, and submit.
4. Confirm the hash as in [Step 5](#step-5-confirm-the-result).

Never paste a secret key or recovery phrase into the app, an issue or a support
message. Treat the bearer token as a credential too.

### When to escalate

Stop retrying and follow the matching runbook if:

- funds left the wallet but the trade is not `FUNDED`:
  [orphan deposit reconciliation](./runbooks/orphan-deposit-reconciliation.md);
- a path payment is failing:
  [Stellar path payment failure](./runbooks/stellar-path-payment-failure.md);
- many users are affected:
  [incident response](./runbooks/incident-response.md).

Include the network, public address, trade ID, transaction hash, result codes and
time. Do not include signed XDRs that have not expired.
