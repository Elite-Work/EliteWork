//! Issue #799 — reject state transitions after a trade reaches a terminal state.
extern crate std;

use amana_escrow::{EscrowContract, EscrowContractClient, TradeStatus};
use soroban_sdk::{
    Address, Env, String as SStr, Vec,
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

    fn completed_trade(&self, amount: i128, deadline: Option<u64>) -> u64 {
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
        self.client().confirm_delivery(&id);
        self.client().release_funds(&id, &self.buyer);
        id
    }

    fn cancelled_trade(&self, amount: i128) -> u64 {
        self.mint(&self.buyer, amount);
        let id = self.client().create_trade(
            &self.buyer,
            &self.seller,
            &amount,
            &5000u32,
            &5000u32,
            &None,
        );
        self.client().cancel_by_buyer(&id);
        id
    }
}

fn assert_rejected<F: FnOnce()>(label: &str, f: F) {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    assert!(result.is_err(), "{label} must be rejected for a terminal trade");
}

#[test]
fn terminal_trades_reject_admin_state_operations() {
    let h = Harness::new();
    let completed = h.completed_trade(10_000, None);
    let cancelled = h.cancelled_trade(1_000);

    for trade in [completed, cancelled] {
        assert_rejected("freeze_trade", || h.client().freeze_trade(&trade));
        assert_rejected("unfreeze_trade", || h.client().unfreeze_trade(&trade));
        assert_rejected("queue_clawback", || {
            h.client().queue_clawback(&trade, &100i128, &h.treasury);
        });
        assert_rejected("admin_clawback", || {
            h.client().admin_clawback(&trade, &100i128, &h.treasury);
        });
    }

    assert!(matches!(
        h.client().get_trade(&completed).status,
        TradeStatus::Completed
    ));
    assert!(matches!(
        h.client().get_trade(&cancelled).status,
        TradeStatus::Cancelled
    ));
    assert!(!h.client().is_trade_frozen(&completed));
    assert!(!h.client().is_trade_frozen(&cancelled));
}

#[test]
fn completed_trade_rejects_every_lifecycle_transition() {
    let h = Harness::new();
    let trade = h.completed_trade(10_000, None);
    let reason = SStr::from_str(&h.env, "QmTerminal");
    let path = Vec::new(&h.env);

    assert_rejected("deposit", || h.client().deposit(&trade));
    assert_rejected("deposit_with_path", || {
        h.client().deposit_with_path(&trade, &h.buyer, &100i128, &100i128, &path);
    });
    assert_rejected("finalize_path_payment", || {
        h.client().finalize_path_payment(&trade, &h.buyer);
    });
    assert_rejected("confirm_delivery", || h.client().confirm_delivery(&trade));
    assert_rejected("release_funds", || {
        h.client().release_funds(&trade, &h.buyer);
    });
    assert_rejected("initiate_dispute", || {
        h.client().initiate_dispute(&trade, &h.buyer, &reason);
    });
    assert_rejected("resolve_dispute", || {
        h.client().resolve_dispute(&trade, &h.mediator, &5_000u32);
    });
    assert_rejected("resolve_dispute_by_fallback", || {
        h.client().resolve_dispute_by_fallback(&trade, &h.buyer);
    });
    assert_rejected("cast_dispute_vote", || {
        h.client().cast_dispute_vote(&trade, &h.mediator, &5_000u32, &reason);
    });
    assert_rejected("submit_evidence", || {
        h.client().submit_evidence(&trade, &h.buyer, &reason, &reason);
    });
    assert_rejected("submit_video_proof", || {
        h.client().submit_video_proof(&trade, &h.buyer, &reason);
    });
    assert_rejected("submit_manifest", || {
        h.client().submit_manifest(&trade, &h.seller, &reason, &reason);
    });
    assert_rejected("cancel_trade", || {
        h.client().cancel_trade(&trade, &h.admin);
    });
    assert_rejected("cancel_by_buyer", || h.client().cancel_by_buyer(&trade));
    assert_rejected("refund", || h.client().refund(&trade));
    assert_rejected("claim_expiry_refund", || {
        h.client().claim_expiry_refund(&trade, &h.buyer);
    });
    assert_rejected("extend_deadline", || {
        h.client().extend_deadline(&trade, &(h.env.ledger().timestamp() + 1_000));
    });
}

#[test]
fn cancelled_trade_rejects_lifecycle_and_metadata_operations() {
    let h = Harness::new();
    let trade = h.cancelled_trade(1_000);
    let reason = SStr::from_str(&h.env, "QmCancelled");

    assert_rejected("deposit", || h.client().deposit(&trade));
    assert_rejected("confirm_delivery", || h.client().confirm_delivery(&trade));
    assert_rejected("release_funds", || {
        h.client().release_funds(&trade, &h.buyer);
    });
    assert_rejected("initiate_dispute", || {
        h.client().initiate_dispute(&trade, &h.buyer, &reason);
    });
    assert_rejected("submit_manifest", || {
        h.client().submit_manifest(&trade, &h.seller, &reason, &reason);
    });
    assert_rejected("submit_video_proof", || {
        h.client().submit_video_proof(&trade, &h.buyer, &reason);
    });
    assert_rejected("submit_evidence", || {
        h.client().submit_evidence(&trade, &h.buyer, &reason, &reason);
    });
    assert_rejected("refund", || h.client().refund(&trade));
    assert_rejected("cancel_trade", || {
        h.client().cancel_trade(&trade, &h.admin);
    });
    assert_rejected("cancel_by_buyer", || h.client().cancel_by_buyer(&trade));

    assert!(matches!(
        h.client().get_trade(&trade).status,
        TradeStatus::Cancelled
    ));
}

#[test]
fn queued_clawback_cannot_execute_after_trade_becomes_terminal() {
    let h = Harness::new();
    h.mint(&h.buyer, 10_000);
    let trade = h.client().create_trade(
        &h.buyer,
        &h.seller,
        &10_000i128,
        &5000u32,
        &5000u32,
        &None,
    );
    h.client().deposit(&trade);
    let op_id = h
        .client()
        .queue_clawback(&trade, &1_000i128, &h.treasury);

    // Complete the trade before the timelock becomes ready.
    h.client().confirm_delivery(&trade);
    h.client().release_funds(&trade, &h.buyer);
    h.env.ledger().with_mut(|l| l.timestamp += 2 * 24 * 60 * 60);

    assert_rejected("execute_clawback", || {
        h.client().execute_clawback(&op_id);
    });
}
