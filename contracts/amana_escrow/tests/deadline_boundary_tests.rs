//! Issue #800 — deadline expiry checks use consistent ledger timestamp
//! boundaries across create, extend, and claim.
extern crate std;

use amana_escrow::{EscrowContract, EscrowContractClient};
use soroban_sdk::{
    Address, Env,
    testutils::{Address as _, EnvTestConfig, Ledger},
    token,
};

struct Harness {
    env: Env,
    contract_id: Address,
    token_id: Address,
    buyer: Address,
    seller: Address,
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
        let contract_id = env.register(EscrowContract, ());
        let token_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        EscrowContractClient::new(&env, &contract_id)
            .initialize(&admin, &token_id, &treasury, &100u32, &token_id);

        Self {
            env,
            contract_id,
            token_id,
            buyer,
            seller,
        }
    }

    fn client(&self) -> EscrowContractClient<'_> {
        EscrowContractClient::new(&self.env, &self.contract_id)
    }

    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    fn mint(&self, amount: i128) {
        token::StellarAssetClient::new(&self.env, &self.token_id).mint(&self.buyer, &amount);
    }

    fn create_with_deadline(&self, amount: i128, deadline: u64) -> u64 {
        self.mint(amount);
        self.client().create_trade(
            &self.buyer,
            &self.seller,
            &amount,
            &5000u32,
            &5000u32,
            &Some(deadline),
        )
    }

    fn funded_with_deadline(&self, amount: i128, deadline: u64) -> u64 {
        let id = self.create_with_deadline(amount, deadline);
        self.client().deposit(&id);
        id
    }
}

#[test]
fn create_trade_rejects_deadline_equal_to_ledger_timestamp() {
    let h = Harness::new();
    let now = h.now();
    h.mint(1_000);
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        h.client().create_trade(
            &h.buyer,
            &h.seller,
            &1_000i128,
            &5000u32,
            &5000u32,
            &Some(now),
        );
    }));
    assert!(result.is_err(), "deadline equal to now is already expired");

    let id = h.create_with_deadline(1_000, now + 1);
    assert_eq!(h.client().get_trade(&id).expires_at, Some(now + 1));
}

#[test]
fn expiry_refund_is_rejected_one_second_before_deadline_and_allowed_at_boundary() {
    let h = Harness::new();
    let deadline = h.now() + 3_600;
    let id = h.funded_with_deadline(1_000, deadline);

    h.env.ledger().with_mut(|l| l.timestamp = deadline - 1);
    let early = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        h.client().claim_expiry_refund(&id, &h.buyer);
    }));
    assert!(early.is_err(), "one second before the deadline is not expired");

    h.env.ledger().with_mut(|l| l.timestamp = deadline);
    h.client().claim_expiry_refund(&id, &h.buyer);
    let tok = token::Client::new(&h.env, &h.token_id);
    assert_eq!(tok.balance(&h.buyer), 1_000);
}

#[test]
fn expiry_refund_allows_deadline_at_max_ledger_timestamp() {
    let h = Harness::new();
    let max = u64::MAX;
    h.env.ledger().with_mut(|l| l.timestamp = max - 1);
    let id = h.funded_with_deadline(1_000, max);

    h.env.ledger().with_mut(|l| l.timestamp = max);
    h.client().claim_expiry_refund(&id, &h.buyer);
    let tok = token::Client::new(&h.env, &h.token_id);
    assert_eq!(tok.balance(&h.buyer), 1_000);
}

#[test]
fn extend_deadline_rejects_exact_boundary_and_allows_one_second_before() {
    let h = Harness::new();
    let deadline = h.now() + 3_600;
    let id = h.funded_with_deadline(1_000, deadline);

    h.env.ledger().with_mut(|l| l.timestamp = deadline - 1);
    h.client().extend_deadline(&id, &(deadline + 100));
    assert_eq!(
        h.client().get_trade(&id).expires_at,
        Some(deadline + 100)
    );

    let h2 = Harness::new();
    let deadline2 = h2.now() + 3_600;
    let id2 = h2.funded_with_deadline(1_000, deadline2);
    h2.env.ledger().with_mut(|l| l.timestamp = deadline2);
    let at_boundary = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        h2.client().extend_deadline(&id2, &(deadline2 + 100));
    }));
    assert!(
        at_boundary.is_err(),
        "deadline equal to now cannot be extended"
    );
}

#[test]
fn extend_deadline_rejects_new_deadline_equal_to_ledger_timestamp() {
    let h = Harness::new();
    let now = h.now();
    let deadline = now + 3_600;
    let id = h.funded_with_deadline(1_000, deadline);

    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        h.client().extend_deadline(&id, &now);
    }));
    assert!(result.is_err(), "new deadline equal to now is not future");
}
