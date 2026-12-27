//! Issue #806 — preserve mediator assignment snapshots in dispute resolution records.
extern crate std;

use amana_escrow::{EscrowContractClient, test_fixture::AdminSignerFixture};
use soroban_sdk::{String as SStr, testutils::Address as _, testutils::Ledger};

fn dispute_trade(h: &AdminSignerFixture, amount: i128) -> u64 {
    let id = h.funded_trade(amount);
    h.client().initiate_dispute(
        &id,
        &h.buyer,
        &SStr::from_str(&h.env, "QmSnapshotDispute"),
    );
    id
}

#[test]
fn single_mediator_resolution_persists_assignment_snapshot() {
    let h = AdminSignerFixture::new();
    h.client().set_mediator_weight(&h.mediator, &4u32);
    let id = dispute_trade(&h, 10_000);

    h.client().resolve_dispute(&id, &h.mediator, &7_000u32);

    let record = h
        .client()
        .get_dispute_resolution(&id)
        .expect("resolution record must exist");
    assert_eq!(record.trade_id, id);
    assert_eq!(record.mediator, h.mediator);
    assert_eq!(record.mediator_weight, 4);
    assert_eq!(record.seller_gets_bps, 7_000);
    assert_eq!(record.seller_payout, 8_415);
    assert_eq!(record.buyer_refund, 1_500);
    assert_eq!(record.fee_amount, 85);
    assert!(!record.via_quorum);
    assert_eq!(record.mediator_snapshots.len(), 1);
    let snapshot = record.mediator_snapshots.get(0).unwrap();
    assert_eq!(snapshot.mediator, h.mediator);
    assert_eq!(snapshot.weight, 4);

    // Later registry and weight changes must not rewrite the stored snapshot.
    h.client().set_mediator_weight(&h.mediator, &9u32);
    h.client().remove_mediator(&h.mediator);

    let after = h.client().get_dispute_resolution(&id).unwrap();
    assert_eq!(after, record);
    assert_eq!(after.mediator_weight, 4);
    assert_eq!(after.mediator_snapshots.get(0).unwrap().mediator, h.mediator);
}

#[test]
fn quorum_resolution_snapshots_all_voting_mediators() {
    let h = AdminSignerFixture::new();
    let m1 = h.mediator.clone();
    let m2 = soroban_sdk::Address::generate(&h.env);
    let m3 = soroban_sdk::Address::generate(&h.env);
    h.client().add_mediator(&m2);
    h.client().add_mediator(&m3);
    h.client().set_mediator_weight(&m2, &2u32);

    h.client()
        .set_quorum_config(&true, &1_000i128, &3u32, &600u64, &1u32);

    let id = dispute_trade(&h, 10_000);
    let rationale = SStr::from_str(&h.env, "QmQuorumSnapshot");

    h.client()
        .cast_dispute_vote(&id, &m1, &6_000u32, &rationale);
    // m2's weight of 2 brings 6000 to the required weight of 3 and settles.
    h.client()
        .cast_dispute_vote(&id, &m2, &6_000u32, &rationale);

    let record = h.client().get_dispute_resolution(&id).unwrap();
    assert!(record.via_quorum);
    assert_eq!(record.mediator, m1);
    assert_eq!(record.mediator_weight, 1);
    assert_eq!(record.seller_gets_bps, 6_000);
    assert_eq!(record.mediator_snapshots.len(), 2);
    assert_eq!(record.mediator_snapshots.get(0).unwrap().mediator, m1);
    assert_eq!(record.mediator_snapshots.get(0).unwrap().weight, 1);
    assert_eq!(record.mediator_snapshots.get(1).unwrap().mediator, m2);
    assert_eq!(record.mediator_snapshots.get(1).unwrap().weight, 2);

    // Even after the roster changes, the snapshot of both voters remains.
    h.client().remove_mediator(&m1);
    h.client().remove_mediator(&m2);
    let after = h.client().get_dispute_resolution(&id).unwrap();
    assert_eq!(after.mediator_snapshots.len(), 2);
    assert_eq!(after.mediator_snapshots.get(1).unwrap().weight, 2);
}

#[test]
fn fallback_resolution_preserves_all_votes_snapshot() {
    let h = AdminSignerFixture::new();
    let m1 = h.mediator.clone();
    let m2 = soroban_sdk::Address::generate(&h.env);
    h.client().add_mediator(&m2);

    // Required weight 5 is unreachable with two unit-weight voters.
    h.client()
        .set_quorum_config(&true, &1_000i128, &5u32, &600u64, &1u32);

    let id = dispute_trade(&h, 10_000);
    let rationale = SStr::from_str(&h.env, "QmFallbackSnapshot");
    h.client()
        .cast_dispute_vote(&id, &m1, &6_000u32, &rationale);
    h.client()
        .cast_dispute_vote(&id, &m2, &7_000u32, &rationale);

    assert_eq!(h.client().get_dispute_resolution(&id), None);

    h.env.ledger().with_mut(|l| l.timestamp += 600);
    let client = EscrowContractClient::new(&h.env, &h.contract_id);
    client.resolve_dispute_by_fallback(&id, &h.buyer);

    let record = client.get_dispute_resolution(&id).unwrap();
    assert!(record.via_quorum);
    // Tie resolves to the lowest seller_gets_bps, voted by m1.
    assert_eq!(record.seller_gets_bps, 6_000);
    assert_eq!(record.mediator, m1);
    assert_eq!(record.mediator_snapshots.len(), 2);
}

#[test]
fn non_disputed_trade_has_no_resolution_snapshot() {
    let h = AdminSignerFixture::new();
    let id = h.funded_trade(10_000);
    assert_eq!(h.client().get_dispute_resolution(&id), None);
}
