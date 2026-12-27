# fix(contracts): require active mediator authorization, clean up unfunded cancellations, bound evidence metadata, and emit pause/resume audit events

Closes #802
Closes #803
Closes #804
Closes #805

## Summary

This PR resolves four Soroban escrow contract issues in `contracts/amana_escrow`
while preserving the existing trade storage envelope, the v1 lifecycle event
shapes, and every behavior outside the stated scope.

| Issue | Change |
| --- | --- |
| #802 | One active-mediator definition (registry **or** legacy slot) used by every dispute-resolution path; quorum settlements name a still-active voter as mediator of record. |
| #803 | Cancelling an unfunded (`Created`) trade clears pending state: a path-payment intent is removed and its pulled source tokens are refunded; freeze/cancel/extension bookkeeping is removed. |
| #804 | Evidence submissions are bounded per trade (`MAX_EVIDENCE_RECORDS_PER_TRADE = 100`) before another reference is stored. |
| #805 | `pause()`/`unpause()` emit explicit `CTRPAU`/`CTRRES` audit events; redundant transitions revert instead of emitting duplicate events. |

All new coverage lives in the deterministic suite
`contracts/amana_escrow/tests/issues_802_803_804_805_tests.rs` (24 tests),
registered in `contracts/amana_escrow/Cargo.toml`.

## #802 — Require active mediator authorization when resolving a dispute

Previously `require_mediator` accepted a mediator from the registry **or** the
legacy single-mediator slot, but the public `is_mediator` view, evidence
submission, and quorum-fallback authorization only consulted the registry. A
legacy-only mediator (a pre-registry deployment) was therefore authorized to
resolve/vote but denied by the other paths, and there was no single definition
of "active".

- Added one private helper, `is_active_mediator(env, address)`: true when the
  address is in `MediatorRegistry` **or** holds the legacy `Mediator` slot.
- `require_mediator` (used by `resolve_dispute` and `cast_dispute_vote`) now
  delegates to it, so authorization is checked against current registry state
  at resolution/vote time — a mediator removed after a dispute opened cannot
  resolve it.
- Public `is_mediator`, `submit_evidence`, and `resolve_dispute_by_fallback`
  use the same definition, so an active legacy mediator works everywhere and
  a removed mediator (whose removal clears both slots) works nowhere.
- `finalize_quorum` now picks the first **still-active** voter for the winning
  outcome as the `DisputeResolvedEvent` mediator of record. Votes cast by a
  mediator who was later removed stay in the stored record (they were valid
  when cast, per existing tested semantics), but settlement attribution names
  someone authorized at resolution time; if no winning voter is active any
  more, the first voter remains the fallback attribution rather than
  stranding the settlement.

Tests: legacy-only mediator is active, can submit evidence and resolve; a
removed legacy mediator can no longer resolve; a removed mediator can no
longer submit evidence or trigger quorum fallback; a legacy-only mediator can
trigger fallback; quorum settlement after the first voter is revoked names
the still-active voter in the trade history and retains both votes.

## #803 — Support cancellation of an unfunded trade without leaving stale state

A `Created` trade can carry a pending `PathPaymentIntent` (whose
`source_amount` was already pulled into the contract by `deposit_with_path`),
a per-trade freeze flag, and cancel/extension bookkeeping. Cancellation
previously flipped the status and left those entries behind — stranding the
pulled source tokens and leaving an intent that could never be finalized or
cleared, plus a cancelled trade still reporting itself frozen.

- Added `clear_pending_trade_state`, called on every cancellation path
  (`cancel_trade` via `execute_cancellation`, and `cancel_by_buyer`) before
  the status flips:
  - `PathPaymentIntent` is removed; for an unfunded trade its
    `source_amount` is refunded to the intent's buyer from the configured
    source token.
  - `FrozenTrade`, `CancelRequest`, `ExtensionCount`, and
    `OriginalDeadline` entries for the trade are removed.
- Audit state is intentionally kept: the trade record, trade history, release
  sequence, and settlement receipt.
- `cancel_by_buyer` now also appends the `cancelled` trade-history entry,
  matching `execute_cancellation` (its `[TCNBYR]` event shape is unchanged).

Tests: `cancel_trade` and `cancel_by_buyer` on an unfunded trade with a
pending intent refund the source tokens and remove the intent;
`finalize_path_payment` after such a cancellation reverts with
"No pending path payment"; cancelling a frozen unfunded trade clears the
freeze flag (both cancel paths); admin cancellation refunds likewise; a
sibling trade's intent/freeze state survives and it remains operable.

## #804 — Bound evidence metadata size before storing references

`submit_evidence` already capped each hash string at `MAX_HASH_LEN` (256
bytes), but the append-only `EvidenceList` itself was unbounded — each
submission rewrites the whole vec, so storage and gas grew without limit.

- Added `MAX_EVIDENCE_RECORDS_PER_TRADE = 100`. With the per-field caps this
  bounds a trade's stored evidence hash metadata at 100 × 2 × 256 bytes plus
  per-record overhead.
- The cap is checked after loading the list and **before** the new record is
  created or stored; exceeding it panics with
  `"evidence record count exceeds max per trade"` and the submission is not
  stored.

Tests: exactly 100 records are accepted; the 101st reverts; the cap is per
trade (a second disputed trade still accepts evidence).

## #805 — Emit explicit administrative pause and resume audit events

`pause()`/`unpause()` flipped `DataKey::Paused` silently, so operators and
indexers could only infer a pause by polling `is_paused`.

- Added `ContractPausedEvent` (topic `CTRPAU`) and `ContractResumedEvent`
  (topic `CTRRES`), each carrying `guardian`, `timestamp`, and
  `schema_version` — the same shape as the per-trade freeze events (#498).
- `pause()` emits `CTRPAU` and panics with `"contract is already paused"` on a
  redundant call; `unpause()` emits `CTRRES` and panics with
  `"contract is not paused"` on a redundant call, so the audit trail only
  records real transitions. Guardian authorization is unchanged.
- Added both events to `schemas/events/amana_escrow.events.json` and
  regenerated `contracts/amana_escrow/src/generated/event_schema.rs` and
  `backend/src/types/generated/events.generated.ts` with
  `node scripts/codegen-events.mjs` (`--check` passes; 38 events). The
  backend core decoder intentionally does not map these operational events,
  following the existing `TradeFrozen` precedent; they remain available
  through the generated decoder.

Tests: pause emits `CTRPAU` with a 3-field payload and blocks
`create_trade`; unpause emits `CTRRES` and restores operations; redundant
pause/unpause revert; non-guardians and removed guardians cannot
pause/unpause.

## Documentation

- `contracts/amana_escrow/INTERFACE.md` and
  `contracts/amana_escrow/docs/INTERFACE.md`: unfunded-cancellation cleanup,
  the evidence per-trade cap, the active-mediator auth definition, and the
  `CTRPAU`/`CTRRES` pause/resume events with their redundant-transition
  panics.
- Rustdoc on `submit_evidence`, `cancel_trade`, `cancel_by_buyer`,
  `is_mediator`, `pause`, and `unpause` describes the new behavior.
- Canonical event schema + both generated clients updated for #805.
- Test snapshots under `contracts/amana_escrow/test_snapshots/` regenerated
  for the affected cancel-by-buyer and new tests.

## Verification

- `cargo test --manifest-path contracts/amana_escrow/Cargo.toml` — full
  contract suite (unit + integration) passing, including the 24 new tests in
  `issues_802_803_804_805_tests`.
- `node scripts/codegen-events.mjs --check` — schema, contract events, and
  generated Rust/TypeScript clients in sync.
- `backend/src/__tests__/events.schema.codegen.test.ts` now scans the whole
  contract source tree (like the codegen script) instead of only `lib.rs`,
  so its topic assertions cover events declared in `events.rs`.
