# fix(contracts): dispute resolution snapshots, checked settlement transfers, closed-trade cleanup, and legacy migration guards [storage-layout]

Closes #806
Closes #807
Closes #808
Closes #809

## Summary

This PR resolves four Soroban escrow contract issues in `contracts/amana_escrow`.
It preserves existing trade storage envelopes (`TradeData::V0` / `TradeV0`) and
existing event shapes, adds focused deterministic tests for success, failure,
authorization, and boundary cases, and updates the directly related contract
documentation and event schema.

| Issue | Area | Change |
| --- | --- | --- |
| #806 | contracts / disputes | Persist an immutable `DisputeResolutionRecord` with mediator assignment snapshots for single-mediator, quorum, and fallback resolutions |
| #807 | contracts / settlement | Reject unsuccessful token transfer results through `try_transfer` before mutating trade state |
| #808 | contracts / storage | Define safe cleanup eligibility and add admin-only `cleanup_closed_trade` for eligible terminal trades |
| #809 | contracts / migration | Add per-trade metadata versioning, legacy detection, and admin-only `migrate_legacy_trade` guards |

---

## #806 — Preserve mediator assignment snapshots in dispute resolution records

- Added `MediatorAssignmentSnapshot { mediator, weight }` and
  `DisputeResolutionRecord { trade_id, mediator, mediator_weight,
  seller_gets_bps, seller_payout, buyer_refund, fee_amount, resolved_at,
  via_quorum, mediator_snapshots }` in `src/types.rs`.
- Added additive storage key `DataKey::DisputeResolution(trade_id)`.
- `resolve_dispute` snapshots the single mediator and their current weight.
- Quorum and fallback settlement snapshot every voting mediator with the weight
  recorded at vote time.
- `settle_dispute` persists the resolution record after the payouts and trade
  state update, before emitting the existing `DISRES` lifecycle event.
- Added read-only `get_dispute_resolution(trade_id)`.
- Later `set_mediator_weight` or `remove_mediator` calls do not rewrite the
  stored snapshot.

### Tests

`tests/dispute_resolution_snapshot_tests.rs`

- Single-mediator resolution captures mediator, weight, payout split, fee, and
  snapshot list; changes to weight and registry removal leave the record intact.
- Quorum resolution snapshots all voting mediators and their vote-time weights.
- Fallback resolution snapshots all votes and applies the existing buyer-favoring
  tie-break.
- Non-disputed trades have no resolution record.

---

## #807 — Reject unsuccessful token transfer results during settlement

- Added a checked transfer helper that calls `token::Client::try_transfer` and
  panics with the deterministic message `"Token transfer failed"` unless the
  token returns a successful unit result. Contract failures and non-unit result
  conversion mismatches are both rejected.
- Applied the checked helper to every token transfer path: deposit, path payment
  deposit, withdrawal, release, dispute settlement, cancellation/refund, expiry
  refund, and immediate/timelocked clawbacks.
- Settlement state, receipts, accrued fees, and dispute records are only updated
  after the transfer result is accepted.

### Tests

`tests/token_transfer_failure_tests.rs`

- Successful transfers still settle releases and disputes normally.
- A failing transfer rejects release, dispute payout, and refund/cancellation.
- Failed transfers leave trade status, receipts, balances, accrued fees, and
  resolution records unchanged.

---

## #808 — Define safe cleanup eligibility for closed-trade storage

- Added read-only `is_trade_cleanup_eligible(trade_id)` and alias
  `can_cleanup_closed_trade(trade_id)`.
- Eligibility requires all of:
  - trade exists;
  - status is terminal (`Completed` or `Cancelled`);
  - a `SettlementReceipt` exists for the terminal outcome;
  - trade is not flagged frozen;
  - no unexecuted, uncancelled timelock clawback targets the trade.
- Added admin-only `cleanup_closed_trade(trade_id)` with matching hard guards and
  deterministic panic messages.
- Cleanup removes operational storage: trade record, trade history, evidence list
  and legacy per-submitter evidence keys, video proof, manifest, release
  sequence, cancel request, path-payment intent, extension count, original
  deadline, trade terms, and any stale frozen flag.
- Cleanup preserves settlement and dispute audit records: `SettlementReceipt`,
  `DisputeData`, `DisputeResolution`, `DisputeVotes`, and `ClawbackTotal`.
- Added `TradeCleanedEvent` (topic `TRDCLN`, includes `schema_version`).

### Tests

`tests/closed_trade_cleanup_tests.rs`

- Missing and active trades are not eligible; delivered trades are not eligible.
- Completed and cancelled trades with receipts are eligible.
- Cleanup removes operational storage while preserving receipt, dispute record,
  and resolution record.
- Cleanup rejects active trades.
- Pending timelock clawback blocks eligibility and cleanup.
- Frozen flag blocks eligibility until cleared.

---

## #809 — Add migration guards for legacy trades with optional metadata

- Added `CURRENT_TRADE_METADATA_VERSION = 1` and additive storage key
  `DataKey::TradeMetadataVersion(trade_id)`.
- `create_trade` now records the current metadata version for new trades.
- Added read-only `get_trade_metadata_version(trade_id)` (`0` for legacy trades)
  and `needs_legacy_migration(trade_id)`.
- Added admin-only `migrate_legacy_trade(trade_id) -> bool` with guards:
  - rejects unknown trades;
  - rejects already-migrated trades;
  - rejects instances whose stored schema version is newer than this build;
  - preserves existing optional metadata entries instead of overwriting them.
- Backfills missing `TradeTerms` using the trade's bound token plus the live fee
  and treasury at migration time (matching the legacy settlement fallback), and
  backfills a missing default `ReleaseSequence`.
- Added `LegacyTradeMigratedEvent` (topic `TRDMIG`, includes
  `metadata_version` and `schema_version`).
- Bumped `CURRENT_SCHEMA_VERSION` from `1` to `2`. Instances created before
  schema versioning still report `1` via `get_schema_version()`.

### Tests

`tests/legacy_trade_migration_tests.rs`

- New trades carry the current metadata version and do not need migration.
- Legacy trades with removed optional metadata report version `0`, backfill
  terms and release sequence from legacy fallback values, and reject a second
  migration.
- Existing optional metadata is not overwritten.
- Unknown trades are rejected.
- Migration requires admin authorization.
- Terminal legacy trades keep their status and settlement receipt through
  migration.

---

## Event schema and generated clients

- Added `TradeCleanedEvent` (`TRDCLN`) and `LegacyTradeMigratedEvent` (`TRDMIG`)
  to `schemas/events/amana_escrow.events.json`.
- Regenerated `contracts/amana_escrow/src/generated/event_schema.rs` and
  `backend/src/types/generated/events.generated.ts` with
  `node scripts/codegen-events.mjs`.

## Documentation

- `contracts/amana_escrow/INTERFACE.md` and
  `contracts/amana_escrow/docs/INTERFACE.md`: document checked token transfer
  failure, resolution records, cleanup eligibility and cleanup behavior, legacy
  migration guards and views, and schema version `2`.
- `contracts/amana_escrow/README.md`: document resolution snapshots, checked
  transfers, cleanup, migration metadata, and additive storage keys.
- `contracts/amana_escrow/SECURITY.md`: update schema version, migration guards,
  cleanup guards, and transfer failure behavior.
- `contracts/amana_escrow/docs/event-schema-migration-plan.md`: add `TRDCLN`
  and `TRDMIG` changelog entries.

## Storage layout notes

- `TradeV0` / `TradeData::V0` layout is unchanged.
- New `DataKey` variants are appended at the end:
  `DisputeResolution(u64)`, `TradeMetadataVersion(u64)`.
- `CURRENT_SCHEMA_VERSION` is bumped to `2`.
- Test snapshots were regenerated with the existing snapshot harness to include
  the schema version marker and the new per-trade metadata version marker.

## Verification

```bash
cd contracts/amana_escrow
~/.cargo/bin/cargo test --locked

node scripts/codegen-events.mjs --check
```

Full suite result: all unit, integration, and new focused test suites passed
(0 failed). Event schema codegen check passed (38 events, schema version 1).
