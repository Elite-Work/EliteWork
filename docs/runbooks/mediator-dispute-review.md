# Runbook: Mediator Dispute Review and Quorum Decisions

How a mediator takes a dispute from "opened" to "settled", and how an operator
recovers one that gets stuck. The reasoning behind the quorum design lives in
[mediator-quorum.md](../mediator-quorum.md); this page covers the procedure.

**The contract decides.** The backend and dashboard mirror it. When they
disagree with the chain, act on the chain.

## Prerequisites

| Requirement | How to check |
| :--- | :--- |
| Wallet is in the on-chain mediator registry | `is_mediator` returns `true` (below) |
| Same wallet is in the backend's `ADMIN_STELLAR_PUBKEYS` | `GET /disputes` returns `200`, not `403` |
| Same wallet is in the frontend's `NEXT_PUBLIC_MEDIATOR_WALLETS` | The mediator panel shows the wallet as authorized |
| [Stellar CLI](https://developers.stellar.org/docs/tools/cli) with the mediator key as a local alias | `stellar keys ls` |
| You are not connected to either party | Recuse yourself if you are; a vote cannot be changed |

The three lists are independent, so adding a mediator to one does not add them
to the others. `ADMIN_STELLAR_PUBKEYS` also grants access to the admin API, so
treat a change to it as an admin grant.

The commands below use these variables:

```bash
export AMANA_ESCROW_CONTRACT_ID=<contract id>
export STELLAR_NETWORK=testnet        # or mainnet
export MEDIATOR=<local key alias>
export MEDIATOR_ADDRESS=<mediator G... address>
export API=http://localhost:4000      # backend base URL
export TOKEN=<bearer token>           # see docs/api/overview.md#authentication
export TRADE_ID=<on-chain trade id>

read_contract() {
  stellar contract invoke --id "$AMANA_ESCROW_CONTRACT_ID" \
    --network "$STELLAR_NETWORK" --source-account "$MEDIATOR" --send=no -- "$@"
}

read_contract is_mediator --address "$MEDIATOR_ADDRESS"
```

## Workflow

### 1. Pick up the dispute

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$API/disputes?status=OPEN" | jq '.items'

curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"status":"UNDER_REVIEW"}' "$API/disputes/$TRADE_ID/transition"
```

`UNDER_REVIEW` is an off-chain marker that tells other mediators the case is
active. It does not lock the case or start the vote window.

### 2. Confirm the on-chain state

```bash
read_contract get_trade --trade_id "$TRADE_ID"
read_contract get_dispute_record --trade_id "$TRADE_ID"
```

The trade must be `Disputed`. If it is not, stop and go to
[Failure and recovery](#failure-and-recovery).

### 3. Review the evidence

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$API/trades/$TRADE_ID/evidence" | jq '.items'
read_contract get_video_proof --trade_id "$TRADE_ID"
read_contract get_evidence_list --trade_id "$TRADE_ID"
read_contract get_manifest --trade_id "$TRADE_ID"
```

- Compare the backend's CIDs with the CIDs and hashes recorded on-chain. Only
  the on-chain copy is tamper-evident.
- If a video does not load, try another gateway before treating it as missing.
  If it was never pinned, follow
  [failed-pod-pinning.md](./failed-pod-pinning.md) before ruling.

### 4. Choose the outcome

You supply a single number, `seller_gets_bps`, from `0` to `10000`. It is **not**
the seller's payout percentage. The contract treats `10000 - seller_gets_bps` as
the loss and splits that loss by the ratio the parties agreed when they created
the trade.

For an escrow of 10,000 with a 60/40 buyer/seller loss ratio and a 1% fee, a
ruling of `7000` pays the seller 8,712, refunds the buyer 1,200 and takes 88 as
the fee. See
[ADR-002](../adr/ADR-002-escrow-loss-sharing-model.md) for the full model.

On a quorum dispute, weight only adds up behind **identical** values: `7000` and
`7100` are different outcomes. Discuss the candidate values with the other
mediators before anyone votes, but judge the evidence independently.

### 5. Check which path applies

```bash
read_contract requires_quorum --trade_id "$TRADE_ID"
```

| Result | Path |
| :--- | :--- |
| `false` | One mediator settles the dispute: step 6a |
| `true` | Mediators vote: step 6b |

Quorum applies when it is enabled and the trade amount is at or above
`value_threshold`. It is disabled by default.

### 6a. Single-mediator decision

Use the mediator panel at `/mediator/disputes/<trade id>`, or the CLI:

```bash
stellar contract invoke --id "$AMANA_ESCROW_CONTRACT_ID" \
  --network "$STELLAR_NETWORK" --source-account "$MEDIATOR" \
  -- resolve_dispute --trade_id "$TRADE_ID" \
  --mediator "$MEDIATOR_ADDRESS" --seller_gets_bps 7000
```

This moves funds immediately and cannot be undone.

### 6b. Quorum decision

The mediator panel only supports step 6a, so votes are cast with the CLI.

1. Write down your reasoning and hash it. Keep the document: the contract stores
   only the hash. Use a SHA-256 digest if the text names anyone, because
   anything pinned to IPFS is public.

   ```bash
   shasum -a 256 rationale.md
   ```

2. Read the policy, your weight and the votes so far:

   ```bash
   read_contract get_quorum_config
   read_contract get_mediator_weight --mediator "$MEDIATOR_ADDRESS"
   read_contract get_dispute_votes --trade_id "$TRADE_ID"
   ```

3. Cast your vote. You get one, and it cannot be changed or withdrawn.

   ```bash
   stellar contract invoke --id "$AMANA_ESCROW_CONTRACT_ID" \
     --network "$STELLAR_NETWORK" --source-account "$MEDIATOR" \
     -- cast_dispute_vote --trade_id "$TRADE_ID" \
     --mediator "$MEDIATOR_ADDRESS" --seller_gets_bps 7000 \
     --rationale_hash <digest or CID>
   ```

The vote that brings one outcome to `required_weight` **settles the dispute in
the same transaction**. If your weight completes the quorum, your vote moves the
funds.

| Situation (default policy) | What happens |
| :--- | :--- |
| One outcome reaches weight 3 | Settles at once (`Quorum`) |
| Votes are split and the window is open | Stays open and waits for more votes |
| 7 days after the **first vote**, total weight is at least 2 | Anyone eligible can trigger the fallback: the heaviest outcome wins, and a tie goes to the lowest `seller_gets_bps` |
| 7 days after the first vote, total weight is below 2 | Stays open until more weight votes |
| No votes yet | The window has not started, so the fallback never unlocks |

The buyer, the seller or any approved mediator can trigger the fallback:

```bash
stellar contract invoke --id "$AMANA_ESCROW_CONTRACT_ID" \
  --network "$STELLAR_NETWORK" --source-account "$MEDIATOR" \
  -- resolve_dispute_by_fallback --trade_id "$TRADE_ID" --caller "$MEDIATOR_ADDRESS"
```

### 7. Verify and close out

1. `read_contract get_trade --trade_id "$TRADE_ID"` shows `Completed`.
2. The transaction emitted `DISRES` with the payouts. Quorum disputes also emit
   `DQURES`, which says whether the result was `Quorum` or `Fallback`.
3. The backend trade is `COMPLETED`. If it is still `DISPUTED` after a few
   minutes, follow [stale-event-ingestion.md](./stale-event-ingestion.md).
4. Close the off-chain record. Event ingestion only closes disputes that are
   still `OPEN`, so one you moved to `UNDER_REVIEW` needs this call:

   ```bash
   curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"status":"RESOLVED"}' "$API/disputes/$TRADE_ID/transition"
   ```

   Only do this **after** the on-chain settlement. The endpoint changes the
   database record and never moves funds.

## Failure and recovery

| Symptom | Cause | Recovery |
| :--- | :--- | :--- |
| `Unauthorized mediator` | Wallet is not in the on-chain registry | An admin registers it (see below), then retry |
| `403` from `/disputes` | Wallet is not in `ADMIN_STELLAR_PUBKEYS` | Add it to the backend config and restart the backend |
| `Trade value requires a mediator quorum; use cast_dispute_vote` | The trade is on the quorum path | Use step 6b |
| `Trade does not require a mediator quorum; use resolve_dispute` | The trade is below the threshold, or quorum is disabled | Use step 6a |
| `Mediator has already voted on this dispute` | Your first vote counted | Check `get_dispute_votes`; another mediator must vote |
| `rationale_hash must not be empty` / `exceeds max length` | The hash is missing or over 256 bytes | Submit the digest or CID, not the text |
| `Trade must be in Disputed status` | It is already settled, or was never disputed on-chain | Check `get_trade_history`. If it is settled, go to step 7 |
| `Vote window has not closed yet` | The fallback was called too early | Wait until the first vote's `voted_at` + `vote_window_secs` |
| `Insufficient vote weight for fallback resolution` | Total weight is below `fallback_min_weight` | Get another mediator to vote, then retry |
| `No votes cast on this dispute` | Nobody has voted, so there is nothing to fall back to | At least one mediator must vote to start the window |
| CLI timed out and the result is unclear | The transaction may still have landed | Check `get_trade` and `get_dispute_votes` **before** resubmitting |

### Not enough mediators can vote

An admin can register more mediators. `POST /api/admin/contract/mediators`
returns an unsigned transaction to sign and submit (see
[admin.md](../api/admin.md)). New mediators can vote on disputes that are
already open.

### Changing the policy during a dispute

`set_quorum_config` applies to open disputes immediately. Avoid changing it
while votes are in progress:

- Disabling quorum, or raising `value_threshold` above the trade amount, hands
  the dispute back to a single mediator.
- Lowering `required_weight` does not settle anything by itself. Settlement is
  only checked when a vote is cast, so it takes one more vote or the fallback.
- A vote keeps the weight it had when it was cast. Later weight changes, and
  removing the mediator, do not affect it.

Keep every mediator's weight below `required_weight`. The contract allows a
weight of up to 10 and the default `required_weight` is 3, so a mediator with a
weight of 3 or more can settle a "quorum" dispute alone.

### A wrong or compromised decision

A settled dispute cannot be reversed. If a mediator key may be compromised,
treat it as a P0 under [incident-response.md](./incident-response.md) and have
an admin remove the mediator
(`DELETE /api/admin/contract/mediators/<address>`). Votes already cast by that
key still count. The contract's `pause` does not block voting or dispute
settlement.

## Related documentation

- [Mediator quorum design](../mediator-quorum.md)
- [Contract interface](../../contracts/amana_escrow/INTERFACE.md) (owning stack: contracts)
- [Dispute API](../api/dispute.md) and [evidence API](../api/evidence.md) (owning stack: backend)
- [Escrow lifecycle](../escrow-lifecycle.md)
- [Glossary](../glossary.md)
