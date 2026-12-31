#![allow(dead_code)]
use mobsters_enterpise::types::{
    AttackMethod, BountyReward, Enterprise, UnitForce, UnitType, ONE_USDC,
};
use mobsters_enterpise::{MobstersEnterpiseContract, MobstersEnterpiseContractClient};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{token, Address, Env, String};

/// Shared integration test harness for `mobsters-enterpise`.
pub struct Harness<'a> {
    pub env: Env,
    pub admin: Address,
    pub dev_fee: Address,
    pub bot_thief: Address,
    pub usdc_id: Address,
    pub contract_id: Address,
    pub client: MobstersEnterpiseContractClient<'a>,
}

impl<'a> Harness<'a> {
    /// Creates a fresh Soroban test environment with a SEP-41 USDC token,
    /// initialized `mobsters-enterpise` contract, and mocked auths.
    pub fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.timestamp = 1_700_000_000;
            li.sequence_number = 100;
        });

        let admin = Address::generate(&env);
        let dev_fee = Address::generate(&env);
        let bot_thief = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let usdc_sac = env.register_stellar_asset_contract_v2(token_admin);
        let usdc_id = usdc_sac.address();

        let contract_id = env.register(MobstersEnterpiseContract, ());
        let client = MobstersEnterpiseContractClient::new(&env, &contract_id);

        client.initialize(
            &admin,
            &usdc_id,
            &bot_thief,
            &String::from_str(&env, "Velvet Syndicate"),
            &dev_fee,
            &None,
        );

        Self {
            env,
            admin,
            dev_fee,
            bot_thief,
            usdc_id,
            contract_id,
            client,
        }
    }

    pub fn token(&self) -> token::Client<'_> {
        token::Client::new(&self.env, &self.usdc_id)
    }

    pub fn token_admin(&self) -> token::StellarAssetClient<'_> {
        token::StellarAssetClient::new(&self.env, &self.usdc_id)
    }

    pub fn mint_usdc(&self, to: &Address, amount: i128) {
        self.token_admin().mint(to, &amount);
    }

    pub fn advance_secs(&self, secs: u64) {
        self.env.ledger().with_mut(|li| {
            li.timestamp += secs;
            li.sequence_number += 1;
        });
    }

    pub fn create_player(&self, name: &str, deposit_usdc: i128) -> Address {
        let player = Address::generate(&self.env);
        self.mint_usdc(&player, deposit_usdc);
        self.client
            .create_enterprise(&player, &String::from_str(&self.env, name), &deposit_usdc);
        player
    }

    pub fn fund_bounty(&self, amount_usdc: i128) {
        let sponsor = Address::generate(&self.env);
        self.mint_usdc(&sponsor, amount_usdc);
        self.client.fund_bounty_pool(&sponsor, &amount_usdc);
    }

    /// Asserts exact 1:1 USDC conservation across contract balance, all enterprises,
    /// bounty pool, and Bot Thief rebuild budget.
    pub fn assert_strict_solvency(&self) {
        let report = self.client.get_solvency();
        assert!(report.is_solvent, "contract must always be solvent");
        assert_eq!(
            report.contract_usdc_balance, report.required_balance,
            "exact 1:1 USDC conservation violated: balance={} required={}",
            report.contract_usdc_balance, report.required_balance
        );

        let config = self.client.get_config();
        let enterprises = self.client.list_enterprises();
        let mut sum_cash: i128 = 0;
        let mut unsettled_count: u32 = 0;
        for pub_ent in enterprises.iter() {
            let full: Enterprise = self.client.get_my_enterprise(&pub_ent.owner);
            assert!(full.cash >= 0, "enterprise cash must never be negative");
            assert!(
                full.locked_cash <= full.cash,
                "locked_cash ({}) must never exceed cash ({})",
                full.locked_cash,
                full.cash
            );
            assert!(
                full.turns <= mobsters_enterpise::types::MAX_TURNS,
                "turns ({}) exceeded MAX_TURNS",
                full.turns
            );
            if !full.settled {
                sum_cash += full.cash;
                unsettled_count += 1;
            }
        }

        assert_eq!(
            sum_cash, config.total_player_cash,
            "sum of enterprise cash must equal config.total_player_cash"
        );
        assert_eq!(
            unsettled_count, config.active_enterprises,
            "unsettled enterprise count must equal config.active_enterprises"
        );
    }

    #[allow(dead_code)]
    pub fn hire(&self, owner: &Address, unit: UnitType, qty: u32) -> Enterprise {
        self.client.hire_units(owner, &unit, &qty)
    }

    #[allow(dead_code)]
    pub fn bounty(&self, owner: &Address, reward: BountyReward) -> Enterprise {
        self.client.claim_bounty(owner, &reward)
    }

    #[allow(dead_code)]
    pub fn force(hitmen: u32, thugs: u32, bodyguards: u32) -> UnitForce {
        UnitForce {
            hitmen,
            thugs,
            bodyguards,
        }
    }

    #[allow(dead_code)]
    pub fn usdc(whole: i128) -> i128 {
        whole * ONE_USDC
    }

    #[allow(dead_code)]
    pub fn attack_method_all() -> [AttackMethod; 3] {
        [
            AttackMethod::Hack,
            AttackMethod::InvadeHq,
            AttackMethod::DriveBy,
        ]
    }
}
