//! Issue #807 — reject unsuccessful token transfer results during settlement.
extern crate std;

use amana_escrow::{EscrowContract, EscrowContractClient, TradeStatus};
use soroban_sdk::{
    Address, Env, String as SStr, contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger},
};

#[contracttype]
#[derive(Clone)]
enum Key {
    Balance(Address),
    FailTransfer,
}

#[contract]
pub struct FailableToken;

#[contractimpl]
impl FailableToken {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let key = Key::Balance(to);
        let current: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(&key, &(current + amount));
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(id))
            .unwrap_or(0)
    }

    pub fn set_fail_transfer(env: Env, fail: bool) {
        env.storage().persistent().set(&Key::FailTransfer, &fail);
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        let fail: bool = env
            .storage()
            .persistent()
            .get(&Key::FailTransfer)
            .unwrap_or(false);
        assert!(!fail, "mock token rejected transfer");

        let from_key = Key::Balance(from);
        let to_key = Key::Balance(to);
        let from_balance: i128 = env.storage().persistent().get(&from_key).unwrap_or(0);
        assert!(from_balance >= amount, "insufficient balance");
        let to_balance: i128 = env.storage().persistent().get(&to_key).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&from_key, &(from_balance - amount));
        env.storage()
            .persistent()
            .set(&to_key, &(to_balance + amount));
    }
}

struct Harness {
    env: Env,
    contract_id: Address,
    token_id: Address,
    buyer: Address,
    seller: Address,
    mediator: Address,
    treasury: Address,
    admin: Address,
}

impl Harness {
    fn new() -> Self {
        let env = Env::default();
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
        let token_id = env.register(FailableToken, ());
        let client = EscrowContractClient::new(&env, &contract_id);
        client.initialize(&admin, &token_id, &treasury, &100u32, &token_id);
        client.add_mediator(&mediator);
        Self {
            env,
            contract_id,
            token_id,
            buyer,
            seller,
            mediator,
            treasury,
            admin,
        }
    }

    fn client(&self) -> EscrowContractClient<'_> {
        EscrowContractClient::new(&self.env, &self.contract_id)
    }

    fn token(&self) -> FailableTokenClient<'_> {
        FailableTokenClient::new(&self.env, &self.token_id)
    }

    fn funded_trade(&self, amount: i128) -> u64 {
        self.token().mint(&self.buyer, &amount);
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
fn successful_transfer_still_settles_release_and_dispute() {
    let h = Harness::new();
    let released = h.funded_trade(10_000);
    h.client().confirm_delivery(&released);
    h.client().release_funds(&released, &h.buyer);
    assert_eq!(h.token().balance(&h.seller), 9_900);
    assert!(matches!(
        h.client().get_trade(&released).status,
        TradeStatus::Completed
    ));

    let disputed = h.funded_trade(10_000);
    h.client().initiate_dispute(
        &disputed,
        &h.buyer,
        &SStr::from_str(&h.env, "QmTransferOk"),
    );
    h.client().resolve_dispute(&disputed, &h.mediator, &5_000u32);
    assert!(matches!(
        h.client().get_trade(&disputed).status,
        TradeStatus::Completed
    ));
    assert!(h.client().get_dispute_resolution(&disputed).is_some());
}

#[test]
fn failed_release_transfer_is_rejected_and_state_is_unchanged() {
    let h = Harness::new();
    let id = h.funded_trade(10_000);
    h.client().confirm_delivery(&id);
    h.token().set_fail_transfer(&true);

    let result = h.client().try_release_funds(&id, &h.buyer);
    assert!(result.is_err(), "failed transfer must reject settlement");
    assert!(matches!(
        h.client().get_trade(&id).status,
        TradeStatus::Delivered
    ));
    assert_eq!(h.client().get_settlement_receipt(&id), None);
    assert_eq!(h.token().balance(&h.seller), 0);
    assert_eq!(h.client().get_accrued_fees(), 0);
}

#[test]
fn failed_dispute_payout_transfer_is_rejected_and_state_is_unchanged() {
    let h = Harness::new();
    let id = h.funded_trade(10_000);
    h.client().initiate_dispute(
        &id,
        &h.buyer,
        &SStr::from_str(&h.env, "QmTransferFail"),
    );
    h.token().set_fail_transfer(&true);

    let result = h.client().try_resolve_dispute(&id, &h.mediator, &5_000u32);
    assert!(result.is_err(), "failed transfer must reject dispute payout");
    assert!(matches!(
        h.client().get_trade(&id).status,
        TradeStatus::Disputed
    ));
    assert_eq!(h.client().get_dispute_resolution(&id), None);
    assert_eq!(h.client().get_settlement_receipt(&id), None);
    assert_eq!(h.token().balance(&h.seller), 0);
    assert_eq!(h.token().balance(&h.buyer), 0);
}

#[test]
fn failed_refund_transfer_is_rejected_and_state_is_unchanged() {
    let h = Harness::new();
    let id = h.funded_trade(10_000);
    h.token().set_fail_transfer(&true);

    let cancelled = h.client().try_cancel_trade(&id, &h.admin);
    assert!(cancelled.is_err(), "failed refund must reject cancellation");
    assert!(matches!(
        h.client().get_trade(&id).status,
        TradeStatus::Funded
    ));
    assert_eq!(h.client().get_settlement_receipt(&id), None);
    assert_eq!(h.token().balance(&h.buyer), 0);
    let _ = &h.treasury;
}
