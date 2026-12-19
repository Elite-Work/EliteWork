# Runbook: Compromised participant credentials

Use this runbook when a buyer's or seller's credentials may be in someone
else's hands: a stolen or lost phone, a leaked session token, a wallet seed
phrase typed into a phishing site, or a leaked webhook secret.

It sits under the general [incident-response.md](./incident-response.md)
process (roles, channel, tracking issue, postmortem). This page covers what
is specific to participant credentials.

**Not covered here:**

- A compromised **mediator**: treat as threat TH-P-01 in
  [threat-model.md](../threat-model.md). Remove them from the contract's
  mediator registry with `remove_mediator` (admin only), then follow this
  runbook for their sessions.
- A compromised **admin** key or backend secret: P0, see
  [admin-secret-rotation.md](../admin-secret-rotation.md) and threat
  TH-P-02.

## What a participant credential is

| Credential | Where it lives | What an attacker can do with it | What we can do |
|---|---|---|---|
| **Session token** (JWT) | Web: `sessionStorage`. Mobile: `expo-secure-store` (`amana_token`). Lifetime `JWT_EXPIRES_IN`, default 86400 s (24 h) | Call the API as that wallet until it expires: read their trades, register webhooks, start actions that still need a wallet signature | Revoke every session for the wallet at once (step 2) |
| **Wallet secret key or seed phrase** | In the participant's wallet (Freighter, Albedo, or the mobile wallet). We never hold it | Sign anything on chain as that address, directly against the contract and the token, without going through our API. Move the wallet's balance | We **cannot** rotate it. We can contain the damage around open trades (step 4) |
| **Webhook secret** | Given to the participant when they registered a webhook (`POST /webhooks`) | Forge deliveries that look like ours to the participant's endpoint | Delete the webhook; the participant registers a new one with a new secret |
| **Encrypted key from `POST /stellar/account/create`** | Returned to the client as `encryptedSecretKey`, encrypted with a backend key | Nothing on its own. If the backend encryption key also leaked, every such key is exposed | That's a platform secret compromise: go to [admin-secret-rotation.md](../admin-secret-rotation.md) |

The important line is the second one. **Revoking sessions does not stop
someone who has the wallet key.** On chain, a trade stores the buyer's and
seller's addresses, and the platform cannot change them. Containment for open
trades is about where the money in escrow will go.

## Prerequisites

- Someone with admin authority (a wallet in `ADMIN_STELLAR_PUBKEYS`) and an
  admin JWT, for the API calls below.
- The participant's wallet address (`G...`). Get it from the report, never
  from a link or file the reporter was sent.
- Access to the backend logs and the admin audit history.

## Severity

Use the levels in [incident-response.md](./incident-response.md#severity-levels):

| Situation | Severity |
|---|---|
| Session token or device only, and the participant has no funded trades | P2 |
| Wallet key compromised, and the participant has open trades in `Funded` or `Delivered` | P1: escrowed funds may go somewhere the owner doesn't control |
| Several participants at once, or signs of a shared cause (phishing campaign, a leak on our side) | P0 |

When unsure, go one level higher.

## Standard path

### 1. Acknowledge and verify

1. Open the incident channel and tracking issue as described in
   [incident-response.md](./incident-response.md#incident-channel--ticket-conventions).
2. Confirm the report comes from the participant. Use a contact method
   already on file, not one given in the report.
3. Write down which credential is affected (table above), when it may have
   leaked, and the wallet address. Never paste secrets, seed phrases or
   tokens into the channel or the issue.

### 2. Revoke every session for the wallet

Do this for **every** case, including a wallet-key compromise:

```bash
curl -X POST https://<host>/api/admin/sessions/revoke-all \
  -H "Authorization: Bearer <admin-jwt>" \
  -H "Content-Type: application/json" \
  -d '{"walletAddress": "<G...>", "reason": "<incident slug>: participant credential compromise"}'
```

This bumps the wallet's token generation in Redis (`token_version:<wallet>`),
so every JWT issued before the call is rejected straight away, whatever its
expiry. The response includes the new `tokenVersion`, and the call is audited
as `REVOKE_ALL_SESSIONS` with your reason.

Check it took effect: a request with one of the old tokens must now get
`401 Unauthorized: token has been revoked`. Revocation lives in Redis, and
the auth service fails closed with `503` when Redis is down. If Redis is
unavailable or was flushed during the incident, repeat this step once it's
back.

A new sign-in still works for whoever holds the **wallet key**, because
signing in only needs a signature over a fresh challenge. Revocation only
locks out someone who has a token. For a key compromise, keep going.

### 3. Close other doors

- **Webhooks:** list the participant's webhooks and delete any they didn't
  create, or all of them if the secret may have leaked (see
  [api/webhooks.md](../api/webhooks.md#delete-a-webhook)). The participant
  registers new ones afterwards, which gives them new secrets.
- **Lost or stolen phone:** the mobile session token is in secure storage on
  that device. Step 2 has already made it useless. Tell the participant to
  remove the wallet from the device if they get it back.
- **Sign-in attempts:** in the logs, check for verify failures on the
  wallet. After 5 failed signatures the wallet is locked out of sign-in for
  15 minutes; repeated lockouts mean someone is trying.

### 4. Wallet key compromised: protect open trades

Skip this step if only a session token or webhook secret leaked.

**Freeze first.** The contract's `freeze_trade` (admin only) blocks deposit,
release and clawback on one trade without touching any other trade. It does
not block `confirm_delivery` or `initiate_dispute`. Freeze every open trade
the participant is on, then decide what happens to each one:

```bash
export STELLAR_NETWORK=mainnet   # or testnet
stellar contract invoke --id "$AMANA_ESCROW_CONTRACT_ID" \
  --network "$STELLAR_NETWORK" --source-account "$ADMIN" \
  -- freeze_trade --trade_id <trade-id>
```

`$ADMIN` is the identity holding the contract admin key. The call emits a
`TradeFrozenEvent`. `unfreeze_trade` undoes it. No backend route wraps these
calls today.

Then go through the trades by status. What matters is which side the
participant is on and where the money would go next:

| Participant is | Trade status | Risk | Action |
|---|---|---|---|
| Buyer | `Created` | Low: nothing in escrow yet | Tell the participant not to fund it from this wallet |
| Buyer | `Funded` | The attacker can call `confirm_delivery` and then `release_funds` (both take the buyer's signature). The money goes to the seller, not the attacker | The freeze stops the release. Raise a dispute while the trade is still `Funded` if the delivery is in doubt |
| Seller | `Funded` | On release, the net amount goes to the **seller address**, which the attacker now controls | Keep it frozen. Resolve through a dispute, or unfreeze and claw back to a new wallet the verified seller controls (see below) |
| Seller | `Delivered` | Same as above, and neither dispute nor clawback is allowed in this state | Keep it frozen and escalate to the incident commander, who decides with both parties how the trade is settled |
| Either | `Disputed` | The mediator's resolution pays out to the stored addresses | Tell the assigned mediator before they resolve. If the seller's address is compromised, use the clawback route instead |
| Either | `Completed` or `Cancelled` | Money already moved | Nothing to do on chain; record it for the postmortem |

**Clawback** (`admin_clawback(trade_id, clawback_amount, destination)`)
only works on `Funded` or `Disputed` trades, needs clawbacks enabled on the
contract, and is blocked while the trade is frozen. It is irreversible. Use
it only with the incident commander's sign-off, after the participant has
proved control of the new wallet (for example by signing a challenge from
it), and follow the preview and approval steps in
[emergency-clawback.md](./emergency-clawback.md). The API and CLI clawback
tools described there don't take a destination, so check where they send
the funds before using them for this.

**Pausing the whole contract** (`POST /api/admin/contract/pause`, or the
guardian-only `pause` on chain) stops every trade, not just this
participant's. Only use it if step 1 points to a shared cause and funds are
moving (P0).

### 5. Recover the participant

1. The participant creates a **new wallet** with a new seed phrase, on a
   device they trust, and moves any remaining balance out of the old one.
   The new wallet needs a trustline for the settlement asset before it can
   receive anything.
2. They sign in with the new wallet. It's a new identity to the platform:
   trades, reputation and webhooks on the old address don't move over
   automatically.
3. Open trades on the old address stay frozen until each one is settled
   through step 4 (dispute or clawback) or cancelled. New trades use the new
   address only.
4. Write the old address in the tracking issue so support recognises it if
   it shows up again.

## Failure and recovery cases

| Case | What to do |
|---|---|
| `revoke-all` returns `400` | The body needs `walletAddress` as a valid Stellar public key (`G...`, 56 characters) |
| `revoke-all` returns `500` or `503` | Usually Redis. Check [redis-maintenance.md](./redis-maintenance.md), then retry. Until it succeeds, treat old tokens as live |
| Old token still works after revoke | Check the wallet address in the call (the API compares it in lower case), then check that `token_version:<wallet>` exists in Redis. If Redis lost keys, run step 2 again |
| The participant can't prove who they are | Do steps 2 and 3 anyway: they only lock things out. Don't do clawbacks or move funds until identity is confirmed |
| The attacker already released funds to the seller | It's on chain and final. Record the transaction hashes; any recovery is between the parties, through the dispute and support process |
| Clawback fails with a frozen-trade error | Clawback is blocked on frozen trades: call `unfreeze_trade` first, then claw back straight away |
| Clawback fails or times out | Follow the failure handling in [emergency-clawback.md](./emergency-clawback.md) and [admin-tx-failure-alerting.md](../admin-tx-failure-alerting.md). Don't retry blindly: check the trade's on-chain state first |
| Many reports at once | Escalate to P0. Look for the common cause (phishing domain, a malicious build, a leak in our logs) before handling accounts one by one |

## After the incident

- Close out per [incident-response.md](./incident-response.md#stand-down-criteria).
- For P0 and P1, write the postmortem with the
  [postmortem template](./postmortem-template.md). Include which credential
  leaked, how, how long it was usable, and which trades were touched.
- If the cause was on our side (a token in logs, a missing revocation, a
  confusing sign-in prompt), open follow-up issues with owners.
- Remind the participant: we will never ask for a seed phrase or secret key,
  and sign-in only ever asks the wallet to sign a challenge.
