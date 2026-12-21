# fix(contracts): preserve trade terms, add settlement receipts, enforce terminal guards, and align deadline boundaries

Closes #797
Closes #798
Closes #799
Closes #800

## Summary

This PR resolves four Soroban escrow contract issues in `contracts/amana_escrow` while preserving the existing trade storage envelope and v1 lifecycle event shapes.

| Issue | Change |
| --- | --- |
| #797 | Snapshot token, fee rate, and treasury terms at trade creation and settle existing trades with those terms after configuration changes. |
| #798 | Issue a unique, monotonic settlement receipt identifier and emit/stored receipt event for every terminal outcome. |
| #799 | Reject trade mutations, freeze/unfreeze, and queued clawbacks after a trade reaches a terminal state. |
| #800 | Use one inclusive deadline-expiry check against ledger time across create, extend, and claim paths. |

## #797 — Preserve token and fee terms for existing trades

- Added `TradeTerms { token, fee_bps, treasury }` and stored it under the new additive key `DataKey::TradeTerms(trade_id)` when `create_trade` runs.
- `release_funds` and `settle_dispute` now read the trade's captured fee rate instead of the live `FeeBps` instance value.
- `update_fee_bps` now affects only trades created after the update. Existing trades keep their original fee and settlement token even if live configuration changes.
- Legacy trades created before this snapshot key existed fall back to the live fee rate, preserving upgrade compatibility.
- Added read-only views: `get_trade_terms(trade_id)` and `get_trade_fee_bps(trade_id)`.
- Trade storage (`TradeData::V0` / `TradeV0`) is unchanged, so existing persisted trades decode without migration.

## #798 — Unique settlement receipt identifier for terminal outcomes

- Added `SettlementReceipt { receipt_id, trade_id, status, timestamp }` and persisted it under `DataKey::SettlementReceipt(trade_id)`.
- Added a monotonic `DataKey::NextSettlementReceiptId` counter starting at 1, so each terminal outcome receives a unique, stable identifier.
- Added `SettlementReceiptEvent` (topic `STLRCP`) with fields `receipt_id`, `trade_id`, `status`, `timestamp`, and `schema_version`.
- The receipt event is emitted before the existing terminal lifecycle event, so existing event shapes stay intact and the existing lifecycle event remains last.
- Covered terminal paths:
  - `release_funds` → `Completed`
  - single-mediator, quorum, and fallback dispute resolution → `Completed`
  - `cancel_trade`, `cancel_by_buyer`, `refund`, `claim_expiry_refund` → `Cancelled`
  - full `admin_clawback` and full `execute_clawback` → `Cancelled`
- Partial clawbacks do not issue a receipt because the trade remains active.
- Added read-only views: `get_settlement_receipt(trade_id)`, `get_settlement_receipt_id(trade_id)`, and alias `get_receipt_id(trade_id)`.
- Updated the canonical event schema and regenerated the Rust and TypeScript event clients. The schema drift for the existing `TRDFRZ` / `TRDUFZ` events was also aligned with the contract source.

## #799 — Reject transitions after a terminal state

- Added explicit terminal-state classification for `Completed` and `Cancelled`.
- Added a guard used by operations that previously missed terminal rejection:
  - `freeze_trade`
  - `unfreeze_trade`
  - `queue_clawback` (also now rejects frozen trades and non-`Funded`/`Disputed` trades at queue time)
- All existing lifecycle entry points continue to reject terminal trades through their status guards. `settle_dispute` now also honors the per-trade freeze flag, matching the documented `freeze_trade` contract.
- Terminal trades cannot be mutated after resolution, cancellation, refund, expiry, or full clawback.

## #800 — Align deadline expiry checks with ledger timestamp boundaries

- Centralized deadline comparison in `is_deadline_expired(now, deadline) -> now >= deadline`.
- Applied the same inclusive boundary consistently:
  - `create_trade` rejects `expires_at == now` and accepts `expires_at > now`.
  - `extend_deadline` rejects extending when `now == expires_at` and accepts one second before.
  - `claim_expiry_refund` rejects `now == expires_at - 1` and succeeds at `now == expires_at`.
- Added a max-`u64` ledger timestamp boundary test to confirm no overflow/off-by-one regression.

## Tests

Added focused deterministic test suites:

- `tests/trade_terms_preservation_tests.rs`
  - fee update does not change existing release or disputed trades,
  - new trades use the updated fee,
  - token pointer changes do not change an existing trade's settlement token.
- `tests/settlement_receipt_tests.rs`
  - active trade has no receipt,
  - release emits `STLRCP` and keeps `RELSD` last,
  - receipt ids are unique and monotonic across every terminal outcome,
  - partial clawback does not issue a receipt until the terminal clawback.
- `tests/terminal_state_tests.rs`
  - completed and cancelled trades reject freeze/unfreeze, clawback queueing, admin clawback, and lifecycle transitions,
  - queued clawback cannot execute after the trade becomes terminal.
- `tests/deadline_boundary_tests.rs`
  - exact create/claim/extend boundaries,
  - one-second-before and one-second-after behavior,
  - `u64::MAX` ledger timestamp boundary.

Verification run:

```bash
cd contracts/amana_escrow
cargo test --locked
node scripts/codegen-events.mjs --check
```

## Documentation

- Updated `contracts/amana_escrow/INTERFACE.md` with terminal guards, deadline boundary semantics, captured trade terms, settlement receipt views, and `queue_clawback` preconditions.
- Updated `contracts/amana_escrow/README.md` with trade terms and settlement receipt behavior.
- Updated `contracts/amana_escrow/docs/event-schema-migration-plan.md` changelog for `STLRCP` and the aligned freeze event schema.

## Compatibility and risk

- `TradeV0` / `TradeData::V0` serialized layout is unchanged.
- New storage keys are additive variants appended to `DataKey`.
- Existing lifecycle event topics and payload shapes are unchanged.
- Receipt event is additive and emitted before the existing terminal event.
- Legacy trades without `TradeTerms` still settle using the live fee rate fallback.
