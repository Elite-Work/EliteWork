//! Issue #798 — emit and persist a unique settlement receipt identifier for
//! every terminal trade outcome.
extern crate std;

use amana_escrow::{DataKey, EscrowContract, EscrowContractClient, TradeStatus};
use soroban_sdk::{
    Address, Env, IntoVal, String as SStr, Symbol,
    testutils::{Address as _, EnvTestConfig, Events, Ledger},
    token,
    xdr::ContractEventBody,
};

struct Harness {
    env: Env,
    contract_id: Address,
    token_id: Address,
    admin: Address,
    buyer: Address,
    seller: Address,
    treasury: Address,
    mediator: Address,
}

impl Harness {
    fn new() -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        env.ledger().with_mut(|l| {
            l.timestamp = 1_700_000_000;
            l.sequence_number = 100;
        });

        let admin = Address::generate(&env);
        let buyer = Address::generate(&env);
        let seller = Address::generate(&env);
        let treasury = Address::generate(&env);
        let mediator = Address::generate(&env);
        let contract_id = env.register(EscrowContract, ());
        let token_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();

        let client = EscrowContractClient::new(&env, &contract_id);
        client.initialize(&admin, &token_id, &treasury, &100u32, &token_id);
        client.add_mediator(&mediator);

        Self {
            env,
            contract_id,
            token_id,
            admin,
            buyer,
            seller,
            treasury,
            mediator,
        }
    }

    fn client(&self) -> EscrowContractClient<'_> {
        EscrowContractClient::new(&self.env, &self.contract_id)
    }

    fn mint(&self, to: &Address, amount: i128) {
        token::StellarAssetClient::new(&self.env, &self.token_id).mint(to, &amount);
    }

    fn funded_trade(&self, amount: i128, deadline: Option<u64>) -> u64 {
        self.mint(&self.buyer, amount);
        let id = self.client().create_trade(
            &self.buyer,
            &self.seller,
            &amount,
            &5000u32,
            &5000u32,
            &deadline,
        );
        self.client().deposit(&id);
        id
    }
}

fn has_topic(env: &Env, topic: &str) -> bool {
    let expected = Symbol::new(env, topic);
    env.events().all().events().iter().any(|event| {
        let ContractEventBody::V0(v0) = &event.body;
        v0.topics
            .first()
            .is_some_and(|value| value == &expected.clone().into_val(env))
    })
}

#[test]
fn release_issues_unique_receipt_and_emits_event() {
    let h = Harness::new();
    let t1 = h.funded_trade(10_000, None);
    let t2 = h.funded_trade(10_000, None);

    assert_eq!(h.client().get_settlement_receipt(&t1), None);
    assert_eq!(h.client().get_settlement_receipt_id(&t1), None);

    h.client().confirm_delivery(&t1);
    h.client().release_funds(&t1, &h.buyer);
    assert!(has_topic(&h.env, "STLRCP"));
    assert!(has_topic(&h.env, "RELSD"), "lifecycle event must remain last");

    let r1 = h.client().get_settlement_receipt(&t1).unwrap();
    assert_eq!(r1.receipt_id, 1);
    assert_eq!(r1.trade_id, t1);
    assert_eq!(r1.status, TradeStatus::Completed);
    assert_eq!(h.client().get_receipt_id(&t1), Some(1));

    h.client().confirm_delivery(&t2);
    h.client().release_funds(&t2, &h.buyer);
    let r2 = h.client().get_settlement_receipt(&t2).unwrap();
    assert_eq!(r2.receipt_id, 2);
    assert_ne!(r1.receipt_id, r2.receipt_id);
    assert_eq!(h.client().get_settlement_receipt(&t1).unwrap(), r1);
}

#[test]
fn every_terminal_outcome_gets_a_distinct_receipt() {
    let h = Harness::new();
    let mut receipts = std::vec::Vec::new();

    // Release -> Completed
    let released = h.funded_trade(10_000, None);
    h.client().confirm_delivery(&released);
    h.client().release_funds(&released, &h.buyer);
    receipts.push(h.client().get_settlement_receipt_id(&released).unwrap());

    // Dispute resolution -> Completed
    let disputed = h.funded_trade(10_000, None);
    h.client().initiate_dispute(
        &disputed,
        &h.buyer,
        &SStr::from_str(&h.env, "QmReceiptDispute"),
    );
    h.client().resolve_dispute(&disputed, &h.mediator, &5_000u32);
    receipts.push(h.client().get_settlement_receipt_id(&disputed).unwrap());

    // Buyer cancellation -> Cancelled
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
    receipts.push(h.client().get_settlement_receipt_id(&cancelled).unwrap());

    // Mutual funded cancel -> Cancelled
    let mutual = h.funded_trade(10_000, None);
    h.client().cancel_trade(&mutual, &h.buyer);
    h.client().cancel_trade(&mutual, &h.seller);
    receipts.push(h.client().get_settlement_receipt_id(&mutual).unwrap());

    // Seller refund -> Cancelled
    let refunded = h.funded_trade(10_000, None);
    h.client().refund(&refunded);
    receipts.push(h.client().get_settlement_receipt_id(&refunded).unwrap());

    // Deadline expiry -> Cancelled
    let deadline = h.env.ledger().timestamp() + 100;
    let expired = h.funded_trade(10_000, Some(deadline));
    h.env.ledger().with_mut(|l| l.timestamp = deadline);
    h.client().claim_expiry_refund(&expired, &h.buyer);
    receipts.push(h.client().get_settlement_receipt_id(&expired).unwrap());

    // Full admin clawback -> Cancelled
    let clawed = h.funded_trade(10_000, None);
    h.client().admin_clawback(&clawed, &10_000i128, &h.treasury);
    receipts.push(h.client().get_settlement_receipt_id(&clawed).unwrap());

    for (i, rid) in receipts.iter().enumerate() {
        assert_eq!(
            *rid,
            (i + 1) as u64,
            "receipt identifiers must be unique and monotonic"
        );
        for other in receipts.iter().skip(i + 1) {
            assert_ne!(rid, other);
        }
    }

    let cancelled_receipt = h.client().get_settlement_receipt(&cancelled).unwrap();
    assert_eq!(cancelled_receipt.status, TradeStatus::Cancelled);

    // Full clawback and expiry also emit the receipt event alongside their
    // existing lifecycle events; both queries stay stable.
    assert_eq!(h.client().get_settlement_receipt(&clawed).unwrap().trade_id, clawed);
}

#[test]
fn partial_clawback_does_not_issue_receipt_until_terminal() {
    let h = Harness::new();
    let trade = h.funded_trade(10_000, None);

    h.client().admin_clawback(&trade, &3_000i128, &h.treasury);
    assert_eq!(h.client().get_trade(&trade).status, TradeStatus::Funded);
    assert_eq!(h.client().get_settlement_receipt(&trade), None);

    h.client().admin_clawback(&trade, &7_000i128, &h.treasury);
    assert_eq!(h.client().get_trade(&trade).status, TradeStatus::Cancelled);
    let receipt = h.client().get_settlement_receipt(&trade).unwrap();
    assert_eq!(receipt.status, TradeStatus::Cancelled);
    assert_eq!(receipt.receipt_id, 1);
}

#[test]
fn receipt_storage_key_is_independent_from_trade_key() {
    let h = Harness::new();
    let trade = h.funded_trade(10_000, None);
    h.client().confirm_delivery(&trade);
    h.client().release_funds(&trade, &h.buyer);

    h.env.as_contract(&h.contract_id, || {
        assert!(h.env.storage().persistent().has(&DataKey::SettlementReceipt(trade)));
        assert!(h.env.storage().persistent().has(&DataKey::Trade(trade)));
    });
    let _ = h.admin;
}
