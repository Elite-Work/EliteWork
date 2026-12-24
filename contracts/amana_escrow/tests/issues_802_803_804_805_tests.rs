//! Regression tests for issues #802–#805.
//!
//! - #802: mediator authorization is the single "active mediator" definition
//!   (registry OR legacy slot) on every resolution path, and a quorum
//!   settlement names a still-active voter as mediator of record.
//! - #803: cancelling an unfunded (`Created`) trade clears pending state —
//!   a path-payment intent is removed and its source tokens refunded, and
//!   freeze/cancel bookkeeping does not linger.
//! - #804: evidence metadata is bounded per trade before a new reference is
//!   stored (`MAX_EVIDENCE_RECORDS_PER_TRADE`).
//! - #805: `pause`/`unpause` emit explicit `CTRPAU`/`CTRRES` audit events,
//!   and redundant transitions revert instead of emitting duplicates.
extern crate std;

use amana_escrow::{
    DataKey, MAX_EVIDENCE_RECORDS_PER_TRADE, TradeStatus, test_fixture::AdminSignerFixture,
};
use soroban_sdk::{
    Address, IntoVal, String as SStr, Symbol, Vec, symbol_short,
    testutils::{Address as _, Events as _, Ledger as _},
    xdr::{ContractEventBody, ScVal},
};

type Harness = AdminSignerFixture;

fn create_trade(h: &Harness, amount: i128) -> u64 {
    h.client()
        .create_trade(&h.buyer, &h.seller, &amount, &5000u32, &5000u32, &None)
}

fn disputed_trade(h: &Harness, amount: i128) -> u64 {
    let tid = h.funded_trade(amount);
    h.client()
        .initiate_dispute(&tid, &h.buyer, &SStr::from_str(&h.env, "QmReasonDispute"));
    tid
}

/// True when `key` is present in the contract's persistent storage.
fn has_persistent(h: &Harness, key: &DataKey) -> bool {
    h.env
        .as_contract(&h.contract_id, || h.env.storage().persistent().has(key))
}

/// Seed only the legacy single-mediator slot, as a pre-registry deployment
/// would have it — no `MediatorRegistry` entry for the address.
fn seed_legacy_only_mediator(h: &Harness, mediator: &Address) {
    h.env.as_contract(&h.contract_id, || {
        h.env.storage().instance().set(&DataKey::Mediator, mediator);
    });
}

fn last_event_first_topic(h: &Harness) -> ScVal {
    let all = h.env.events().all();
    let last = all.events().last().expect("an event must be emitted");
    match &last.body {
        ContractEventBody::V0(v0) => v0.topics.get(0).expect("event has a topic").clone(),
    }
}

fn assert_last_topic(h: &Harness, expected: Symbol) {
    let expected: ScVal = expected.into_val(&h.env);
    assert_eq!(last_event_first_topic(h), expected);
}

// ---------------------------------------------------------------------------
// #803 — unfunded cancellation leaves no stale state
// ---------------------------------------------------------------------------

#[test]
fn cancel_trade_unfunded_with_pending_path_intent_refunds_source_and_clears_intent() {
    let h = Harness::new();
    h.mint(&h.buyer, 5_000);
    let tid = create_trade(&h, 1_000);
    // Source token == settlement token in this fixture, so the intent pulls
    // 2_000 from the buyer into the contract while the trade stays Created.
    h.client()
        .deposit_with_path(&tid, &h.buyer, &2_000i128, &900i128, &Vec::new(&h.env));
    assert!(has_persistent(&h, &DataKey::PathPaymentIntent(tid)));
    assert_eq!(h.token().balance(&h.buyer), 3_000);

    h.client().cancel_trade(&tid, &h.buyer);

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Cancelled
    ));
    assert!(
        !has_persistent(&h, &DataKey::PathPaymentIntent(tid)),
        "pending path-payment intent must not survive cancellation"
    );
    assert_eq!(
        h.token().balance(&h.buyer),
        5_000,
        "source tokens pulled for the intent must be refunded on cancel"
    );
    assert_eq!(h.token().balance(&h.contract_id), 0);
}

#[test]
fn cancel_by_buyer_with_pending_path_intent_refunds_source_and_clears_intent() {
    let h = Harness::new();
    h.mint(&h.buyer, 5_000);
    let tid = create_trade(&h, 1_000);
    h.client()
        .deposit_with_path(&tid, &h.buyer, &2_000i128, &900i128, &Vec::new(&h.env));

    h.client().cancel_by_buyer(&tid);

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Cancelled
    ));
    assert!(!has_persistent(&h, &DataKey::PathPaymentIntent(tid)));
    assert_eq!(h.token().balance(&h.buyer), 5_000);
    // Buyer cancellation is recorded in the trade history like any other.
    let history = h.client().get_trade_history(&tid);
    assert_eq!(
        history.get(history.len() - 1).unwrap().event_type,
        SStr::from_str(&h.env, "cancelled")
    );
}

#[test]
#[should_panic(expected = "No pending path payment")]
fn finalize_path_payment_rejected_after_unfunded_cancellation() {
    let h = Harness::new();
    h.mint(&h.buyer, 5_000);
    let tid = create_trade(&h, 1_000);
    h.client()
        .deposit_with_path(&tid, &h.buyer, &2_000i128, &900i128, &Vec::new(&h.env));
    h.client().cancel_trade(&tid, &h.buyer);

    h.client().finalize_path_payment(&tid, &h.buyer);
}

#[test]
fn cancel_unfunded_frozen_trade_clears_freeze_flag() {
    let h = Harness::new();
    let tid = create_trade(&h, 1_000);
    h.client().freeze_trade(&tid);
    assert!(h.client().is_trade_frozen(&tid));

    h.client().cancel_trade(&tid, &h.seller);

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Cancelled
    ));
    assert!(
        !h.client().is_trade_frozen(&tid),
        "a cancelled trade must not keep reporting itself frozen"
    );
    assert!(!has_persistent(&h, &DataKey::FrozenTrade(tid)));
}

#[test]
fn cancel_by_buyer_unfunded_frozen_trade_clears_freeze_flag() {
    let h = Harness::new();
    let tid = create_trade(&h, 1_000);
    h.client().freeze_trade(&tid);

    h.client().cancel_by_buyer(&tid);

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Cancelled
    ));
    assert!(!h.client().is_trade_frozen(&tid));
}

#[test]
fn admin_cancel_unfunded_with_pending_intent_refunds_buyer() {
    let h = Harness::new();
    h.mint(&h.buyer, 5_000);
    let tid = create_trade(&h, 1_000);
    h.client()
        .deposit_with_path(&tid, &h.buyer, &2_000i128, &900i128, &Vec::new(&h.env));

    h.client().cancel_trade(&tid, &h.admin);

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Cancelled
    ));
    assert_eq!(h.token().balance(&h.buyer), 5_000);
    assert!(!has_persistent(&h, &DataKey::PathPaymentIntent(tid)));
}

#[test]
fn cancelling_one_unfunded_trade_leaves_sibling_pending_state_intact() {
    let h = Harness::new();
    h.mint(&h.buyer, 10_000);
    let cancelled = create_trade(&h, 1_000);
    let sibling = create_trade(&h, 1_000);
    h.client().freeze_trade(&sibling);
    h.client()
        .deposit_with_path(&sibling, &h.buyer, &2_000i128, &900i128, &Vec::new(&h.env));

    h.client().cancel_by_buyer(&cancelled);

    assert!(matches!(
        h.client().get_trade(&sibling).status,
        TradeStatus::Created
    ));
    assert!(h.client().is_trade_frozen(&sibling));
    assert!(has_persistent(&h, &DataKey::PathPaymentIntent(sibling)));

    // The sibling is still fully operable once unfrozen.
    h.client().unfreeze_trade(&sibling);
    h.client().deposit(&sibling);
    assert!(matches!(
        h.client().get_trade(&sibling).status,
        TradeStatus::Funded
    ));
}

// ---------------------------------------------------------------------------
// #804 — evidence metadata bounded before storing references
// ---------------------------------------------------------------------------

fn submit_evidence_n(h: &Harness, tid: u64, n: u32) {
    for i in 0..n {
        let cid = SStr::from_str(&h.env, &std::format!("QmEvidence{i:03}"));
        h.client()
            .submit_evidence(&tid, &h.buyer, &cid, &SStr::from_str(&h.env, "d"));
    }
}

#[test]
fn evidence_accepts_records_up_to_the_per_trade_cap() {
    let h = Harness::new();
    let tid = disputed_trade(&h, 10_000);

    submit_evidence_n(&h, tid, MAX_EVIDENCE_RECORDS_PER_TRADE);

    assert_eq!(
        h.client().get_evidence_list(&tid).len(),
        MAX_EVIDENCE_RECORDS_PER_TRADE
    );
}

#[test]
#[should_panic(expected = "evidence record count exceeds max per trade")]
fn evidence_beyond_the_per_trade_cap_is_rejected_before_storing() {
    let h = Harness::new();
    let tid = disputed_trade(&h, 10_000);

    submit_evidence_n(&h, tid, MAX_EVIDENCE_RECORDS_PER_TRADE);
    // The next reference would exceed the bound and must revert rather
    // than be stored (Soroban panics roll the submission back).
    h.client().submit_evidence(
        &tid,
        &h.buyer,
        &SStr::from_str(&h.env, "QmOneTooMany"),
        &SStr::from_str(&h.env, "d"),
    );
}

#[test]
fn evidence_cap_is_per_trade() {
    let h = Harness::new();
    let tid_a = disputed_trade(&h, 10_000);
    let tid_b = disputed_trade(&h, 10_000);

    submit_evidence_n(&h, tid_a, MAX_EVIDENCE_RECORDS_PER_TRADE);
    h.client().submit_evidence(
        &tid_b,
        &h.buyer,
        &SStr::from_str(&h.env, "QmOtherTrade"),
        &SStr::from_str(&h.env, "d"),
    );

    assert_eq!(h.client().get_evidence_list(&tid_b).len(), 1);
}

// ---------------------------------------------------------------------------
// #802 — active mediator authorization
// ---------------------------------------------------------------------------

#[test]
fn legacy_only_mediator_is_active_can_submit_evidence_and_resolve() {
    let h = Harness::new();
    let legacy = Address::generate(&h.env);
    seed_legacy_only_mediator(&h, &legacy);
    assert!(
        !has_persistent(&h, &DataKey::MediatorRegistry(legacy.clone())),
        "setup must leave the legacy mediator out of the registry"
    );
    assert!(
        h.client().is_mediator(&legacy),
        "the legacy slot alone makes a mediator active"
    );

    let tid = disputed_trade(&h, 10_000);
    h.client().submit_evidence(
        &tid,
        &legacy,
        &SStr::from_str(&h.env, "QmLegacyEvidence"),
        &SStr::from_str(&h.env, "d"),
    );
    assert_eq!(h.client().get_evidence_list(&tid).len(), 1);

    h.client().resolve_dispute(&tid, &legacy, &5_000u32);
    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Completed
    ));
}

#[test]
#[should_panic(expected = "Unauthorized mediator")]
fn legacy_only_mediator_cannot_resolve_after_removal() {
    let h = Harness::new();
    let legacy = Address::generate(&h.env);
    seed_legacy_only_mediator(&h, &legacy);
    let tid = disputed_trade(&h, 10_000);

    h.client().remove_mediator(&legacy);
    assert!(!h.client().is_mediator(&legacy));

    h.client().resolve_dispute(&tid, &legacy, &5_000u32);
}

#[test]
#[should_panic(expected = "Only buyer, seller, or mediator can submit evidence")]
fn removed_mediator_cannot_submit_evidence() {
    let h = Harness::new();
    let tid = disputed_trade(&h, 10_000);
    h.client().remove_mediator(&h.mediator);

    h.client().submit_evidence(
        &tid,
        &h.mediator,
        &SStr::from_str(&h.env, "QmRevokedMediator"),
        &SStr::from_str(&h.env, "d"),
    );
}

#[test]
fn legacy_only_mediator_can_trigger_quorum_fallback() {
    let h = Harness::new();
    h.client()
        .set_quorum_config(&true, &1_000i128, &3u32, &100u64, &1u32);
    let tid = disputed_trade(&h, 10_000);
    h.client().cast_dispute_vote(
        &tid,
        &h.mediator,
        &5_000u32,
        &SStr::from_str(&h.env, "QmRationale"),
    );

    // Close the vote window, then let a legacy-only mediator (neither party)
    // trigger fallback resolution.
    let now = h.env.ledger().timestamp();
    h.env.ledger().with_mut(|l| l.timestamp = now + 1_000);
    let legacy = Address::generate(&h.env);
    seed_legacy_only_mediator(&h, &legacy);

    h.client().resolve_dispute_by_fallback(&tid, &legacy);

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Completed
    ));
}

#[test]
#[should_panic(
    expected = "Only a trade party or an approved mediator may trigger fallback resolution"
)]
fn removed_mediator_cannot_trigger_quorum_fallback() {
    let h = Harness::new();
    h.client()
        .set_quorum_config(&true, &1_000i128, &3u32, &100u64, &1u32);
    let tid = disputed_trade(&h, 10_000);
    let voter = Address::generate(&h.env);
    h.client().add_mediator(&voter);
    h.client().cast_dispute_vote(
        &tid,
        &voter,
        &5_000u32,
        &SStr::from_str(&h.env, "QmRationale"),
    );

    let now = h.env.ledger().timestamp();
    h.env.ledger().with_mut(|l| l.timestamp = now + 1_000);
    let revoked = Address::generate(&h.env);
    h.client().add_mediator(&revoked);
    h.client().remove_mediator(&revoked);

    h.client().resolve_dispute_by_fallback(&tid, &revoked);
}

#[test]
fn quorum_settlement_names_active_mediator_when_first_voter_removed() {
    let h = Harness::new();
    h.client()
        .set_quorum_config(&true, &1_000i128, &2u32, &86_400u64, &1u32);
    let first = Address::generate(&h.env);
    let second = Address::generate(&h.env);
    h.client().add_mediator(&first);
    h.client().add_mediator(&second);
    let tid = disputed_trade(&h, 10_000);

    h.client()
        .cast_dispute_vote(&tid, &first, &5_000u32, &SStr::from_str(&h.env, "QmFirst"));
    // The first voter is revoked after voting; their vote stays on record,
    // but the settlement they contributed to must be attributed to the
    // still-active mediator whose vote reaches quorum.
    h.client().remove_mediator(&first);
    h.client().cast_dispute_vote(
        &tid,
        &second,
        &5_000u32,
        &SStr::from_str(&h.env, "QmSecond"),
    );

    assert!(matches!(
        h.client().get_trade(&tid).status,
        TradeStatus::Completed
    ));
    assert_eq!(h.client().get_dispute_votes(&tid).len(), 2);
    let history = h.client().get_trade_history(&tid);
    let resolved = history.get(history.len() - 1).unwrap();
    assert_eq!(resolved.event_type, SStr::from_str(&h.env, "resolved"));
    assert_eq!(
        resolved.actor, second,
        "mediator of record must be the still-active voter"
    );
}

// ---------------------------------------------------------------------------
// #805 — administrative pause / resume audit events
// ---------------------------------------------------------------------------

fn guardian(h: &Harness) -> Address {
    let g = Address::generate(&h.env);
    h.client().add_guardian(&g);
    g
}

#[test]
fn pause_emits_contract_paused_event() {
    let h = Harness::new();
    let g = guardian(&h);
    h.env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);

    h.client().pause(&g);

    // Read the event before any further invoke: the test host keeps only
    // the last invocation's events.
    assert_last_topic(&h, symbol_short!("CTRPAU"));
    // Payload: guardian, timestamp, schema_version.
    let all = h.env.events().all();
    let last = all.events().last().unwrap();
    match &last.body {
        ContractEventBody::V0(v0) => match &v0.data {
            ScVal::Map(Some(payload)) => assert_eq!(payload.len(), 3),
            ScVal::Vec(Some(payload)) => assert_eq!(payload.len(), 3),
            other => panic!("expected vec or map event payload, got {other:?}"),
        },
    }
    assert!(h.client().is_paused());
}

#[test]
fn unpause_emits_contract_resumed_event_and_restores_operations() {
    let h = Harness::new();
    let g = guardian(&h);
    h.client().pause(&g);

    h.client().unpause(&g);

    assert_last_topic(&h, symbol_short!("CTRRES"));
    assert!(!h.client().is_paused());

    // Operations blocked while paused work again after the resume event.
    h.client()
        .create_trade(&h.buyer, &h.seller, &1_000i128, &5000u32, &5000u32, &None);
}

#[test]
#[should_panic(expected = "contract is paused")]
fn create_trade_blocked_while_paused() {
    let h = Harness::new();
    let g = guardian(&h);
    h.client().pause(&g);

    h.client()
        .create_trade(&h.buyer, &h.seller, &1_000i128, &5000u32, &5000u32, &None);
}

#[test]
#[should_panic(expected = "contract is already paused")]
fn pause_when_already_paused_panics_instead_of_emitting_duplicate_event() {
    let h = Harness::new();
    let g = guardian(&h);
    h.client().pause(&g);

    h.client().pause(&g);
}

#[test]
#[should_panic(expected = "contract is not paused")]
fn unpause_when_not_paused_panics_instead_of_emitting_resume_event() {
    let h = Harness::new();
    let g = guardian(&h);

    h.client().unpause(&g);
}

#[test]
#[should_panic(expected = "caller is not a guardian")]
fn non_guardian_cannot_pause() {
    let h = Harness::new();

    h.client().pause(&h.stranger);
}

#[test]
#[should_panic(expected = "caller is not a guardian")]
fn non_guardian_cannot_unpause() {
    let h = Harness::new();
    let g = guardian(&h);
    h.client().pause(&g);

    h.client().unpause(&h.stranger);
}

#[test]
#[should_panic(expected = "caller is not a guardian")]
fn removed_guardian_cannot_pause() {
    let h = Harness::new();
    let g = guardian(&h);
    h.client().remove_guardian(&g);

    h.client().pause(&g);
}
