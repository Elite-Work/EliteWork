//! Issue #809 — add migration guards for legacy trades with optional metadata.
extern crate std;

use amana_escrow::{
    CURRENT_SCHEMA_VERSION, CURRENT_TRADE_METADATA_VERSION, DataKey, TradeStatus, auth_invoke,
    test_fixture::AdminSignerFixture,
};
use soroban_sdk::{IntoVal, vec};

fn make_legacy(h: &AdminSignerFixture, id: u64) {
    h.env.as_contract(&h.contract_id, || {
        h.env.storage().persistent().remove(&DataKey::TradeTerms(id));
        h.env.storage()
            .persistent()
            .remove(&DataKey::ReleaseSequence(id));
        h.env.storage()
            .persistent()
            .remove(&DataKey::TradeMetadataVersion(id));
    });
}

#[test]
fn new_trades_carry_current_metadata_version() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    assert_eq!(
        h.client().get_trade_metadata_version(&id),
        CURRENT_TRADE_METADATA_VERSION
    );
    assert!(!h.client().needs_legacy_migration(&id));
    assert!(h.client().get_trade_terms(&id).is_some());
}

#[test]
fn migration_backfills_missing_optional_metadata_once() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    make_legacy(&h, id);

    assert_eq!(h.client().get_trade_metadata_version(&id), 0);
    assert!(h.client().needs_legacy_migration(&id));
    assert_eq!(h.client().get_trade_terms(&id), None);

    // Change live config before migration; backfill uses the legacy fallback
    // values that applied at migration time.
    h.client().update_fee_bps(&250u32);

    let migrated = h.client().migrate_legacy_trade(&id);
    assert!(migrated);
    assert_eq!(
        h.client().get_trade_metadata_version(&id),
        CURRENT_TRADE_METADATA_VERSION
    );
    assert!(!h.client().needs_legacy_migration(&id));

    let terms = h.client().get_trade_terms(&id).unwrap();
    assert_eq!(terms.token, h.token_id);
    assert_eq!(terms.fee_bps, 250);
    assert_eq!(terms.treasury, h.treasury);
    assert_eq!(h.client().get_trade_fee_bps(&id), 250);

    let sequence = h.client().get_release_sequence(&id);
    assert_eq!(sequence.trade_id, id);
    assert!(sequence.funded_at.is_some());

    // A second migration is rejected by the version guard.
    let second = h.client().try_migrate_legacy_trade(&id);
    assert!(second.is_err());
}

#[test]
fn migration_does_not_overwrite_existing_optional_metadata() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    make_legacy(&h, id);
    h.env.as_contract(&h.contract_id, || {
        h.env.storage().persistent().set(
            &DataKey::TradeTerms(id),
            &amana_escrow::TradeTerms {
                token: h.token_id.clone(),
                fee_bps: 77,
                treasury: h.treasury.clone(),
            },
        );
    });

    h.client().migrate_legacy_trade(&id);
    assert_eq!(h.client().get_trade_terms(&id).unwrap().fee_bps, 77);
    let _ = CURRENT_SCHEMA_VERSION;
}

#[test]
fn migration_rejects_unknown_trade() {
    let h = AdminSignerFixture::new();
    assert!(!h.client().needs_legacy_migration(&999_999u64));
    assert!(h.client().try_migrate_legacy_trade(&999_999u64).is_err());
}

#[test]
fn migration_requires_admin_authorization() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    make_legacy(&h, id);

    let args = vec![&h.env, id.into_val(&h.env)];
    let result = h
        .client()
        .mock_auths(&[auth_invoke!(
            &h,
            &h.stranger,
            "migrate_legacy_trade",
            args
        )])
        .try_migrate_legacy_trade(&id);
    assert!(result.is_err());
    assert_eq!(h.client().get_trade_metadata_version(&id), 0);
}

#[test]
fn legacy_terminal_trade_keeps_status_through_migration() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    h.client().confirm_delivery(&id);
    h.client().release_funds(&id, &h.buyer);
    make_legacy(&h, id);

    assert!(h.client().needs_legacy_migration(&id));
    h.client().migrate_legacy_trade(&id);
    assert_eq!(h.client().get_trade(&id).status, TradeStatus::Completed);
    assert!(h.client().get_settlement_receipt(&id).is_some());
}
