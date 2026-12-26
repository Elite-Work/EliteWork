//! Issue #808 — define safe cleanup eligibility for closed-trade storage.
extern crate std;

use amana_escrow::{DataKey, TradeStatus, test_fixture::AdminSignerFixture};
use soroban_sdk::String as SStr;

fn completed_disputed_trade(h: &AdminSignerFixture, amount: i128) -> u64 {
    let id = h.funded_trade(amount);
    h.client().submit_manifest(
        &id,
        &h.seller,
        &SStr::from_str(&h.env, "QmDriverName"),
        &SStr::from_str(&h.env, "QmDriverId"),
    );
    h.client().initiate_dispute(
        &id,
        &h.buyer,
        &SStr::from_str(&h.env, "QmCleanupDispute"),
    );
    h.client().submit_evidence(
        &id,
        &h.buyer,
        &SStr::from_str(&h.env, "QmEvidence"),
        &SStr::from_str(&h.env, "QmDescription"),
    );
    h.client().resolve_dispute(&id, &h.mediator, &5_000u32);
    id
}

#[test]
fn active_and_missing_trades_are_not_cleanup_eligible() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    assert!(!h.client().is_trade_cleanup_eligible(&id));
    assert!(!h.client().can_cleanup_closed_trade(&id));
    assert!(!h.client().is_trade_cleanup_eligible(&999_999u64));

    h.client().confirm_delivery(&id);
    assert!(!h.client().is_trade_cleanup_eligible(&id));
}

#[test]
fn completed_and_cancelled_trades_with_receipts_are_eligible() {
    let h = AdminSignerFixture::new();

    let completed = h.funded_trade(10_000);
    h.client().confirm_delivery(&completed);
    h.client().release_funds(&completed, &h.buyer);
    assert!(h.client().is_trade_cleanup_eligible(&completed));

    h.mint(&h.buyer, 1_000);
    let cancelled = h.client().create_trade(
        &h.buyer,
        &h.seller,
        &1_000i128,
        &5000u32,
        &5000u32,
        &None,
    );
    h.client().cancel_by_buyer(&cancelled);
    assert!(h.client().is_trade_cleanup_eligible(&cancelled));
}

#[test]
fn cleanup_removes_operational_storage_and_preserves_audit_records() {
    let h = AdminSignerFixture::new();
    let id = completed_disputed_trade(&h, 10_000);
    assert_eq!(h.client().get_evidence_list(&id).len(), 1);
    assert!(h.client().get_manifest(&id).is_some());
    assert!(h.client().is_trade_cleanup_eligible(&id));

    h.client().cleanup_closed_trade(&id);

    assert!(!h.client().is_trade_cleanup_eligible(&id));
    assert!(h.client().try_get_trade(&id).is_err());
    assert!(h.client().get_manifest(&id).is_none());
    assert_eq!(h.client().get_evidence_list(&id).len(), 0);
    assert!(h.client().get_trade_terms(&id).is_none());

    // Audit records survive cleanup.
    let receipt = h.client().get_settlement_receipt(&id).unwrap();
    assert_eq!(receipt.status, TradeStatus::Completed);
    assert!(h.client().get_dispute_record(&id).is_some());
    assert!(h.client().get_dispute_resolution(&id).is_some());
    assert_eq!(h.client().get_dispute_votes(&id).len(), 0);
}

#[test]
fn cleanup_rejects_active_trade() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    assert!(h.client().try_cleanup_closed_trade(&id).is_err());
    assert_eq!(h.client().get_trade(&id).status, TradeStatus::Funded);
}

#[test]
fn pending_timelock_operation_blocks_cleanup_eligibility() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    h.client().queue_clawback(&id, &1_000i128, &h.treasury);
    // Settle as cancelled through mutual cancel while the queued op is pending.
    h.client().cancel_trade(&id, &h.buyer);
    h.client().cancel_trade(&id, &h.seller);
    assert!(h.client().get_settlement_receipt(&id).is_some());
    assert!(!h.client().is_trade_cleanup_eligible(&id));
    assert!(h.client().try_cleanup_closed_trade(&id).is_err());
}

#[test]
fn frozen_flag_blocks_cleanup_eligibility() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    h.client().confirm_delivery(&id);
    h.client().release_funds(&id, &h.buyer);

    h.env.as_contract(&h.contract_id, || {
        h.env.storage()
            .persistent()
            .set(&DataKey::FrozenTrade(id), &true);
    });
    assert!(!h.client().is_trade_cleanup_eligible(&id));
    assert!(h.client().try_cleanup_closed_trade(&id).is_err());

    h.env.as_contract(&h.contract_id, || {
        h.env.storage()
            .persistent()
            .remove(&DataKey::FrozenTrade(id));
    });
    assert!(h.client().is_trade_cleanup_eligible(&id));
    h.client().cleanup_closed_trade(&id);
    let _ = &h.admin;
}
