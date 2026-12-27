//! #796 fee basis-point bounds at initialize, #801 dispute outcome vs funded escrow.
#![cfg(test)]

use amana_escrow::{EscrowContract, EscrowContractClient, MAX_FEE_BPS};
use soroban_sdk::{
    testutils::Address as _, token, Address, Env, String as SStr,
};

fn base(env: &Env) -> (EscrowContractClient<'_>, Address, Address, Address) {
    env.mock_all_auths();
    let id = env.register(EscrowContract, ());
    let client = EscrowContractClient::new(env, &id);
    let admin = Address::generate(env);
    let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
    (client, admin, Address::generate(env), token)
}

#[test]
fn initialize_accepts_zero_and_max_fee() {
    for bps in [0u32, MAX_FEE_BPS] {
        let env = Env::default();
        let (c, admin, treasury, token) = base(&env);
        c.initialize(&admin, &token, &treasury, &bps, &token);
        assert_eq!(c.get_fee_bps(), bps);
    }
}

#[test]
#[should_panic(expected = "fee_bps must not exceed MAX_FEE_BPS")]
fn initialize_rejects_fee_just_over_max() {
    let env = Env::default();
    let (c, admin, treasury, token) = base(&env);
    c.initialize(&admin, &token, &treasury, &(MAX_FEE_BPS + 1), &token);
}

#[test]
#[should_panic(expected = "fee_bps must not exceed MAX_FEE_BPS")]
fn initialize_rejects_legacy_10000_fee() {
    let env = Env::default();
    let (c, admin, treasury, token) = base(&env);
    c.initialize(&admin, &token, &treasury, &10_000u32, &token);
}

fn disputed(env: &Env, amount: i128) -> (EscrowContractClient<'_>, Address, Address, Address, u64) {
    let (c, admin, treasury, token) = base(env);
    c.initialize(&admin, &token, &treasury, &100u32, &token);
    let buyer = Address::generate(env);
    let seller = Address::generate(env);
    token::StellarAssetClient::new(env, &token).mint(&buyer, &amount);
    let tid = c.create_trade(&buyer, &seller, &amount, &5000u32, &5000u32, &None);
    c.deposit(&tid);
    c.initiate_dispute(&tid, &buyer, &SStr::from_str(env, "QmReason"));
    let mediator = Address::generate(env);
    c.set_mediator(&mediator);
    (c, token, seller, mediator, tid)
}

#[test]
fn resolve_dispute_pays_out_funded_amount() {
    let env = Env::default();
    let (c, token, seller, mediator, tid) = disputed(&env, 1_000);
    c.resolve_dispute(&tid, &mediator, &10_000u32);
    // 1% fee on 1_000 is withheld from the seller.
    assert_eq!(token::Client::new(&env, &token).balance(&seller), 990);
}

#[test]
#[should_panic(expected = "InsufficientEscrowBalance")]
fn resolve_dispute_rejects_underfunded_escrow() {
    let env = Env::default();
    let (c, token, _seller, mediator, tid) = disputed(&env, 1_000);
    let sink = Address::generate(&env);
    env.as_contract(&c.address, || {
        token::Client::new(&env, &token).transfer(&c.address, &sink, &1);
    });
    c.resolve_dispute(&tid, &mediator, &5_000u32);
}

#[test]
#[should_panic(expected = "seller_gets_bps must be <= 10_000")]
fn resolve_dispute_rejects_out_of_range_bps() {
    let env = Env::default();
    let (c, _token, _seller, mediator, tid) = disputed(&env, 1_000);
    c.resolve_dispute(&tid, &mediator, &10_001u32);
}
