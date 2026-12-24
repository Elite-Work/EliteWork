//! Issue #797 — preserve token and fee terms for existing trades after
//! configuration changes.
extern crate std;

use amana_escrow::{DataKey, EscrowContract, EscrowContractClient, TradeStatus};
use soroban_sdk::{
    Address, Env, String as SStr,
    testutils::{Address as _, EnvTestConfig, Ledger},
    token,
};

struct Harness {
    env: Env,
    contract_id: Address,
    token_id: Address,
    admin: Address,
    buyer: Address,
    seller: Address,
    mediator: Address,
}

impl Harness {
    fn new(fee_bps: u32) -> Self {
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
        let mediator = Address::generate(&env);
        let treasury = Address::generate(&env);
        let contract_id = env.register(EscrowContract, ());
        let token_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();

        let client = EscrowContractClient::new(&env, &contract_id);
        client.initialize(&admin, &token_id, &treasury, &fee_bps, &token_id);
        client.add_mediator(&mediator);

        Self {
            env,
            contract_id,
            token_id,
            admin,
            buyer,
            seller,
            mediator,
        }
    }

    fn client(&self) -> EscrowContractClient<'_> {
        EscrowContractClient::new(&self.env, &self.contract_id)
    }

    fn mint(&self, to: &Address, amount: i128) {
        token::StellarAssetClient::new(&self.env, &self.token_id).mint(to, &amount);
    }

    fn funded_trade(&self, amount: i128) -> u64 {
        self.mint(&self.buyer, amount);
        let id = self.client().create_trade(
            &self.buyer,
            &self.seller,
            &amount,
            &5000u32,
            &5000u32,
            &None,
        );
        self.client().deposit(&id);
        id
    }
}

#[test]
fn fee_update_does_not_change_existing_release_trade() {
    let h = Harness::new(100);
    let amount = 10_000i128;
    let old_trade = h.funded_trade(amount);

    let old_terms = h.client().get_trade_terms(&old_trade).unwrap();
    assert_eq!(old_terms.fee_bps, 100);
    assert_eq!(old_terms.token, h.token_id);
    assert_eq!(h.client().get_trade_fee_bps(&old_trade), 100);

    h.client().update_fee_bps(&500u32);
    let new_trade = h.funded_trade(amount);

    assert_eq!(h.client().get_trade_terms(&new_trade).unwrap().fee_bps, 500);
    assert_eq!(h.client().get_trade_fee_bps(&new_trade), 500);

    h.client().confirm_delivery(&old_trade);
    h.client().release_funds(&old_trade, &h.buyer);
    h.client().confirm_delivery(&new_trade);
    h.client().release_funds(&new_trade, &h.buyer);

    let tok = token::Client::new(&h.env, &h.token_id);
    assert_eq!(
        tok.balance(&h.seller),
        9_900 + 9_500,
        "old trade must keep 1% fee and new trade must use 5% fee"
    );
    assert_eq!(h.client().get_accrued_fees(), 100 + 500);
}

#[test]
fn fee_update_does_not_change_existing_disputed_trade() {
    let h = Harness::new(100);
    let amount = 10_000i128;
    let old_trade = h.funded_trade(amount);
    let reason = SStr::from_str(&h.env, "QmFeeTermsDispute");
    h.client().initiate_dispute(&old_trade, &h.buyer, &reason);

    h.client().update_fee_bps(&500u32);
    h.client().resolve_dispute(&old_trade, &h.mediator, &5_000u32);

    // 50/50 loss split on seller_gets_bps=5000: seller_raw=7500.
    // Captured 1% fee is 75; the later 50% change must not apply.
    let tok = token::Client::new(&h.env, &h.token_id);
    assert_eq!(tok.balance(&h.seller), 7_425);
    assert_eq!(h.client().get_accrued_fees(), 75);
    assert_eq!(
        h.client().get_trade(&old_trade).status,
        TradeStatus::Completed
    );
}

#[test]
fn token_config_change_does_not_change_existing_trade_settlement_token() {
    let h = Harness::new(100);
    let amount = 10_000i128;
    let old_trade = h.funded_trade(amount);

    let other_admin = Address::generate(&h.env);
    let other_token = h
        .env
        .register_stellar_asset_contract_v2(other_admin)
        .address();

    // Simulate a live token pointer change. Existing trades use their captured
    // token terms, never the new contract-level pointer.
    h.env.as_contract(&h.contract_id, || {
        h.env
            .storage()
            .instance()
            .set(&DataKey::CngnContract, &other_token);
    });

    assert_eq!(
        h.client().get_trade_terms(&old_trade).unwrap().token,
        h.token_id
    );
    h.client().confirm_delivery(&old_trade);
    h.client().release_funds(&old_trade, &h.buyer);

    let old_tok = token::Client::new(&h.env, &h.token_id);
    let new_tok = token::Client::new(&h.env, &other_token);
    assert_eq!(old_tok.balance(&h.seller), 9_900);
    assert_eq!(new_tok.balance(&h.seller), 0);
    let _ = h.admin;
}
