#![no_std]

//! # mobsters-enterprise Soroban Smart Contract (v2)
//!
//! A deterministic, adversarial-audited Testnet USDC strategy game on Stellar Soroban featuring:
//! - **Testnet USDC at all times**: Uses the SEP-41 / Soroban Token Interface so every
//!   enterprise balance, jackpot reserve, and pool is backed 1:1 by Testnet USDC held in the contract.
//! - **Jackpot Payout System**: At round end, 10% of the pool goes to the developer fee address
//!   and 90% splits across the 5 power-based rank tiers (Tier 5: 35%, Tier 4: 25%, Tier 3: 18%,
//!   Tier 2: 12%, Tier 1: 10%). Within each tier, the highest **Strategy Score** wins (ties split
//!   evenly; empty tiers and rounding dust roll into the next round's pool; claim-based payouts).
//! - **Strategy Score**: Net raid profit + power-weighted win & defense bonuses. Spending earns
//!   0 points; Bot Thief raids & below-Sybil accounts earn 0 points; alt-account cycling cannot
//!   raise combined score.
//! - **Peak-Power Prize Tier**: Prize tier never drops within a round (anti-sandbagging).
//! - **Sybil Resistance**: O(1) running defense aggregate for Bot Thief scaling (zero per-player
//!   loops in gameplay functions) plus minimum deposit & stake thresholds.
//! - **12-Hour Shield, Attack Shield-Break, 1-Hour Cooldown, Turn Cost & 12-Hour Revenge**.
//! - **Target-Dependent Scout Cap (< 100%) + Host PRNG + 6-Hour Intel Expiry**.

pub mod combat;
pub mod errors;
pub mod events;
pub mod storage;
pub mod types;

use soroban_sdk::{contract, contractimpl, token, Address, Env, String, Vec};

use crate::combat::{
    can_attack_by_rank, compute_attack_power, compute_defense_power, compute_power_rating,
    compute_power_weighted_bonus, compute_rank_tier, compute_strategy_score,
    effective_defense_power, rank_tier_from_power, resolve_combat, validate_attack_force,
};
use crate::errors::Error;
use crate::events::{
    AttackResolvedEvent, BotThiefJackpotEvent, BountyClaimedEvent, BountyPoolFundedEvent,
    CashDepositedEvent, CashLockedEvent, CashWithdrawnEvent, DevFeeAddressUpdatedEvent,
    DevFeeClaimedEvent, EnterpriseCreatedEvent, InitializedEvent, JackpotClaimedEvent,
    NewRoundStartedEvent, ProtectionForfeitedEvent, RevengeGrantedEvent, RevengeUsedEvent,
    RoundJackpotFinalizedEvent, RoundSettledEvent, ScoutAttemptedEvent, UnitsHiredEvent,
};
use crate::storage::{
    acquire_reentrancy_guard, append_enterprise_list, has_config, has_enterprise,
    is_jackpot_claimed, mark_jackpot_claimed, read_attack_cooldown, read_config, read_enterprise,
    read_enterprise_count, read_enterprise_page, read_intel, read_pending_revenges,
    read_round_snapshot, ENTERPRISE_PAGE_SIZE,
    read_tier_leaderboard, release_reentrancy_guard, touch_intel_footprint, write_attack_cooldown,
    write_config, write_enterprise, write_intel, write_pending_revenges, write_round_snapshot,
    write_tier_leaderboard,
};
use crate::types::{
    AttackMethod, AttackOutcome, BountyReward, Enterprise, GameConfig, IntelSource, PendingRevenge,
    PublicEnterprise, RoundJackpotSnapshot, RoundTierSnapshot, ScoutIntel, ScoutResult,
    SolvencyReport, TierLeaderEntry, TierLeaderboardView, UnitForce, UnitType, ATTACK_COST_TURNS,
    ATTACK_PAIR_COOLDOWN_SECS, BODYGUARD_DEFENSE, BOT_THIEF_DEFENSE_RATIO_PCT,
    BOT_THIEF_MAX_REBUILD_PER_TICK, BOT_THIEF_MIN_BODYGUARDS, BOT_THIEF_MIN_THUGS,
    BOT_THIEF_REBUILD_SLICE_PCT, BOT_THIEF_SIPHON_PCT, BOT_THIEF_UNIT_REBUILD_COST,
    BOUNTY_BONUS_TURNS, BOUNTY_BOOST_DURATION_SECS, BOUNTY_COOLDOWN_SECS, BOUNTY_COST_TURNS,
    BPS_DENOMINATOR, DEFAULT_BOUNTY_USDC_COST, DEFAULT_HIRE_USDC_COST, DEFAULT_MIN_SCOUT_FEE,
    DEFENSE_BONUS_BASE_POINTS, DEV_FEE_BPS, FINAL_SHIELDS_DOWN_SECS, MAX_LIST_ENTERPRISES,
    MAX_NAME_LEN, MAX_PENDING_BONUS_TURNS, MAX_PENDING_REVENGES, MAX_TIER_LEADERS_PER_TIER,
    MAX_TURNS, MIN_CREATE_DEPOSIT_USDC, MIN_ROUND_DURATION_SECS, PLAYER_JACKPOT_BPS,
    PROTECTION_DURATION_SECS, REVENGE_WINDOW_SECS, ROUND_DURATION_SECS, SCOUT_BPS_DENOMINATOR,
    SCOUT_INTEL_TTL_SECS, SCOUT_MAX_CHANCE_BPS, SCOUT_MIN_CHANCE_BPS,
    SCOUT_MIN_EFFECTIVE_CHANCE_BPS, SCOUT_TARGET_TIER_PENALTY_BPS, STARTING_TURNS, THUG_DEFENSE,
    TIER_WEIGHT_BPS, TURNS_PER_CYCLE, TURN_CYCLE_SECS, WIN_BONUS_BASE_POINTS,
};

#[contract]
pub struct MobstersEnterpiseContract;

#[contractimpl]
impl MobstersEnterpiseContract {
    /// Initializes the contract once, configures Testnet USDC, admin, dev fee recipient,
    /// disguised Bot Thief enterprise, and opens Round 1.
    ///
    /// `round_duration_secs` defaults to 72 hours (259,200s) when `None`.
    pub fn initialize(
        env: Env,
        admin: Address,
        usdc_token: Address,
        bot_thief: Address,
        bot_thief_name: String,
        dev_fee_address: Address,
        round_duration_secs: Option<u64>,
    ) -> Result<GameConfig, Error> {
        if has_config(&env) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();

        validate_name(&bot_thief_name)?;
        let self_addr = env.current_contract_address();
        if bot_thief == admin
            || bot_thief == usdc_token
            || bot_thief == self_addr
            || dev_fee_address == usdc_token
            || dev_fee_address == bot_thief
            || dev_fee_address == self_addr
        {
            return Err(Error::InvalidBotThiefAddress);
        }

        let duration = round_duration_secs.unwrap_or(ROUND_DURATION_SECS);
        if duration < MIN_ROUND_DURATION_SECS {
            return Err(Error::InvalidRoundDuration);
        }

        let now = env.ledger().timestamp();
        let round_end = now.checked_add(duration).ok_or(Error::ArithmeticOverflow)?;

        let mut config = GameConfig {
            admin: admin.clone(),
            usdc_token: usdc_token.clone(),
            dev_fee_address: dev_fee_address.clone(),
            bot_thief,
            bot_thief_name,
            round_id: 1,
            round_start: now,
            round_end,
            round_duration_secs: duration,
            total_player_cash: 0,
            bounty_pool: 0,
            bot_thief_rebuild_budget: 0,
            unclaimed_jackpot_reserve: 0,
            active_enterprises: 0,
            qualified_human_count: 0,
            qualified_total_defense: 0,
            hire_usdc_cost: DEFAULT_HIRE_USDC_COST,
            bounty_usdc_cost: DEFAULT_BOUNTY_USDC_COST,
            min_scout_fee: DEFAULT_MIN_SCOUT_FEE,
            scout_nonce: 0,
        };

        spawn_bot_thief(&env, &mut config, now)?;
        write_config(&env, &config);

        InitializedEvent {
            admin,
            usdc_token,
            dev_fee_address,
            round_id: 1,
            round_start: now,
            round_end,
        }
        .publish(&env);

        Ok(config)
    }

    /// Updates the developer fee recipient address (admin-only, emits `DevFeeAddressUpdatedEvent`).
    pub fn set_dev_fee_address(env: Env, new_address: Address) -> Result<GameConfig, Error> {
        let mut config = read_config(&env)?;
        config.admin.require_auth();
        if new_address == config.usdc_token
            || new_address == config.bot_thief
            || new_address == env.current_contract_address()
        {
            return Err(Error::InvalidBotThiefAddress);
        }
        let old_address = config.dev_fee_address.clone();
        config.dev_fee_address = new_address.clone();
        write_config(&env, &config);

        DevFeeAddressUpdatedEvent {
            admin: config.admin.clone(),
            old_address,
            new_address,
        }
        .publish(&env);

        Ok(config)
    }

    /// Creates a new syndicate enterprise for `owner` in the active round by depositing
    /// `initial_deposit` Testnet USDC (minimum `MIN_CREATE_DEPOSIT_USDC` = 1.00 USDC).
    /// Grants up to 12-hour attack protection (capped at `round_end - 24h`) and 25 starting turns.
    pub fn create_enterprise(
        env: Env,
        owner: Address,
        name: String,
        initial_deposit: i128,
    ) -> Result<Enterprise, Error> {
        owner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<Enterprise, Error> {
            let mut config = read_config(&env)?;
            if owner == config.bot_thief {
                return Err(Error::Unauthorized);
            }

            let now = env.ledger().timestamp();
            if now >= config.round_end {
                return Err(Error::RoundEnded);
            }
            if initial_deposit <= 0 {
                return Err(Error::InvalidAmount);
            }
            if initial_deposit < MIN_CREATE_DEPOSIT_USDC {
                return Err(Error::DepositBelowMinimum);
            }
            validate_name(&name)?;

            if has_enterprise(&env, config.round_id, &owner) {
                return Err(Error::EnterpriseAlreadyExists);
            }

            let protection_until = new_enterprise_protection_until(now, config.round_end)?;

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&owner, env.current_contract_address(), &initial_deposit);

            let mut enterprise = Enterprise {
                owner: owner.clone(),
                name: name.clone(),
                round_id: config.round_id,
                cash: initial_deposit,
                locked_cash: 0,
                turns: STARTING_TURNS,
                pending_bonus_turns: 0,
                last_turn_ts: now,
                protection_until,
                hitmen: 0,
                thugs: 0,
                bodyguards: 0,
                settled: false,
                wins: 0,
                losses: 0,
                peak_power: 0,
                peak_tier: 1,
                total_deposited: initial_deposit,
                raid_loot_won: 0,
                raid_loot_lost: 0,
                combat_bonus_won: 0,
                combat_bonus_lost: 0,
                strategy_score: 0,
                actions_taken: 0,
                counts_for_sybil: false,
                counted_defense: 0,
                last_bounty_claim_ts: 0,
                last_defense_claim_ts: 0,
                attack_boost_until: 0,
                defense_boost_until: 0,
            };

            config.total_player_cash = config
                .total_player_cash
                .checked_add(initial_deposit)
                .ok_or(Error::ArithmeticOverflow)?;
            config.active_enterprises = config
                .active_enterprises
                .checked_add(1)
                .ok_or(Error::ArithmeticOverflow)?;

            sync_sybil_defense(&mut config, &mut enterprise, false)?;

            write_config(&env, &config);
            write_enterprise(&env, &enterprise);
            append_enterprise_list(&env, config.round_id, &owner);

            EnterpriseCreatedEvent {
                round_id: config.round_id,
                owner,
                name,
                initial_deposit,
                protection_until,
            }
            .publish(&env);

            Ok(enterprise)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Deposits additional Testnet USDC into an existing enterprise during an active round.
    pub fn deposit_cash(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            let mut config = read_config(&env)?;
            if owner == config.bot_thief {
                return Err(Error::Unauthorized);
            }

            let now = env.ledger().timestamp();
            if now >= config.round_end {
                return Err(Error::RoundEnded);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
            if enterprise.settled {
                return Err(Error::AlreadySettled);
            }

            accrue_turns(&mut enterprise, now, config.round_end)?;

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&owner, env.current_contract_address(), &amount);

            enterprise.cash = enterprise
                .cash
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            enterprise.total_deposited = enterprise
                .total_deposited
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            config.total_player_cash = config
                .total_player_cash
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;

            sync_sybil_defense(&mut config, &mut enterprise, false)?;

            write_config(&env, &config);
            write_enterprise(&env, &enterprise);

            CashDepositedEvent {
                round_id: config.round_id,
                owner,
                amount,
                new_cash: enterprise.cash,
            }
            .publish(&env);

            Ok(enterprise.cash)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Withdraws unlocked Testnet USDC back to `owner`'s wallet immediately.
    pub fn withdraw_cash(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            let mut config = read_config(&env)?;
            if owner == config.bot_thief {
                return Err(Error::Unauthorized);
            }
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
            if enterprise.settled {
                return Err(Error::AlreadySettled);
            }

            let now = env.ledger().timestamp();
            accrue_turns(&mut enterprise, now, config.round_end)?;

            let unlocked = enterprise
                .cash
                .checked_sub(enterprise.locked_cash)
                .ok_or(Error::ArithmeticOverflow)?;
            if amount > unlocked {
                return Err(Error::InsufficientUnlockedCash);
            }

            enterprise.cash = enterprise
                .cash
                .checked_sub(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            config.total_player_cash = config
                .total_player_cash
                .checked_sub(amount)
                .ok_or(Error::ArithmeticOverflow)?;

            write_config(&env, &config);
            write_enterprise(&env, &enterprise);

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&env.current_contract_address(), &owner, &amount);

            CashWithdrawnEvent {
                round_id: config.round_id,
                owner,
                amount,
                remaining_cash: enterprise.cash,
            }
            .publish(&env);

            Ok(enterprise.cash)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Locks `amount` of unlocked enterprise Testnet USDC until round end.
    pub fn lock_cash(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();

        let config = read_config(&env)?;
        if owner == config.bot_thief {
            return Err(Error::Unauthorized);
        }

        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
        if enterprise.settled {
            return Err(Error::AlreadySettled);
        }

        accrue_turns(&mut enterprise, now, config.round_end)?;

        let unlocked = enterprise
            .cash
            .checked_sub(enterprise.locked_cash)
            .ok_or(Error::ArithmeticOverflow)?;
        if amount > unlocked {
            return Err(Error::InsufficientUnlockedCash);
        }

        enterprise.locked_cash = enterprise
            .locked_cash
            .checked_add(amount)
            .ok_or(Error::ArithmeticOverflow)?;
        write_enterprise(&env, &enterprise);

        CashLockedEvent {
            round_id: config.round_id,
            owner,
            amount,
            total_locked: enterprise.locked_cash,
        }
        .publish(&env);

        Ok(enterprise.locked_cash)
    }

    /// Permissionlessly deposits external Testnet USDC into the round jackpot / bounty pool.
    pub fn fund_bounty_pool(env: Env, funder: Address, amount: i128) -> Result<i128, Error> {
        funder.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            let mut config = read_config(&env)?;
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&funder, env.current_contract_address(), &amount);

            config.bounty_pool = config
                .bounty_pool
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            write_config(&env, &config);

            BountyPoolFundedEvent {
                funder,
                amount,
                new_pool: config.bounty_pool,
            }
            .publish(&env);

            Ok(config.bounty_pool)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Hires `amount` units of `unit_type` using accrued turns and unlocked Testnet USDC.
    /// Spending earns 0 Strategy Score directly; 3% siphons to Bot Thief, 97% funds jackpot pool.
    pub fn hire_units(
        env: Env,
        owner: Address,
        unit_type: UnitType,
        amount: u32,
    ) -> Result<Enterprise, Error> {
        owner.require_auth();

        if amount == 0 {
            return Err(Error::InvalidAmount);
        }

        let mut config = read_config(&env)?;
        if owner == config.bot_thief {
            return Err(Error::Unauthorized);
        }

        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }

        let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
        if enterprise.settled {
            return Err(Error::AlreadySettled);
        }

        accrue_turns(&mut enterprise, now, config.round_end)?;

        let turns_spent = unit_type
            .turn_cost()
            .checked_mul(amount)
            .ok_or(Error::ArithmeticOverflow)?;
        if turns_spent > enterprise.turns {
            return Err(Error::InsufficientTurns);
        }

        let usdc_spent = config
            .hire_usdc_cost
            .checked_mul(i128::from(amount))
            .ok_or(Error::ArithmeticOverflow)?;
        let unlocked = enterprise
            .cash
            .checked_sub(enterprise.locked_cash)
            .ok_or(Error::ArithmeticOverflow)?;
        if usdc_spent > unlocked {
            return Err(Error::InsufficientUnlockedCash);
        }

        enterprise.turns = enterprise
            .turns
            .checked_sub(turns_spent)
            .ok_or(Error::ArithmeticOverflow)?;
        enterprise.cash = enterprise
            .cash
            .checked_sub(usdc_spent)
            .ok_or(Error::ArithmeticOverflow)?;
        config.total_player_cash = config
            .total_player_cash
            .checked_sub(usdc_spent)
            .ok_or(Error::ArithmeticOverflow)?;

        match unit_type {
            UnitType::Hitman => {
                enterprise.hitmen = enterprise
                    .hitmen
                    .checked_add(amount)
                    .ok_or(Error::ArithmeticOverflow)?;
            }
            UnitType::Thug => {
                enterprise.thugs = enterprise
                    .thugs
                    .checked_add(amount)
                    .ok_or(Error::ArithmeticOverflow)?;
            }
            UnitType::Bodyguard => {
                enterprise.bodyguards = enterprise
                    .bodyguards
                    .checked_add(amount)
                    .ok_or(Error::ArithmeticOverflow)?;
            }
        }

        enterprise.actions_taken = enterprise.actions_taken.saturating_add(1);
        update_peak_power_and_tier(&env, &mut enterprise, false)?;
        sync_sybil_defense(&mut config, &mut enterprise, false)?;
        write_enterprise(&env, &enterprise);

        route_spend_with_bot_thief_siphon(&env, &mut config, usdc_spent)?;
        write_config(&env, &config);

        UnitsHiredEvent {
            round_id: config.round_id,
            owner,
            unit_type,
            amount,
            turns_spent,
            usdc_spent,
        }
        .publish(&env);

        Ok(enterprise)
    }

    /// Completes a bounty mission costing 2 turns and `config.bounty_usdc_cost`.
    /// Spending earns 0 Strategy Score directly; 3% siphons to Bot Thief, 97% funds jackpot pool.
    pub fn claim_bounty(
        env: Env,
        owner: Address,
        reward: BountyReward,
    ) -> Result<Enterprise, Error> {
        owner.require_auth();

        let mut config = read_config(&env)?;
        if owner == config.bot_thief {
            return Err(Error::Unauthorized);
        }

        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }

        let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
        if enterprise.settled {
            return Err(Error::AlreadySettled);
        }

        let last_claim_ts = if reward == BountyReward::DefenseBoost {
            enterprise.last_defense_claim_ts
        } else {
            enterprise.last_bounty_claim_ts
        };
        if last_claim_ts != 0 {
            let next_claim_at = last_claim_ts
                .checked_add(BOUNTY_COOLDOWN_SECS)
                .ok_or(Error::ArithmeticOverflow)?;
            if now < next_claim_at {
                return Err(Error::BountyCooldownActive);
            }
        }

        accrue_turns(&mut enterprise, now, config.round_end)?;

        if enterprise.turns < BOUNTY_COST_TURNS {
            return Err(Error::InsufficientTurns);
        }

        let usdc_spent = config.bounty_usdc_cost;
        let unlocked = enterprise
            .cash
            .checked_sub(enterprise.locked_cash)
            .ok_or(Error::ArithmeticOverflow)?;
        if usdc_spent > unlocked {
            return Err(Error::InsufficientUnlockedCash);
        }

        if reward == BountyReward::BonusTurns {
            let next_pending = enterprise
                .pending_bonus_turns
                .checked_add(BOUNTY_BONUS_TURNS)
                .ok_or(Error::ArithmeticOverflow)?;
            if next_pending > MAX_PENDING_BONUS_TURNS {
                return Err(Error::BonusTurnCapExceeded);
            }
        }
        let boost_until = now
            .checked_add(BOUNTY_BOOST_DURATION_SECS)
            .ok_or(Error::ArithmeticOverflow)?;

        enterprise.turns = enterprise
            .turns
            .checked_sub(BOUNTY_COST_TURNS)
            .ok_or(Error::ArithmeticOverflow)?;
        enterprise.cash = enterprise
            .cash
            .checked_sub(usdc_spent)
            .ok_or(Error::ArithmeticOverflow)?;
        config.total_player_cash = config
            .total_player_cash
            .checked_sub(usdc_spent)
            .ok_or(Error::ArithmeticOverflow)?;
        enterprise.actions_taken = enterprise.actions_taken.saturating_add(1);

        write_enterprise(&env, &enterprise);

        route_spend_with_bot_thief_siphon(&env, &mut config, usdc_spent)?;

        let mut bonus_turns_queued: u32 = 0;
        let mut applied_boost_until: u64 = 0;

        match reward {
            BountyReward::BonusTurns => {
                enterprise.pending_bonus_turns = enterprise
                    .pending_bonus_turns
                    .checked_add(BOUNTY_BONUS_TURNS)
                    .ok_or(Error::ArithmeticOverflow)?;
                bonus_turns_queued = BOUNTY_BONUS_TURNS;
                enterprise.last_bounty_claim_ts = now;
            }
            BountyReward::AttackBoost => {
                enterprise.attack_boost_until = boost_until;
                applied_boost_until = boost_until;
                enterprise.last_bounty_claim_ts = now;
            }
            BountyReward::DefenseBoost => {
                enterprise.defense_boost_until = boost_until;
                applied_boost_until = boost_until;
                enterprise.last_defense_claim_ts = now;
            }
        }

        write_config(&env, &config);
        write_enterprise(&env, &enterprise);

        BountyClaimedEvent {
            round_id: config.round_id,
            owner,
            reward,
            usdc_spent,
            usdc_payout: 0,
            bonus_turns_queued,
            boost_until: applied_boost_until,
        }
        .publish(&env);

        Ok(enterprise)
    }

    /// Executes an attack against `defender_addr`.
    ///
    /// - Costs `ATTACK_COST_TURNS` (3 turns).
    /// - Enforces 1-hour (`ATTACK_PAIR_COOLDOWN_SECS` = 3,600s) per-attacker-per-target cooldown
    ///   (bypassed once by an active 12-hour Revenge right, then applied afterward).
    /// - Attacking while shielded immediately ends the attacker's shield (`protection_until = now`)
    ///   before combat resolves and emits `ProtectionForfeitedEvent`.
    /// - Updates Strategy Score (net raid profit + power-weighted win/defense bonus) for qualifying
    ///   human raids; Bot Thief raids & below-Sybil accounts earn 0 Strategy Score.
    /// - Grants the defender a 12-hour Revenge right on normal human attacks (never on Bot Thief
    ///   raids and never on revenge hits, preventing revenge chains).
    pub fn attack(
        env: Env,
        attacker_addr: Address,
        defender_addr: Address,
        method: AttackMethod,
        sent_units: UnitForce,
    ) -> Result<AttackOutcome, Error> {
        attacker_addr.require_auth();

        if attacker_addr == defender_addr {
            return Err(Error::SelfAttackNotAllowed);
        }

        let mut config = read_config(&env)?;
        if attacker_addr == config.bot_thief {
            return Err(Error::BotThiefCannotAttack);
        }

        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }

        let mut attacker = read_enterprise(&env, config.round_id, &attacker_addr)?;
        let mut defender = read_enterprise(&env, config.round_id, &defender_addr)?;

        if attacker.settled || defender.settled {
            return Err(Error::AlreadySettled);
        }

        let defender_is_bot_thief = defender_addr == config.bot_thief;

        // Check if attacker has an active 12-hour Revenge right against defender.
        let (revenge_used, next_attacker_revenges) =
            consume_pending_revenge(&env, config.round_id, &attacker_addr, &defender_addr, now);

        if !revenge_used {
            // Enforce defender's 12-hour shield (unless final 24h shields-down).
            if !final_shields_down(now, config.round_end) && now < defender.protection_until {
                return Err(Error::TargetProtected);
            }

            // Enforce 1-hour per-attacker-per-target cooldown (3,599s blocked; 3,600s allowed).
            if let Some(last_attack_ts) =
                read_attack_cooldown(&env, config.round_id, &attacker_addr, &defender_addr)
            {
                let next_allowed = last_attack_ts
                    .checked_add(ATTACK_PAIR_COOLDOWN_SECS)
                    .ok_or(Error::ArithmeticOverflow)?;
                if now < next_allowed {
                    return Err(Error::AttackCooldownActive);
                }
            }

            // Enforce Syndicate Rank downward protection (±1 tier).
            if !can_attack_by_rank(&attacker, &defender, defender_is_bot_thief)? {
                return Err(Error::RankGapTooLarge);
            }
        }

        // Accrue turns for both enterprises and enforce attack turn cost.
        accrue_turns(&mut attacker, now, config.round_end)?;
        accrue_turns(&mut defender, now, config.round_end)?;

        if attacker.turns < ATTACK_COST_TURNS {
            return Err(Error::InsufficientTurns);
        }

        // Validate unit composition and ownership.
        validate_attack_force(method, &sent_units, &attacker)?;

        // Deduct attack turn cost and persist consumed revenge.
        attacker.turns = attacker
            .turns
            .checked_sub(ATTACK_COST_TURNS)
            .ok_or(Error::ArithmeticOverflow)?;
        if revenge_used {
            write_pending_revenges(&env, config.round_id, &attacker_addr, &next_attacker_revenges);
            RevengeUsedEvent {
                round_id: config.round_id,
                revenger: attacker_addr.clone(),
                target: defender_addr.clone(),
                used_at: now,
            }
            .publish(&env);
        }

        // If the attacker initiates combat during their own protection window, end it right away
        // (set to current timestamp before resolving combat) and emit event.
        let mut protection_forfeited = false;
        if now < attacker.protection_until {
            attacker.protection_until = now;
            protection_forfeited = true;
            ProtectionForfeitedEvent {
                round_id: config.round_id,
                owner: attacker_addr.clone(),
                forfeited_at: now,
            }
            .publish(&env);
        }

        // Snapshot pre-combat stats for Strategy Score calculation.
        let pre_attacker_power = compute_power_rating(&attacker)?;
        let pre_defender_power = compute_power_rating(&defender)?;
        let committed_power = compute_attack_power(&sent_units)?;
        let attacker_sybil_ok = attacker.is_sybil_qualified();
        let defender_sybil_ok = defender.is_sybil_qualified();
        let pre_attacker_score = attacker.strategy_score;
        let pre_defender_score = defender.strategy_score;

        let mut outcome = resolve_combat(
            method,
            &sent_units,
            &mut attacker,
            &mut defender,
            defender_is_bot_thief,
            protection_forfeited,
            now,
        )?;
        outcome.revenge_used = revenge_used;
        attacker.actions_taken = attacker.actions_taken.saturating_add(1);

        // Apply Strategy Score updates for qualifying human raids only.
        // Bot Thief raids and below-Sybil accounts earn 0 Strategy Score.
        if !defender_is_bot_thief && attacker_sybil_ok && defender_sybil_ok {
            if outcome.attacker_won {
                let win_bonus = compute_power_weighted_bonus(
                    WIN_BONUS_BASE_POINTS,
                    pre_defender_power,
                    pre_attacker_power,
                    revenge_used,
                )?;
                attacker.raid_loot_won = attacker
                    .raid_loot_won
                    .checked_add(outcome.cash_stolen)
                    .ok_or(Error::ArithmeticOverflow)?;
                defender.raid_loot_lost = defender
                    .raid_loot_lost
                    .checked_add(outcome.cash_stolen)
                    .ok_or(Error::ArithmeticOverflow)?;
                attacker.combat_bonus_won = attacker
                    .combat_bonus_won
                    .checked_add(win_bonus)
                    .ok_or(Error::ArithmeticOverflow)?;
                defender.combat_bonus_lost = defender
                    .combat_bonus_lost
                    .checked_add(win_bonus)
                    .ok_or(Error::ArithmeticOverflow)?;
            } else {
                // Successful defense: weighted by committed attacking force vs defender power.
                // Attacker incurs symmetric penalty so colluding alts cannot farm defense points.
                let def_bonus = compute_power_weighted_bonus(
                    DEFENSE_BONUS_BASE_POINTS,
                    committed_power,
                    pre_defender_power,
                    false,
                )?;
                defender.combat_bonus_won = defender
                    .combat_bonus_won
                    .checked_add(def_bonus)
                    .ok_or(Error::ArithmeticOverflow)?;
                attacker.combat_bonus_lost = attacker
                    .combat_bonus_lost
                    .checked_add(def_bonus)
                    .ok_or(Error::ArithmeticOverflow)?;
            }

            attacker.strategy_score = compute_strategy_score(
                attacker.raid_loot_won,
                attacker.raid_loot_lost,
                attacker.combat_bonus_won,
                attacker.combat_bonus_lost,
            )?;
            defender.strategy_score = compute_strategy_score(
                defender.raid_loot_won,
                defender.raid_loot_lost,
                defender.combat_bonus_won,
                defender.combat_bonus_lost,
            )?;

            outcome.attacker_score_delta = attacker
                .strategy_score
                .checked_sub(pre_attacker_score)
                .ok_or(Error::ArithmeticOverflow)?;
            outcome.defender_score_delta = defender
                .strategy_score
                .checked_sub(pre_defender_score)
                .ok_or(Error::ArithmeticOverflow)?;

            sync_tier_leaderboard(&env, &attacker);
            sync_tier_leaderboard(&env, &defender);
        }

        // Update O(1) Sybil defense aggregates after casualties.
        sync_sybil_defense(&mut config, &mut attacker, false)?;
        sync_sybil_defense(&mut config, &mut defender, defender_is_bot_thief)?;

        // Record 1-hour per-target cooldown (applies after both normal attacks & revenge hits).
        write_attack_cooldown(&env, config.round_id, &attacker_addr, &defender_addr, now);

        // Grant defender a 12-hour Revenge right on normal human attacks only
        // (never on Bot Thief raids, and never on revenge hits to prevent chains).
        if !revenge_used && !defender_is_bot_thief {
            let expires_at = now
                .checked_add(REVENGE_WINDOW_SECS)
                .ok_or(Error::ArithmeticOverflow)?;
            grant_pending_revenge(
                &env,
                config.round_id,
                &defender_addr,
                &attacker_addr,
                attacker_sybil_ok,
                now,
                expires_at,
            );
            outcome.revenge_granted_until = expires_at;
            RevengeGrantedEvent {
                round_id: config.round_id,
                victim: defender_addr.clone(),
                attacker: attacker_addr.clone(),
                expires_at,
            }
            .publish(&env);
        }

        write_config(&env, &config);
        write_enterprise(&env, &attacker);
        write_enterprise(&env, &defender);

        if outcome.attacker_won {
            let expires_at_ts = now
                .checked_add(SCOUT_INTEL_TTL_SECS)
                .ok_or(Error::ArithmeticOverflow)?;
            let intel = ScoutIntel {
                target: defender_addr.clone(),
                defense_power: effective_defense_power(&defender, now)?,
                cash: defender.cash,
                revealed_at_ts: now,
                expires_at_ts,
                source: IntelSource::AttackVictory,
            };
            write_intel(&env, config.round_id, &attacker_addr, &intel);
        }

        if outcome.jackpot_payout > 0 {
            BotThiefJackpotEvent {
                round_id: config.round_id,
                winner: attacker_addr.clone(),
                normal_loot_usdc: outcome.cash_stolen,
                jackpot_usdc: outcome.jackpot_payout,
            }
            .publish(&env);
        }

        AttackResolvedEvent {
            round_id: config.round_id,
            attacker: attacker_addr,
            defender: defender_addr,
            method,
            attacker_won: outcome.attacker_won,
            attack_power: outcome.attack_power,
            cash_stolen: outcome.cash_stolen,
            jackpot_payout: outcome.jackpot_payout,
            attacker_losses: outcome.attacker_losses,
            defender_losses: outcome.defender_losses,
            attacker_score_delta: outcome.attacker_score_delta,
            defender_score_delta: outcome.defender_score_delta,
            revenge_used: outcome.revenge_used,
            revenge_granted_until: outcome.revenge_granted_until,
        }
        .publish(&env);

        Ok(outcome)
    }

    /// Pays `fee_usdc` from `caller`'s unlocked balance to scout `target`.
    ///
    /// - Does NOT break the caller's 12-hour protection shield.
    /// - Success chance is target-dependent (penalized by target's rank tier) and hard-capped
    ///   strictly below 100% (max 85%).
    /// - Uses Soroban host PRNG (`env.prng()`), eliminating `fee_usdc` hash-grinding.
    /// - Revealed intel expires after 6 hours (`SCOUT_INTEL_TTL_SECS` = 21,600s).
    pub fn scout_enterprise(
        env: Env,
        caller: Address,
        target: Address,
        fee_usdc: i128,
    ) -> Result<ScoutResult, Error> {
        caller.require_auth();

        if caller == target {
            return Err(Error::SelfScoutNotAllowed);
        }

        let mut config = read_config(&env)?;
        if caller == config.bot_thief {
            return Err(Error::Unauthorized);
        }

        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }

        if fee_usdc < config.min_scout_fee {
            return Err(Error::ScoutFeeTooLow);
        }

        let mut caller_ent = read_enterprise(&env, config.round_id, &caller)?;
        let mut target_ent = read_enterprise(&env, config.round_id, &target)?;

        if caller_ent.settled || target_ent.settled {
            return Err(Error::AlreadySettled);
        }

        let unlocked = caller_ent
            .cash
            .checked_sub(caller_ent.locked_cash)
            .ok_or(Error::ArithmeticOverflow)?;
        if fee_usdc > unlocked {
            return Err(Error::InsufficientUnlockedCash);
        }

        let target_tier = compute_rank_tier(&target_ent)?.as_u32();
        let success_chance_bps =
            compute_scout_chance_bps_for_tier(fee_usdc, config.min_scout_fee, target_tier)?;

        config.scout_nonce = config
            .scout_nonce
            .checked_add(1)
            .ok_or(Error::ArithmeticOverflow)?;

        // Host PRNG roll independent of fee_usdc: prevents fee-grinding.
        let roll: u32 = env
            .prng()
            .gen_range::<u64>(0..u64::from(SCOUT_BPS_DENOMINATOR)) as u32;
        let success = roll < success_chance_bps;

        caller_ent.cash = caller_ent
            .cash
            .checked_sub(fee_usdc)
            .ok_or(Error::ArithmeticOverflow)?;
        caller_ent.actions_taken = caller_ent.actions_taken.saturating_add(1);

        let intel_opt = if success {
            config.total_player_cash = config
                .total_player_cash
                .checked_sub(fee_usdc)
                .ok_or(Error::ArithmeticOverflow)?;
            config.bounty_pool = config
                .bounty_pool
                .checked_add(fee_usdc)
                .ok_or(Error::ArithmeticOverflow)?;

            let expires_at_ts = now
                .checked_add(SCOUT_INTEL_TTL_SECS)
                .ok_or(Error::ArithmeticOverflow)?;
            let intel = ScoutIntel {
                target: target.clone(),
                defense_power: effective_defense_power(&target_ent, now)?,
                cash: target_ent.cash,
                revealed_at_ts: now,
                expires_at_ts,
                source: IntelSource::Scout,
            };
            write_intel(&env, config.round_id, &caller, &intel);
            Some(intel)
        } else {
            target_ent.cash = target_ent
                .cash
                .checked_add(fee_usdc)
                .ok_or(Error::ArithmeticOverflow)?;
            touch_intel_footprint(&env, config.round_id, &caller, &target);
            None
        };

        write_enterprise(&env, &caller_ent);
        write_enterprise(&env, &target_ent);
        write_config(&env, &config);

        let (revealed_defense_power, revealed_cash, intel_expires_at) = match intel_opt {
            Some(intel) => (
                Some(intel.defense_power),
                Some(intel.cash),
                intel.expires_at_ts,
            ),
            None => (None, None, 0),
        };

        ScoutAttemptedEvent {
            round_id: config.round_id,
            caller,
            target,
            fee_usdc,
            success,
            success_chance_bps,
            intel_expires_at,
        }
        .publish(&env);

        Ok(ScoutResult {
            success,
            success_chance_bps,
            fee_paid: fee_usdc,
            revealed_defense_power,
            revealed_cash,
            intel_expires_at,
        })
    }

    /// Permissionlessly executes one O(1) gradual defense-maintenance tick for the Bot Thief.
    pub fn maintain_bot_thief(env: Env) -> Result<u32, Error> {
        let mut config = read_config(&env)?;
        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }
        let rebuilt = rebuild_bot_thief_step(&env, &mut config)?;
        write_config(&env, &config);
        Ok(rebuilt)
    }

    /// Settles `player`'s final Testnet USDC balance after the round ends.
    pub fn settle_player(env: Env, player: Address) -> Result<i128, Error> {
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            let mut config = read_config(&env)?;
            let now = env.ledger().timestamp();
            if now < config.round_end {
                return Err(Error::RoundStillActive);
            }

            let mut enterprise = read_enterprise(&env, config.round_id, &player)?;
            if enterprise.settled {
                return Err(Error::AlreadySettled);
            }

            let payout = enterprise.cash;
            let is_bot_thief = player == config.bot_thief;

            enterprise.cash = 0;
            enterprise.locked_cash = 0;
            enterprise.settled = true;

            sync_sybil_defense(&mut config, &mut enterprise, is_bot_thief)?;

            config.total_player_cash = config
                .total_player_cash
                .checked_sub(payout)
                .ok_or(Error::ArithmeticOverflow)?;
            config.active_enterprises = config
                .active_enterprises
                .checked_sub(1)
                .ok_or(Error::ArithmeticOverflow)?;

            if is_bot_thief {
                config.bounty_pool = config
                    .bounty_pool
                    .checked_add(payout)
                    .ok_or(Error::ArithmeticOverflow)?;
            }

            write_config(&env, &config);
            write_enterprise(&env, &enterprise);

            if !is_bot_thief && payout > 0 {
                let token_client = token::Client::new(&env, &config.usdc_token);
                token_client.transfer(&env.current_contract_address(), &enterprise.owner, &payout);
            }

            RoundSettledEvent {
                round_id: config.round_id,
                owner: enterprise.owner,
                payout_usdc: payout,
            }
            .publish(&env);

            Ok(payout)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Permissionlessly finalizes the ended round's jackpot snapshot (idempotent, strictly O(1)).
    ///
    /// - 10% of `bounty_pool` is reserved for `config.dev_fee_address`.
    /// - 90% splits across the 5 rank tiers (Tier 5: 35%, Tier 4: 25%, Tier 3: 18%, Tier 2: 12%,
    ///   Tier 1: 10%). Within each tier, the highest Strategy Score (> 0) wins; ties split evenly.
    /// - Empty tiers and all rounding dust roll forward into the next round's `bounty_pool`.
    pub fn finalize_round_jackpot(env: Env) -> Result<RoundJackpotSnapshot, Error> {
        let mut config = read_config(&env)?;
        let now = env.ledger().timestamp();
        if now < config.round_end {
            return Err(Error::RoundStillActive);
        }
        let snap = finalize_round_jackpot_internal(&env, &mut config)?;
        write_config(&env, &config);
        Ok(snap)
    }

    /// Claims a finalized round's jackpot payout for a winning player (single-claim, replay reverts).
    pub fn claim_jackpot(env: Env, round_id: u32, winner: Address) -> Result<i128, Error> {
        winner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            let mut config = read_config(&env)?;
            let snapshot =
                read_round_snapshot(&env, round_id).ok_or(Error::JackpotNotFinalized)?;

            if is_jackpot_claimed(&env, round_id, &winner) {
                return Err(Error::JackpotAlreadyClaimed);
            }

            let mut payout: i128 = 0;
            let mut won_tier: u32 = 0;
            for tier_snap in snapshot.tiers.iter() {
                for w in tier_snap.winners.iter() {
                    if w == winner {
                        payout = tier_snap.per_winner_payout;
                        won_tier = tier_snap.tier;
                        break;
                    }
                }
                if won_tier != 0 {
                    break;
                }
            }

            if won_tier == 0 || payout <= 0 {
                return Err(Error::NotJackpotWinner);
            }

            // Effects before interaction (CEI).
            mark_jackpot_claimed(&env, round_id, &winner);
            config.unclaimed_jackpot_reserve = config
                .unclaimed_jackpot_reserve
                .checked_sub(payout)
                .ok_or(Error::ArithmeticOverflow)?;
            write_config(&env, &config);

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&env.current_contract_address(), &winner, &payout);

            JackpotClaimedEvent {
                round_id,
                winner,
                tier: won_tier,
                amount_usdc: payout,
            }
            .publish(&env);

            Ok(payout)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Claims the 10% developer fee for a finalized round (single-claim, replay reverts).
    pub fn claim_dev_fee(env: Env, round_id: u32) -> Result<i128, Error> {
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            let mut config = read_config(&env)?;
            let mut snapshot =
                read_round_snapshot(&env, round_id).ok_or(Error::JackpotNotFinalized)?;

            snapshot.dev_fee_address.require_auth();

            if snapshot.dev_fee_claimed {
                return Err(Error::DevFeeAlreadyClaimed);
            }

            let payout = snapshot.dev_fee_usdc;
            snapshot.dev_fee_claimed = true;
            config.unclaimed_jackpot_reserve = config
                .unclaimed_jackpot_reserve
                .checked_sub(payout)
                .ok_or(Error::ArithmeticOverflow)?;

            write_round_snapshot(&env, &snapshot);
            write_config(&env, &config);

            if payout > 0 {
                let token_client = token::Client::new(&env, &config.usdc_token);
                token_client.transfer(
                    &env.current_contract_address(),
                    &snapshot.dev_fee_address,
                    &payout,
                );
            }

            DevFeeClaimedEvent {
                round_id,
                dev_fee_address: snapshot.dev_fee_address,
                amount_usdc: payout,
            }
            .publish(&env);

            Ok(payout)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Starts the next round once the previous round has ended and every enterprise
    /// (including the Bot Thief) has been settled. Automatically finalizes the previous
    /// round's jackpot if not already finalized.
    pub fn start_new_round(env: Env) -> Result<GameConfig, Error> {
        let mut config = read_config(&env)?;
        config.admin.require_auth();

        let now = env.ledger().timestamp();
        if now < config.round_end {
            return Err(Error::RoundStillActive);
        }
        if config.active_enterprises > 0 || config.total_player_cash > 0 {
            return Err(Error::UnsettledEnterprisesRemain);
        }

        // Finalize previous round's jackpot if not already finalized.
        let _ = finalize_round_jackpot_internal(&env, &mut config)?;

        let next_round_id = config
            .round_id
            .checked_add(1)
            .ok_or(Error::ArithmeticOverflow)?;
        let next_round_end = now
            .checked_add(config.round_duration_secs)
            .ok_or(Error::ArithmeticOverflow)?;

        config.round_id = next_round_id;
        config.round_start = now;
        config.round_end = next_round_end;
        config.qualified_human_count = 0;
        config.qualified_total_defense = 0;

        spawn_bot_thief(&env, &mut config, now)?;
        write_config(&env, &config);

        NewRoundStartedEvent {
            round_id: next_round_id,
            round_start: now,
            round_end: next_round_end,
        }
        .publish(&env);

        Ok(config)
    }

    // -----------------------------------------------------------------------
    // Read-Only View Functions (Fog-of-War Aware & Bounded)
    // -----------------------------------------------------------------------

    pub fn get_config(env: Env) -> Result<GameConfig, Error> {
        read_config(&env)
    }

    pub fn get_my_enterprise(env: Env, owner: Address) -> Result<Enterprise, Error> {
        owner.require_auth();
        let config = read_config(&env)?;
        read_enterprise(&env, config.round_id, &owner)
    }

    pub fn get_public_enterprise(env: Env, target: Address) -> Result<PublicEnterprise, Error> {
        let config = read_config(&env)?;
        read_enterprise(&env, config.round_id, &target)?.to_public()
    }

    pub fn get_rank_tier(env: Env, owner: Address) -> Result<u32, Error> {
        let config = read_config(&env)?;
        let ent = read_enterprise(&env, config.round_id, &owner)?;
        Ok(compute_rank_tier(&ent)?.as_u32())
    }

    /// Bounded list of active-round enterprises (capped at `MAX_LIST_ENTERPRISES` = 100).
    pub fn list_enterprises(env: Env) -> Result<Vec<PublicEnterprise>, Error> {
        Self::list_enterprises_page(env, 0, MAX_LIST_ENTERPRISES)
    }

    /// Paginated list of active-round enterprises (O(limit) across fixed 64-entry pages).
    pub fn list_enterprises_page(
        env: Env,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<PublicEnterprise>, Error> {
        let config = read_config(&env)?;
        let total = read_enterprise_count(&env, config.round_id);
        let capped = limit.min(MAX_LIST_ENTERPRISES);
        let mut out = Vec::new(&env);
        if offset >= total || capped == 0 {
            return Ok(out);
        }
        let end = offset.saturating_add(capped).min(total);
        let mut idx = offset;
        let mut cached_page_idx = u32::MAX;
        let mut cached_page = Vec::new(&env);
        while idx < end {
            let page_idx = idx / ENTERPRISE_PAGE_SIZE;
            if page_idx != cached_page_idx {
                cached_page = read_enterprise_page(&env, config.round_id, page_idx);
                cached_page_idx = page_idx;
            }
            let slot = idx % ENTERPRISE_PAGE_SIZE;
            if let Some(addr) = cached_page.get(slot) {
                if let Ok(ent) = read_enterprise(&env, config.round_id, &addr) {
                    out.push_back(ent.to_public()?);
                }
            }
            idx = idx.saturating_add(1);
        }
        Ok(out)
    }

    /// Returns live Strategy Score leaderboard & estimated Testnet USDC prize for all 5 tiers.
    pub fn get_tier_leaderboard(env: Env) -> Result<Vec<TierLeaderboardView>, Error> {
        let config = read_config(&env)?;
        let player_pool = config
            .bounty_pool
            .checked_mul(i128::from(PLAYER_JACKPOT_BPS))
            .ok_or(Error::ArithmeticOverflow)?
            / i128::from(BPS_DENOMINATOR);

        let mut out = Vec::new(&env);
        for (idx, &weight_bps) in TIER_WEIGHT_BPS.iter().enumerate() {
            let tier = (idx as u32) + 1;
            let estimated_prize_usdc = player_pool
                .checked_mul(i128::from(weight_bps))
                .ok_or(Error::ArithmeticOverflow)?
                / i128::from(BPS_DENOMINATOR);
            let leaders = read_tier_leaderboard(&env, config.round_id, tier);
            out.push_back(TierLeaderboardView {
                tier,
                weight_bps,
                estimated_prize_usdc,
                leaders,
            });
        }
        Ok(out)
    }

    /// Returns the immutable jackpot snapshot for `round_id`, or `None` if not finalized yet.
    pub fn get_round_snapshot(
        env: Env,
        round_id: u32,
    ) -> Result<Option<RoundJackpotSnapshot>, Error> {
        let _ = read_config(&env)?;
        Ok(read_round_snapshot(&env, round_id))
    }

    /// Returns active (unexpired) pending revenge entries for `owner` in the current round.
    pub fn get_pending_revenges(env: Env, owner: Address) -> Result<Vec<PendingRevenge>, Error> {
        let config = read_config(&env)?;
        let now = env.ledger().timestamp();
        let all = read_pending_revenges(&env, config.round_id, &owner);
        let mut active = Vec::new(&env);
        for r in all.iter() {
            if now < r.expires_at {
                active.push_back(r);
            }
        }
        Ok(active)
    }

    /// Returns the timestamp when `attacker` may next raid `defender` (0 if ready now).
    pub fn get_attack_cooldown(
        env: Env,
        attacker: Address,
        defender: Address,
    ) -> Result<u64, Error> {
        let config = read_config(&env)?;
        let now = env.ledger().timestamp();
        let Some(last) = read_attack_cooldown(&env, config.round_id, &attacker, &defender) else {
            return Ok(0);
        };
        let next = last
            .checked_add(ATTACK_PAIR_COOLDOWN_SECS)
            .ok_or(Error::ArithmeticOverflow)?;
        if now >= next {
            Ok(0)
        } else {
            Ok(next)
        }
    }

    pub fn get_intel(
        env: Env,
        viewer: Address,
        target: Address,
    ) -> Result<Option<ScoutIntel>, Error> {
        viewer.require_auth();
        let config = read_config(&env)?;
        Ok(read_intel(&env, config.round_id, &viewer, &target))
    }

    pub fn preview_turns(env: Env, owner: Address) -> Result<u32, Error> {
        owner.require_auth();
        let config = read_config(&env)?;
        let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
        accrue_turns(&mut enterprise, env.ledger().timestamp(), config.round_end)?;
        Ok(enterprise.turns)
    }

    /// Returns exact scout success probability in bps for `fee_usdc` against a Tier 1 target
    /// (or use `scout_chance_for_target` for a specific target).
    pub fn calculate_scout_chance_bps(env: Env, fee_usdc: i128) -> Result<u32, Error> {
        let config = read_config(&env)?;
        if fee_usdc < config.min_scout_fee {
            return Err(Error::ScoutFeeTooLow);
        }
        compute_scout_chance_bps_for_tier(fee_usdc, config.min_scout_fee, 1)
    }

    /// Returns target-dependent scout success probability in bps (1500..=8500).
    pub fn scout_chance_for_target(
        env: Env,
        target: Address,
        fee_usdc: i128,
    ) -> Result<u32, Error> {
        let config = read_config(&env)?;
        if fee_usdc < config.min_scout_fee {
            return Err(Error::ScoutFeeTooLow);
        }
        let target_ent = read_enterprise(&env, config.round_id, &target)?;
        let tier = compute_rank_tier(&target_ent)?.as_u32();
        compute_scout_chance_bps_for_tier(fee_usdc, config.min_scout_fee, tier)
    }

    pub fn get_bounty_pool(env: Env) -> Result<i128, Error> {
        Ok(read_config(&env)?.bounty_pool)
    }

    /// Verifies strict 1:1 Testnet USDC solvency across all liabilities including unclaimed jackpots.
    pub fn get_solvency(env: Env) -> Result<SolvencyReport, Error> {
        let config = read_config(&env)?;
        let token_client = token::Client::new(&env, &config.usdc_token);
        let contract_usdc_balance = token_client.balance(&env.current_contract_address());
        let required_balance = config
            .total_player_cash
            .checked_add(config.bounty_pool)
            .and_then(|v| v.checked_add(config.bot_thief_rebuild_budget))
            .and_then(|v| v.checked_add(config.unclaimed_jackpot_reserve))
            .ok_or(Error::ArithmeticOverflow)?;

        Ok(SolvencyReport {
            contract_usdc_balance,
            total_player_cash: config.total_player_cash,
            bounty_pool: config.bounty_pool,
            bot_thief_rebuild_budget: config.bot_thief_rebuild_budget,
            unclaimed_jackpot_reserve: config.unclaimed_jackpot_reserve,
            required_balance,
            is_solvent: contract_usdc_balance >= required_balance,
        })
    }
}

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

/// Returns true during the final 24 hours of a round: `now >= round_end - 24h`.
pub fn final_shields_down(now: u64, round_end: u64) -> bool {
    now >= round_end.saturating_sub(FINAL_SHIELDS_DOWN_SECS)
}

/// Computes new-enterprise protection end:
/// `min(now + 12h, round_end - 24h)`, or `now` (no shield) if already inside the final 24 hours.
pub fn new_enterprise_protection_until(now: u64, round_end: u64) -> Result<u64, Error> {
    let cutoff = round_end.saturating_sub(FINAL_SHIELDS_DOWN_SECS);
    if now >= cutoff {
        return Ok(now);
    }
    let raw_end = now
        .checked_add(PROTECTION_DURATION_SECS)
        .ok_or(Error::ArithmeticOverflow)?;
    Ok(raw_end.min(cutoff))
}

fn validate_name(name: &String) -> Result<(), Error> {
    if name.is_empty() || name.len() > MAX_NAME_LEN {
        return Err(Error::InvalidName);
    }
    Ok(())
}

/// Monotonically updates `peak_power` and `peak_tier`. Moves player between bounded
/// per-tier leaderboards if their prize tier increases.
fn update_peak_power_and_tier(
    env: &Env,
    ent: &mut Enterprise,
    is_bot_thief: bool,
) -> Result<(), Error> {
    let current = compute_power_rating(ent)?;
    if current > ent.peak_power {
        ent.peak_power = current;
    }
    let next_tier = rank_tier_from_power(ent.peak_power).as_u32();
    if next_tier > ent.peak_tier {
        let old_tier = ent.peak_tier;
        ent.peak_tier = next_tier;
        if !is_bot_thief {
            remove_from_tier_leaderboard(env, ent.round_id, old_tier, &ent.owner);
            sync_tier_leaderboard(env, ent);
        }
    }
    Ok(())
}

fn remove_from_tier_leaderboard(env: &Env, round_id: u32, tier: u32, owner: &Address) {
    let list = read_tier_leaderboard(env, round_id, tier);
    let mut next = Vec::new(env);
    let mut changed = false;
    for entry in list.iter() {
        if &entry.owner == owner {
            changed = true;
        } else {
            next.push_back(entry);
        }
    }
    if changed {
        write_tier_leaderboard(env, round_id, tier, &next);
    }
}

/// Updates bounded per-tier leaderboard (max 16 entries, sorted descending by `strategy_score`).
fn sync_tier_leaderboard(env: &Env, ent: &Enterprise) {
    let tier = ent.peak_tier;
    let list = read_tier_leaderboard(env, ent.round_id, tier);
    let mut next = Vec::new(env);
    let mut inserted = false;
    let eligible = ent.strategy_score > 0 && ent.actions_taken > 0;
    let new_entry = TierLeaderEntry {
        owner: ent.owner.clone(),
        name: ent.name.clone(),
        strategy_score: ent.strategy_score,
        peak_tier: tier,
    };

    for entry in list.iter() {
        if entry.owner == ent.owner {
            continue;
        }
        if eligible && !inserted && new_entry.strategy_score >= entry.strategy_score {
            if next.len() < MAX_TIER_LEADERS_PER_TIER {
                next.push_back(new_entry.clone());
            }
            inserted = true;
        }
        if next.len() < MAX_TIER_LEADERS_PER_TIER {
            next.push_back(entry);
        }
    }
    if eligible && !inserted && next.len() < MAX_TIER_LEADERS_PER_TIER {
        next.push_back(new_entry);
    }

    write_tier_leaderboard(env, ent.round_id, tier, &next);
}

/// Maintains exact O(1) running count & sum of defense power across unsettled Sybil-qualified
/// human enterprises so Bot Thief scaling never loops over players.
fn sync_sybil_defense(
    config: &mut GameConfig,
    ent: &mut Enterprise,
    is_bot_thief: bool,
) -> Result<(), Error> {
    if is_bot_thief {
        return Ok(());
    }
    let should_count = !ent.settled && ent.is_sybil_qualified();
    let new_def = if should_count {
        compute_defense_power(ent)?
    } else {
        0
    };

    if ent.counts_for_sybil {
        config.qualified_total_defense = config
            .qualified_total_defense
            .saturating_sub(ent.counted_defense);
        if !should_count {
            config.qualified_human_count = config.qualified_human_count.saturating_sub(1);
        }
    } else if should_count {
        config.qualified_human_count = config.qualified_human_count.saturating_add(1);
    }

    if should_count {
        config.qualified_total_defense = config.qualified_total_defense.saturating_add(new_def);
    }

    ent.counts_for_sybil = should_count;
    ent.counted_defense = new_def;
    Ok(())
}

/// Checks if `attacker` has a valid unexpired Revenge against `defender` (`now < expires_at`).
/// Returns `(consumed, updated_list)` with expired entries pruned.
fn consume_pending_revenge(
    env: &Env,
    round_id: u32,
    attacker: &Address,
    defender: &Address,
    now: u64,
) -> (bool, Vec<PendingRevenge>) {
    let existing = read_pending_revenges(env, round_id, attacker);
    let mut updated = Vec::new(env);
    let mut consumed = false;
    for entry in existing.iter() {
        if now >= entry.expires_at {
            continue; // prune expired
        }
        if !consumed && &entry.attacker == defender {
            consumed = true; // consume exactly 1 revenge hit
            continue;
        }
        updated.push_back(entry);
    }
    (consumed, updated)
}

/// Grants `victim` 1 pending revenge against `attacker` expiring at `expires_at`,
/// pruning expired entries and bounding storage to `MAX_PENDING_REVENGES` (32).
fn grant_pending_revenge(
    env: &Env,
    round_id: u32,
    victim: &Address,
    attacker: &Address,
    attacker_sybil_qualified: bool,
    now: u64,
    expires_at: u64,
) {
    let existing = read_pending_revenges(env, round_id, victim);
    let mut pruned = Vec::new(env);
    for entry in existing.iter() {
        if now < entry.expires_at {
            pruned.push_back(entry);
        }
    }
    // Anti-griefing: when the bounded queue (32) is full, below-Sybil accounts cannot
    // evict existing legitimate revenge rights.
    if pruned.len() >= MAX_PENDING_REVENGES && !attacker_sybil_qualified {
        write_pending_revenges(env, round_id, victim, &pruned);
        return;
    }
    // Evict oldest if at capacity.
    let mut bounded = Vec::new(env);
    let skip = if pruned.len() >= MAX_PENDING_REVENGES {
        pruned.len() - MAX_PENDING_REVENGES + 1
    } else {
        0
    };
    for i in skip..pruned.len() {
        if let Some(e) = pruned.get(i) {
            bounded.push_back(e);
        }
    }
    bounded.push_back(PendingRevenge {
        attacker: attacker.clone(),
        expires_at,
    });
    write_pending_revenges(env, round_id, victim, &bounded);
}

/// Deterministically finalizes the round's jackpot snapshot (idempotent, strictly O(1),
/// exact stroop conservation).
fn finalize_round_jackpot_internal(
    env: &Env,
    config: &mut GameConfig,
) -> Result<RoundJackpotSnapshot, Error> {
    if let Some(existing) = read_round_snapshot(env, config.round_id) {
        return Ok(existing);
    }

    // Deterministically sweep & settle the Bot Thief into bounty_pool before snapshotting
    // so jackpot payouts never depend on whether settle_player(bot_thief) ran first.
    if let Ok(mut bot) = read_enterprise(env, config.round_id, &config.bot_thief) {
        if !bot.settled {
            let bot_payout = bot.cash;
            bot.cash = 0;
            bot.locked_cash = 0;
            bot.settled = true;
            config.total_player_cash = config
                .total_player_cash
                .checked_sub(bot_payout)
                .ok_or(Error::ArithmeticOverflow)?;
            config.active_enterprises = config
                .active_enterprises
                .checked_sub(1)
                .ok_or(Error::ArithmeticOverflow)?;
            config.bounty_pool = config
                .bounty_pool
                .checked_add(bot_payout)
                .ok_or(Error::ArithmeticOverflow)?;
            write_enterprise(env, &bot);
            RoundSettledEvent {
                round_id: config.round_id,
                owner: bot.owner,
                payout_usdc: bot_payout,
            }
            .publish(env);
        }
    }

    let pool = config.bounty_pool;
    let dev_fee = pool
        .checked_mul(i128::from(DEV_FEE_BPS))
        .ok_or(Error::ArithmeticOverflow)?
        / i128::from(BPS_DENOMINATOR);
    let player_pool = pool.checked_sub(dev_fee).ok_or(Error::ArithmeticOverflow)?;

    let mut tiers = Vec::new(env);
    let mut allocated_to_players: i128 = 0;

    for (idx, &weight_bps) in TIER_WEIGHT_BPS.iter().enumerate() {
        let tier = (idx as u32) + 1;
        let tier_share = player_pool
            .checked_mul(i128::from(weight_bps))
            .ok_or(Error::ArithmeticOverflow)?
            / i128::from(BPS_DENOMINATOR);

        let leaders = read_tier_leaderboard(env, config.round_id, tier);
        let mut winning_score: i128 = 0;
        for entry in leaders.iter() {
            if entry.strategy_score > winning_score {
                winning_score = entry.strategy_score;
            }
        }

        let mut winners = Vec::new(env);
        if winning_score > 0 {
            for entry in leaders.iter() {
                if entry.strategy_score == winning_score {
                    winners.push_back(entry.owner);
                }
            }
        }

        let per_winner_payout = if !winners.is_empty() && tier_share > 0 {
            let n = i128::from(winners.len());
            let each = tier_share / n;
            let tier_total = each.checked_mul(n).ok_or(Error::ArithmeticOverflow)?;
            allocated_to_players = allocated_to_players
                .checked_add(tier_total)
                .ok_or(Error::ArithmeticOverflow)?;
            each
        } else {
            0
        };

        tiers.push_back(RoundTierSnapshot {
            tier,
            weight_bps,
            tier_share_usdc: tier_share,
            winning_score,
            winners,
            per_winner_payout,
        });
    }

    let total_allocated = dev_fee
        .checked_add(allocated_to_players)
        .ok_or(Error::ArithmeticOverflow)?;
    let rollover = pool
        .checked_sub(total_allocated)
        .ok_or(Error::ArithmeticOverflow)?;

    config.bounty_pool = rollover;
    config.unclaimed_jackpot_reserve = config
        .unclaimed_jackpot_reserve
        .checked_add(total_allocated)
        .ok_or(Error::ArithmeticOverflow)?;

    let snapshot = RoundJackpotSnapshot {
        round_id: config.round_id,
        total_pool_usdc: pool,
        dev_fee_usdc: dev_fee,
        dev_fee_address: config.dev_fee_address.clone(),
        dev_fee_claimed: dev_fee == 0,
        player_pool_usdc: player_pool,
        rollover_usdc: rollover,
        tiers,
    };

    write_round_snapshot(env, &snapshot);

    RoundJackpotFinalizedEvent {
        round_id: config.round_id,
        total_pool_usdc: pool,
        dev_fee_usdc: dev_fee,
        player_pool_usdc: player_pool,
        rollover_usdc: rollover,
    }
    .publish(env);

    Ok(snapshot)
}

fn spawn_bot_thief(env: &Env, config: &mut GameConfig, now: u64) -> Result<(), Error> {
    let protection_until = new_enterprise_protection_until(now, config.round_end)?;

    let mut bot_enterprise = Enterprise {
        owner: config.bot_thief.clone(),
        name: config.bot_thief_name.clone(),
        round_id: config.round_id,
        cash: 0,
        locked_cash: 0,
        turns: 0,
        pending_bonus_turns: 0,
        last_turn_ts: now,
        protection_until,
        hitmen: 0,
        thugs: BOT_THIEF_MIN_THUGS,
        bodyguards: BOT_THIEF_MIN_BODYGUARDS,
        settled: false,
        wins: 0,
        losses: 0,
        peak_power: 0,
        peak_tier: 1,
        total_deposited: 0,
        raid_loot_won: 0,
        raid_loot_lost: 0,
        combat_bonus_won: 0,
        combat_bonus_lost: 0,
        strategy_score: 0,
        actions_taken: 0,
        counts_for_sybil: false,
        counted_defense: 0,
        last_bounty_claim_ts: 0,
        last_defense_claim_ts: 0,
        attack_boost_until: 0,
        defense_boost_until: 0,
    };
    bot_enterprise.peak_power = compute_power_rating(&bot_enterprise)?;
    bot_enterprise.peak_tier = rank_tier_from_power(bot_enterprise.peak_power).as_u32();

    config.active_enterprises = config
        .active_enterprises
        .checked_add(1)
        .ok_or(Error::ArithmeticOverflow)?;

    write_enterprise(env, &bot_enterprise);
    append_enterprise_list(env, config.round_id, &config.bot_thief);
    Ok(())
}

fn route_spend_with_bot_thief_siphon(
    env: &Env,
    config: &mut GameConfig,
    usdc_spent: i128,
) -> Result<(), Error> {
    let siphon = usdc_spent
        .checked_mul(BOT_THIEF_SIPHON_PCT)
        .ok_or(Error::ArithmeticOverflow)?
        / 100;
    let to_bounty_pool = usdc_spent
        .checked_sub(siphon)
        .ok_or(Error::ArithmeticOverflow)?;

    config.bounty_pool = config
        .bounty_pool
        .checked_add(to_bounty_pool)
        .ok_or(Error::ArithmeticOverflow)?;

    if siphon > 0 {
        let mut bot = read_enterprise(env, config.round_id, &config.bot_thief)?;
        if !bot.settled {
            let (target_bg, target_thugs) = compute_bot_thief_target_units(config);
            let needs_rebuild = bot.bodyguards < target_bg || bot.thugs < target_thugs;

            let rebuild_slice = if needs_rebuild {
                siphon
                    .checked_mul(BOT_THIEF_REBUILD_SLICE_PCT)
                    .ok_or(Error::ArithmeticOverflow)?
                    / 100
            } else {
                0
            };
            let pot_slice = siphon
                .checked_sub(rebuild_slice)
                .ok_or(Error::ArithmeticOverflow)?;

            if rebuild_slice > 0 {
                config.bot_thief_rebuild_budget = config
                    .bot_thief_rebuild_budget
                    .checked_add(rebuild_slice)
                    .ok_or(Error::ArithmeticOverflow)?;
            }
            if pot_slice > 0 {
                bot.cash = bot
                    .cash
                    .checked_add(pot_slice)
                    .ok_or(Error::ArithmeticOverflow)?;
                config.total_player_cash = config
                    .total_player_cash
                    .checked_add(pot_slice)
                    .ok_or(Error::ArithmeticOverflow)?;
            }
            write_enterprise(env, &bot);

            let _ = rebuild_bot_thief_step(env, config)?;
        } else {
            config.bounty_pool = config
                .bounty_pool
                .checked_add(siphon)
                .ok_or(Error::ArithmeticOverflow)?;
        }
    }

    Ok(())
}

/// Strictly O(1) Bot Thief target garrison calculation using the Sybil-resistant running aggregate.
fn compute_bot_thief_target_units(config: &GameConfig) -> (u32, u32) {
    let avg_def = config
        .qualified_total_defense
        .checked_div(config.qualified_human_count)
        .unwrap_or(0);
    let target_def = avg_def.saturating_mul(BOT_THIEF_DEFENSE_RATIO_PCT) / 100;

    let min_def = u64::from(BOT_THIEF_MIN_BODYGUARDS) * BODYGUARD_DEFENSE
        + u64::from(BOT_THIEF_MIN_THUGS) * THUG_DEFENSE;

    if target_def <= min_def {
        return (BOT_THIEF_MIN_BODYGUARDS, BOT_THIEF_MIN_THUGS);
    }

    let extra_def = target_def - min_def;
    let extra_bg = extra_def / BODYGUARD_DEFENSE;
    let rem_def = extra_def % BODYGUARD_DEFENSE;
    let extra_thugs = rem_def.div_ceil(THUG_DEFENSE);

    let target_bg = u32::try_from(u64::from(BOT_THIEF_MIN_BODYGUARDS).saturating_add(extra_bg))
        .unwrap_or(u32::MAX);
    let target_thugs = u32::try_from(u64::from(BOT_THIEF_MIN_THUGS).saturating_add(extra_thugs))
        .unwrap_or(u32::MAX);

    (target_bg, target_thugs)
}

fn rebuild_bot_thief_step(env: &Env, config: &mut GameConfig) -> Result<u32, Error> {
    let mut bot = read_enterprise(env, config.round_id, &config.bot_thief)?;
    if bot.settled {
        return Ok(0);
    }

    let (target_bg, target_thugs) = compute_bot_thief_target_units(config);
    let mut rebuilt: u32 = 0;

    while rebuilt < BOT_THIEF_MAX_REBUILD_PER_TICK
        && config.bot_thief_rebuild_budget >= BOT_THIEF_UNIT_REBUILD_COST
    {
        if bot.bodyguards < target_bg {
            bot.bodyguards = bot
                .bodyguards
                .checked_add(1)
                .ok_or(Error::ArithmeticOverflow)?;
        } else if bot.thugs < target_thugs {
            bot.thugs = bot.thugs.checked_add(1).ok_or(Error::ArithmeticOverflow)?;
        } else {
            break;
        }

        config.bot_thief_rebuild_budget = config
            .bot_thief_rebuild_budget
            .checked_sub(BOT_THIEF_UNIT_REBUILD_COST)
            .ok_or(Error::ArithmeticOverflow)?;
        config.bounty_pool = config
            .bounty_pool
            .checked_add(BOT_THIEF_UNIT_REBUILD_COST)
            .ok_or(Error::ArithmeticOverflow)?;
        rebuilt += 1;
    }

    if rebuilt > 0 {
        let current_power = compute_power_rating(&bot)?;
        if current_power > bot.peak_power {
            bot.peak_power = current_power;
        }
        write_enterprise(env, &bot);
    }

    Ok(rebuilt)
}

/// Computes target-dependent scout success probability in bps (1500..=8500, strictly < 100%).
pub fn compute_scout_chance_bps_for_tier(
    fee_usdc: i128,
    min_fee: i128,
    target_rank_tier: u32,
) -> Result<u32, Error> {
    if min_fee <= 0 {
        return Err(Error::InvalidAmount);
    }
    let max_fee = min_fee.checked_mul(10).ok_or(Error::ArithmeticOverflow)?;
    let base_bps = if fee_usdc <= min_fee {
        SCOUT_MIN_CHANCE_BPS
    } else if fee_usdc >= max_fee {
        SCOUT_MAX_CHANCE_BPS
    } else {
        let fee_above_min = fee_usdc
            .checked_sub(min_fee)
            .ok_or(Error::ArithmeticOverflow)?;
        let fee_span = max_fee
            .checked_sub(min_fee)
            .ok_or(Error::ArithmeticOverflow)?;
        let chance_span = i128::from(SCOUT_MAX_CHANCE_BPS - SCOUT_MIN_CHANCE_BPS);
        let delta = fee_above_min
            .checked_mul(chance_span)
            .ok_or(Error::ArithmeticOverflow)?
            / fee_span;
        let delta_u32 = u32::try_from(delta).map_err(|_| Error::ArithmeticOverflow)?;
        SCOUT_MIN_CHANCE_BPS
            .checked_add(delta_u32)
            .ok_or(Error::ArithmeticOverflow)?
    };

    let penalty = target_rank_tier
        .saturating_sub(1)
        .saturating_mul(SCOUT_TARGET_TIER_PENALTY_BPS);
    Ok(base_bps
        .saturating_sub(penalty)
        .clamp(SCOUT_MIN_EFFECTIVE_CHANCE_BPS, SCOUT_MAX_CHANCE_BPS))
}

fn accrue_turns(enterprise: &mut Enterprise, now: u64, round_end: u64) -> Result<(), Error> {
    let effective_now = now.min(round_end);
    if effective_now <= enterprise.last_turn_ts {
        return Ok(());
    }

    let elapsed = effective_now - enterprise.last_turn_ts;
    let cycles = elapsed / TURN_CYCLE_SECS;
    if cycles == 0 {
        return Ok(());
    }

    let bounded_cycles = u32::try_from(cycles.min(u64::from(MAX_TURNS))).unwrap_or(MAX_TURNS);
    let base_turns = bounded_cycles.saturating_mul(TURNS_PER_CYCLE);
    let bonus_turns = enterprise.pending_bonus_turns;
    enterprise.pending_bonus_turns = 0;

    enterprise.turns = enterprise
        .turns
        .saturating_add(base_turns)
        .saturating_add(bonus_turns)
        .min(MAX_TURNS);

    let consumed_secs = cycles
        .checked_mul(TURN_CYCLE_SECS)
        .ok_or(Error::ArithmeticOverflow)?;
    enterprise.last_turn_ts = enterprise
        .last_turn_ts
        .checked_add(consumed_secs)
        .ok_or(Error::ArithmeticOverflow)?;

    Ok(())
}
