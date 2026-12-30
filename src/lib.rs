#![no_std]

//! # mobsters-enterpise
//!
//! A production-grade Soroban smart contract strategy game built for the
//! **Stellar Hacks: Full Orbit** hackathon.
//!
//! ## Core Design Guarantees
//! - **Real USDC at all times**: Uses the SEP-41 / Soroban Token Interface so every
//!   enterprise balance is backed 1:1 by real USDC held in the contract.
//! - **Strict solvency invariant**:
//!   `token.balance(&contract) >= total_player_cash + bounty_pool + bot_thief_rebuild_budget`
//!   holds after every single state transition. Player deposits are never used to fund bounties.
//! - **Bot Thief**: Disguised as a normal syndicate enterprise receiving 3% of all player USDC
//!   spend on hiring units and bounties, maintaining ~40% of average active player defense
//!   (minimum 8 Bodyguards + 6 Thugs), never attacking, gradually rebuilding after losses, and
//!   paying out its full remaining USDC balance as a bonus jackpot if reduced to 0 units.
//! - **Scout Fog-of-War**: Other players' defense power and exact USDC balance are hidden by
//!   default until revealed via a successful `scout_enterprise` infiltration or a winning `attack`.
//! - **Checks-Effects-Interactions (CEI) + Reentrancy Guard**: All storage mutations happen
//!   before external token transfers, and a temporary-storage reentrancy lock blocks reentrant calls.

pub mod combat;
pub mod errors;
pub mod events;
pub mod storage;
pub mod types;

use soroban_sdk::{contract, contractimpl, token, Address, Bytes, Env, String, Vec};

use crate::combat::{
    can_attack_by_rank, compute_defense_power, compute_power_rating, compute_rank_tier,
    effective_defense_power,
    resolve_combat, validate_attack_force,
};
use crate::errors::Error;
use crate::events::{
    AttackResolvedEvent, BotThiefJackpotEvent, BountyClaimedEvent, BountyPoolFundedEvent,
    CashDepositedEvent, CashLockedEvent, CashWithdrawnEvent, EnterpriseCreatedEvent,
    InitializedEvent, NewRoundStartedEvent, ProtectionForfeitedEvent, RoundSettledEvent,
    ScoutAttemptedEvent, UnitsHiredEvent,
};
use crate::storage::{
    acquire_reentrancy_guard, append_enterprise_list, bump_instance_ttl, has_enterprise,
    is_initialized, read_config, read_enterprise, read_enterprise_list, read_intel,
    release_reentrancy_guard, touch_intel_footprint, write_config, write_enterprise, write_intel,
};
use crate::types::{
    AttackMethod, AttackOutcome, BountyReward, Enterprise, GameConfig, IntelSource,
    PublicEnterprise, ScoutIntel, ScoutResult, SolvencyReport, UnitForce, UnitType,
    BODYGUARD_DEFENSE, BOT_THIEF_DEFENSE_RATIO_PCT, BOT_THIEF_MAX_REBUILD_PER_TICK,
    BOT_THIEF_MIN_BODYGUARDS, BOT_THIEF_MIN_THUGS, BOT_THIEF_REBUILD_SLICE_PCT,
    BOT_THIEF_SIPHON_PCT, BOT_THIEF_UNIT_REBUILD_COST, BOUNTY_BONUS_TURNS, BOUNTY_COST_TURNS,
    BOUNTY_BOOST_DURATION_SECS, BOUNTY_COOLDOWN_SECS, DEFAULT_BOUNTY_USDC_COST, DEFAULT_HIRE_USDC_COST, DEFAULT_MIN_SCOUT_FEE,
    FINAL_SHIELDS_DOWN_SECS, MAX_NAME_LEN, MAX_PENDING_BONUS_TURNS, MAX_TURNS,
    PROTECTION_DURATION_SECS,
    ROUND_DURATION_SECS, SCOUT_BPS_DENOMINATOR, SCOUT_MAX_CHANCE_BPS, SCOUT_MIN_CHANCE_BPS,
    STARTING_TURNS, THUG_DEFENSE, TURNS_PER_CYCLE, TURN_CYCLE_SECS,
};

#[contract]
pub struct MobstersEnterpiseContract;

#[contractimpl]
impl MobstersEnterpiseContract {
    /// Initializes `mobsters-enterpise` with an admin address, SEP-41 USDC token contract,
    /// and the disguised Bot Thief enterprise address & name, starting Round 1 for exactly
    /// 72 hours (259,200 seconds).
    pub fn initialize(
        env: Env,
        admin: Address,
        usdc_token: Address,
        bot_thief: Address,
        bot_thief_name: String,
    ) -> Result<GameConfig, Error> {
        if is_initialized(&env) {
            return Err(Error::AlreadyInitialized);
        }

        admin.require_auth();

        if bot_thief == admin || bot_thief == usdc_token {
            return Err(Error::InvalidBotThiefAddress);
        }
        validate_name(&bot_thief_name)?;

        let now = env.ledger().timestamp();
        let round_end = now
            .checked_add(ROUND_DURATION_SECS)
            .ok_or(Error::ArithmeticOverflow)?;

        let mut config = GameConfig {
            admin: admin.clone(),
            usdc_token: usdc_token.clone(),
            bot_thief: bot_thief.clone(),
            bot_thief_name: bot_thief_name.clone(),
            round_id: 1,
            round_start: now,
            round_end,
            hire_usdc_cost: DEFAULT_HIRE_USDC_COST,
            bounty_usdc_cost: DEFAULT_BOUNTY_USDC_COST,
            min_scout_fee: DEFAULT_MIN_SCOUT_FEE,
            total_player_cash: 0,
            bounty_pool: 0,
            bot_thief_rebuild_budget: 0,
            active_enterprises: 0,
            scout_nonce: 0,
        };

        // Spawn the disguised Bot Thief enterprise with its minimum floor garrison
        // (8 Bodyguards + 6 Thugs = 110 defense power) and standard 24-hour protection.
        spawn_bot_thief(&env, &mut config, now)?;
        write_config(&env, &config);

        InitializedEvent {
            admin,
            usdc_token,
            round_id: 1,
            round_start: now,
            round_end,
        }
        .publish(&env);

        Ok(config)
    }

    /// Creates a new enterprise for `owner` with syndicate `name` in the active round by
    /// depositing `initial_deposit` real USDC. Grants 24-hour attack protection and 25 starting turns.
    pub fn create_enterprise(
        env: Env,
        owner: Address,
        name: String,
        initial_deposit: i128,
    ) -> Result<Enterprise, Error> {
        owner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<Enterprise, Error> {
            validate_name(&name)?;
            if initial_deposit <= 0 {
                return Err(Error::InvalidAmount);
            }

            let mut config = read_config(&env)?;
            let now = env.ledger().timestamp();
            if now >= config.round_end {
                return Err(Error::RoundEnded);
            }

            if has_enterprise(&env, config.round_id, &owner) {
                return Err(Error::EnterpriseAlreadyExists);
            }

            let protection_until = new_enterprise_protection_until(now, config.round_end)?;

            let enterprise = Enterprise {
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
                last_bounty_claim_ts: 0,
                last_defense_claim_ts: 0,
                attack_boost_until: 0,
                defense_boost_until: 0,
            };

            // Effects before interaction (CEI).
            config.total_player_cash = config
                .total_player_cash
                .checked_add(initial_deposit)
                .ok_or(Error::ArithmeticOverflow)?;
            config.active_enterprises = config
                .active_enterprises
                .checked_add(1)
                .ok_or(Error::ArithmeticOverflow)?;

            write_config(&env, &config);
            write_enterprise(&env, &enterprise);
            append_enterprise_list(&env, config.round_id, &owner);

            // External interaction: pull real USDC from player into contract escrow.
            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&owner, env.current_contract_address(), &initial_deposit);

            EnterpriseCreatedEvent {
                round_id: config.round_id,
                owner,
                name,
                protection_until,
            }
            .publish(&env);

            Ok(enterprise)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Deposits additional real USDC into an existing active enterprise.
    pub fn deposit_cash(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let mut config = read_config(&env)?;
            let now = env.ledger().timestamp();
            if now >= config.round_end {
                return Err(Error::RoundEnded);
            }

            let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
            if enterprise.settled {
                return Err(Error::AlreadySettled);
            }

            accrue_turns(&mut enterprise, now, config.round_end)?;

            enterprise.cash = enterprise
                .cash
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            config.total_player_cash = config
                .total_player_cash
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;

            let new_cash = enterprise.cash;
            write_config(&env, &config);
            write_enterprise(&env, &enterprise);

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&owner, env.current_contract_address(), &amount);

            CashDepositedEvent {
                round_id: config.round_id,
                owner,
                amount,
            }
            .publish(&env);

            Ok(new_cash)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Voluntarily locks `amount` of the player's unlocked USDC until round settlement.
    ///
    /// Locked cash cannot be withdrawn via `withdraw_cash` until the 72-hour round ends
    /// and `settle_player` releases the full final balance.
    pub fn lock_cash(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let config = read_config(&env)?;
        let now = env.ledger().timestamp();
        if now >= config.round_end {
            return Err(Error::RoundEnded);
        }

        let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
        if enterprise.settled {
            return Err(Error::AlreadySettled);
        }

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
        let total_locked = enterprise.locked_cash;

        write_enterprise(&env, &enterprise);
        bump_instance_ttl(&env);

        CashLockedEvent {
            round_id: config.round_id,
            owner,
            amount,
        }
        .publish(&env);

        Ok(total_locked)
    }

    /// Withdraws `amount` of unlocked real USDC back to `owner`'s wallet.
    ///
    /// Cash is real at all times: any unlocked balance (`cash - locked_cash`) can be
    /// withdrawn immediately without admin approval.
    pub fn withdraw_cash(env: Env, owner: Address, amount: i128) -> Result<i128, Error> {
        owner.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let mut config = read_config(&env)?;
            if owner == config.bot_thief {
                return Err(Error::Unauthorized);
            }

            let now = env.ledger().timestamp();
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

            // Effects before external token transfer (CEI).
            enterprise.cash = enterprise
                .cash
                .checked_sub(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            config.total_player_cash = config
                .total_player_cash
                .checked_sub(amount)
                .ok_or(Error::ArithmeticOverflow)?;

            let remaining_cash = enterprise.cash;
            write_config(&env, &config);
            write_enterprise(&env, &enterprise);

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&env.current_contract_address(), &owner, &amount);

            CashWithdrawnEvent {
                round_id: config.round_id,
                owner,
                amount,
            }
            .publish(&env);

            Ok(remaining_cash)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Funds the contract's dedicated USDC bounty pool (a segregated reserve; bounties pay perks, not USDC).
    ///
    /// Anyone (sponsor, treasury, or admin) may fund the pool. Funds in `bounty_pool`
    /// are strictly separated from player deposits.
    pub fn fund_bounty_pool(env: Env, funder: Address, amount: i128) -> Result<i128, Error> {
        funder.require_auth();
        acquire_reentrancy_guard(&env)?;

        let result = (|| -> Result<i128, Error> {
            if amount <= 0 {
                return Err(Error::InvalidAmount);
            }

            let mut config = read_config(&env)?;
            config.bounty_pool = config
                .bounty_pool
                .checked_add(amount)
                .ok_or(Error::ArithmeticOverflow)?;
            let new_bounty_pool = config.bounty_pool;

            write_config(&env, &config);

            let token_client = token::Client::new(&env, &config.usdc_token);
            token_client.transfer(&funder, env.current_contract_address(), &amount);

            BountyPoolFundedEvent {
                funder,
                amount,
                new_bounty_pool,
            }
            .publish(&env);

            Ok(new_bounty_pool)
        })();

        release_reentrancy_guard(&env);
        result
    }

    /// Spends accrued turns AND the per-unit USDC fee to hire `amount` units of `unit_type`:
    /// - `Hitman`: 2 turns, Attack 10, Defense 2
    /// - `Thug`: 1 turn, Attack 5, Defense 5
    /// - `Bodyguard`: 2 turns, Attack 2, Defense 10
    ///
    /// **Bot Thief Siphon**: 3% of the USDC spent is routed to the Bot Thief enterprise
    /// (with a small slice funding gradual defense rebuilding when needed), and 97% flows
    /// into the segregated USDC bounty pool.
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

        let turns_spent = amount
            .checked_mul(unit_type.turn_cost())
            .ok_or(Error::ArithmeticOverflow)?;
        if enterprise.turns < turns_spent {
            return Err(Error::InsufficientTurns);
        }

        let usdc_spent = i128::from(amount)
            .checked_mul(config.hire_usdc_cost)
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

        let current_power = compute_power_rating(&enterprise)?;
        if current_power > enterprise.peak_power {
            enterprise.peak_power = current_power;
        }

        write_enterprise(&env, &enterprise);

        // Apply 3% Bot Thief siphon + 97% bounty pool routing, then run gradual Bot Thief defense maintenance.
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

    /// Completes a bounty mission costing 2 turns and `config.bounty_usdc_cost` (default 0.50 USDC),
    /// awarding one perk:
    /// - `BountyReward::BonusTurns`: +100 extra turns on the next 10-minute cycle
    /// - `BountyReward::AttackBoost`: +15% attack power for 5 minutes
    /// - `BountyReward::DefenseBoost`: +15% defense power for 5 minutes
    ///
    /// **Daily limits**: `BonusTurns` and `AttackBoost` share one 24-hour "daily pick" cooldown,
    /// and `DefenseBoost` has its own separate 24-hour cooldown
    /// (`Error::BountyCooldownActive` otherwise). The cooldown is tracked per `(round_id, owner)`,
    /// so it starts fresh for each enterprise in a new round.
    ///
    /// Bounties never pay USDC out of `bounty_pool`; the pool only receives the 97% share.
    ///
    /// **Bot Thief Siphon**: 3% of the bounty USDC spend flows to the Bot Thief enterprise,
    /// and 97% flows to the USDC bounty pool.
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

        // Two independent 24-hour cooldowns, checked before any mutation:
        // - `BonusTurns` and `AttackBoost` share the "daily pick" cooldown (`last_bounty_claim_ts`).
        // - `DefenseBoost` has its own cooldown (`last_defense_claim_ts`).
        // A never-claimed enterprise stores 0, which can never be inside a cooldown window
        // because ledger timestamps are far larger than 86,400.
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

        // Pre-validate reward constraints before mutating storage.
        if reward == BountyReward::BonusTurns {
            let next_pending = enterprise
                .pending_bonus_turns
                .checked_add(BOUNTY_BONUS_TURNS)
                .ok_or(Error::ArithmeticOverflow)?;
            if next_pending > MAX_PENDING_BONUS_TURNS {
                return Err(Error::BonusTurnCapExceeded);
            }
        }
        // Boost expiry is computed up front so an overflow rejects before any state change.
        let boost_until = now
            .checked_add(BOUNTY_BOOST_DURATION_SECS)
            .ok_or(Error::ArithmeticOverflow)?;

        // Deduct turns and USDC spend.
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

        write_enterprise(&env, &enterprise);

        // Route 3% siphon to Bot Thief and 97% to bounty pool.
        route_spend_with_bot_thief_siphon(&env, &mut config, usdc_spent)?;

        // Credit chosen bounty perk. Boosts are set (never extended or stacked) to now + 5 min.
        match reward {
            BountyReward::BonusTurns => {
                enterprise.pending_bonus_turns = enterprise
                    .pending_bonus_turns
                    .checked_add(BOUNTY_BONUS_TURNS)
                    .ok_or(Error::ArithmeticOverflow)?;
            }
            BountyReward::AttackBoost => {
                enterprise.attack_boost_until = boost_until;
            }
            BountyReward::DefenseBoost => {
                enterprise.defense_boost_until = boost_until;
            }
        }
        if reward == BountyReward::DefenseBoost {
            enterprise.last_defense_claim_ts = now;
        } else {
            enterprise.last_bounty_claim_ts = now;
        }

        write_enterprise(&env, &enterprise);
        write_config(&env, &config);

        BountyClaimedEvent {
            round_id: config.round_id,
            owner,
            reward,
            usdc_spent,
        }
        .publish(&env);

        Ok(enterprise)
    }

    /// Launches an attack against `defender_addr` using one of the three attack methods:
    /// - `AttackMethod::Hack`: Bodyguards only (8% loot, 20% attacker loss, 10% defender loss)
    /// - `AttackMethod::InvadeHq`: Any unit mix (15% loot, 35% attacker loss, 25% defender loss)
    /// - `AttackMethod::DriveBy`: Thugs only (6% loot, 10% attacker loss, 5% defender loss)
    ///
    /// Rules enforced:
    /// - Bot Thief never initiates attacks (`Error::BotThiefCannotAttack`).
    /// - Defenders inside their 24-hour protection window cannot be attacked.
    /// - Attacking during your own 24-hour protection window immediately forfeits it.
    /// - Winning an attack reveals the defender's post-combat defense power & exact USDC balance
    ///   in `ScoutIntel`; losing reveals nothing.
    /// - Reducing the Bot Thief's defending units to **exactly 0** awards the entire remaining
    ///   Bot Thief USDC balance as a bonus jackpot and resets Bot Thief's balance to 0.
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

        let config = read_config(&env)?;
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

        // Enforce defender's 24-hour new-enterprise protection, except during the final
        // 24 hours of the round, when every new-enterprise shield is down.
        if !final_shields_down(now, config.round_end) && now < defender.protection_until {
            return Err(Error::TargetProtected);
        }

        // Accrue turns for both enterprises up to the current timestamp.
        accrue_turns(&mut attacker, now, config.round_end)?;
        accrue_turns(&mut defender, now, config.round_end)?;

        // Validate unit composition and ownership.
        validate_attack_force(method, &sent_units, &attacker)?;

        let defender_is_bot_thief = defender_addr == config.bot_thief;

        // Enforce Syndicate Rank downward protection (±1 tier) BEFORE forfeiting attacker protection.
        // Punching UP is always allowed; the disguised Bot Thief is huntable by all tiers.
        if !can_attack_by_rank(&attacker, &defender, defender_is_bot_thief)? {
            return Err(Error::RankGapTooLarge);
        }

        // If the attacker initiates combat during their own protection window, forfeit it immediately.
        let mut protection_forfeited = false;
        if now < attacker.protection_until {
            attacker.protection_until = 0;
            protection_forfeited = true;
            ProtectionForfeitedEvent {
                round_id: config.round_id,
                owner: attacker_addr.clone(),
                forfeited_at: now,
            }
            .publish(&env);
        }

        // Resolve deterministic combat and apply cash transfer, casualties, and optional jackpot.
        let outcome = resolve_combat(
            method,
            &sent_units,
            &mut attacker,
            &mut defender,
            defender_is_bot_thief,
            protection_forfeited,
            now,
        )?;

        write_enterprise(&env, &attacker);
        write_enterprise(&env, &defender);

        // Fog-of-war intel update: a successful attack reveals defender's post-combat state.
        if outcome.attacker_won {
            if let (Some(def_power), Some(def_cash)) = (
                outcome.revealed_defense_power,
                outcome.revealed_defender_cash,
            ) {
                let intel = ScoutIntel {
                    target: defender_addr.clone(),
                    defense_power: def_power,
                    cash: def_cash,
                    revealed_at_ts: now,
                    source: IntelSource::AttackWin,
                };
                write_intel(&env, config.round_id, &attacker_addr, &intel);
            }
        }

        bump_instance_ttl(&env);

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
        }
        .publish(&env);

        Ok(outcome)
    }

    /// Pays `fee_usdc` from `caller`'s unlocked enterprise USDC balance to infiltrate
    /// `target` and uncover its current total defense power and exact USDC balance.
    ///
    /// - **Does NOT count as an attack.**
    /// - **Does NOT lift the caller's 24-hour protection.**
    /// - **Does NOT consume turns** (USDC fee only).
    /// - **Success chance**: scales linearly from 35% at `min_scout_fee` (0.50 USDC) up to
    ///   a hard cap of 85% at `10 * min_scout_fee` (5.00 USDC).
    /// - **On success**: scout survives, intel is stored & returned, and `fee_usdc` routes
    ///   into `bounty_pool`.
    /// - **On failure**: scout is caught and killed, 100% of `fee_usdc` is transferred
    ///   directly to `target.cash`, and no intel is revealed.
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

        let success_chance_bps = compute_scout_chance_bps(fee_usdc, config.min_scout_fee)?;

        // Replay-resistant deterministic roll using ledger sequence, timestamp, and monotonic nonce.
        let nonce = config.scout_nonce;
        config.scout_nonce = nonce.checked_add(1).ok_or(Error::ArithmeticOverflow)?;
        let roll = compute_scout_roll(&env, nonce, fee_usdc);
        let success = roll < success_chance_bps;

        // Deduct fee from caller's enterprise balance.
        caller_ent.cash = caller_ent
            .cash
            .checked_sub(fee_usdc)
            .ok_or(Error::ArithmeticOverflow)?;

        let intel_opt = if success {
            // Scout survives: fee routes cleanly into bounty_pool (strict conservation).
            config.total_player_cash = config
                .total_player_cash
                .checked_sub(fee_usdc)
                .ok_or(Error::ArithmeticOverflow)?;
            config.bounty_pool = config
                .bounty_pool
                .checked_add(fee_usdc)
                .ok_or(Error::ArithmeticOverflow)?;

            let intel = ScoutIntel {
                target: target.clone(),
                defense_power: effective_defense_power(&target_ent, now)?,
                cash: target_ent.cash,
                revealed_at_ts: now,
                source: IntelSource::Scout,
            };
            write_intel(&env, config.round_id, &caller, &intel);
            Some(intel)
        } else {
            // Scout caught & killed: 100% of fee transfers directly to target enterprise.
            // total_player_cash stays unchanged (-fee_usdc + fee_usdc = 0).
            target_ent.cash = target_ent
                .cash
                .checked_add(fee_usdc)
                .ok_or(Error::ArithmeticOverflow)?;
            // Preserve identical Soroban write footprint across success & failure branches.
            touch_intel_footprint(&env, config.round_id, &caller, &target);
            None
        };

        // Always persist both caller and target for symmetric Soroban write footprints.
        write_enterprise(&env, &caller_ent);
        write_enterprise(&env, &target_ent);
        write_config(&env, &config);

        ScoutAttemptedEvent {
            round_id: config.round_id,
            caller,
            target,
            fee_usdc,
            success,
            success_chance_bps,
        }
        .publish(&env);

        let (revealed_defense_power, revealed_cash) = match intel_opt {
            Some(intel) => (Some(intel.defense_power), Some(intel.cash)),
            None => (None, None),
        };

        Ok(ScoutResult {
            success,
            success_chance_bps,
            fee_paid: fee_usdc,
            revealed_defense_power,
            revealed_cash,
        })
    }

    /// Permissionlessly executes one gradual defense-maintenance tick for the Bot Thief
    /// using its accumulated rebuild budget (bounded to at most 2 units per tick).
    ///
    /// Also invoked automatically on every player hire/bounty siphon.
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

    /// Settles `player`'s final USDC balance after the 72-hour round ends.
    ///
    /// Permissionless by design: anyone may trigger settlement for a player after
    /// `round_end`. For human players, 100% of final cash (including any locked cash)
    /// is transferred directly to `enterprise.owner`. For the Bot Thief enterprise, any
    /// un-won remaining cash rolls into `bounty_pool` for future rounds.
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

            // Effects before interaction (CEI).
            enterprise.cash = 0;
            enterprise.locked_cash = 0;
            enterprise.settled = true;

            config.total_player_cash = config
                .total_player_cash
                .checked_sub(payout)
                .ok_or(Error::ArithmeticOverflow)?;
            config.active_enterprises = config
                .active_enterprises
                .checked_sub(1)
                .ok_or(Error::ArithmeticOverflow)?;

            if is_bot_thief {
                // Any un-won Bot Thief cash at round end rolls into bounty_pool so 100% stays in-game.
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

    /// Starts the next 72-hour round once the previous round has ended and every
    /// enterprise from the previous round (including the Bot Thief) has been settled.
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

        let next_round_id = config
            .round_id
            .checked_add(1)
            .ok_or(Error::ArithmeticOverflow)?;
        let next_round_end = now
            .checked_add(ROUND_DURATION_SECS)
            .ok_or(Error::ArithmeticOverflow)?;

        config.round_id = next_round_id;
        config.round_start = now;
        config.round_end = next_round_end;

        // Re-spawn the disguised Bot Thief enterprise for the new round.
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
    // Read-Only View Functions (Fog-of-War Aware)
    // -----------------------------------------------------------------------

    /// Returns the global game configuration and accounting state.
    pub fn get_config(env: Env) -> Result<GameConfig, Error> {
        read_config(&env)
    }

    /// Returns the authenticated owner's full enterprise state (including private cash,
    /// unit counts, locked cash, and turns).
    pub fn get_my_enterprise(env: Env, owner: Address) -> Result<Enterprise, Error> {
        owner.require_auth();
        let config = read_config(&env)?;
        read_enterprise(&env, config.round_id, &owner)
    }

    /// Returns the fog-of-war safe public metadata for `target` (hides cash & defense power).
    pub fn get_public_enterprise(env: Env, target: Address) -> Result<PublicEnterprise, Error> {
        let config = read_config(&env)?;
        read_enterprise(&env, config.round_id, &target)?.to_public()
    }

    /// Returns the public Syndicate Rank Tier (1..=5) for `owner` in the active round.
    pub fn get_rank_tier(env: Env, owner: Address) -> Result<u32, Error> {
        let config = read_config(&env)?;
        let ent = read_enterprise(&env, config.round_id, &owner)?;
        Ok(compute_rank_tier(&ent)?.as_u32())
    }

    /// Lists all active-round enterprises (including the disguised Bot Thief) with fog-of-war
    /// safe public metadata only (no exact USDC balance or defense power exposed).
    pub fn list_enterprises(env: Env) -> Result<Vec<PublicEnterprise>, Error> {
        let config = read_config(&env)?;
        let addrs = read_enterprise_list(&env, config.round_id);
        let mut out = Vec::new(&env);
        for addr in addrs.iter() {
            if let Ok(ent) = read_enterprise(&env, config.round_id, &addr) {
                out.push_back(ent.to_public()?);
            }
        }
        Ok(out)
    }

    /// Returns the latest revealed fog-of-war intel that `viewer` has uncovered on `target`
    /// (via a successful scout or winning attack), or `None` if still hidden.
    pub fn get_intel(
        env: Env,
        viewer: Address,
        target: Address,
    ) -> Result<Option<ScoutIntel>, Error> {
        viewer.require_auth();
        let config = read_config(&env)?;
        Ok(read_intel(&env, config.round_id, &viewer, &target))
    }

    /// Computes how many turns `owner` currently has available including lazy 10-minute
    /// cycle accrual and any pending bounty bonus turns, without mutating storage.
    pub fn preview_turns(env: Env, owner: Address) -> Result<u32, Error> {
        owner.require_auth();
        let config = read_config(&env)?;
        let mut enterprise = read_enterprise(&env, config.round_id, &owner)?;
        accrue_turns(&mut enterprise, env.ledger().timestamp(), config.round_end)?;
        Ok(enterprise.turns)
    }

    /// Returns the exact scout success probability in basis points (3500..=8500) for `fee_usdc`.
    pub fn calculate_scout_chance_bps(env: Env, fee_usdc: i128) -> Result<u32, Error> {
        let config = read_config(&env)?;
        if fee_usdc < config.min_scout_fee {
            return Err(Error::ScoutFeeTooLow);
        }
        compute_scout_chance_bps(fee_usdc, config.min_scout_fee)
    }

    /// Returns the current balance of the segregated USDC bounty pool.
    pub fn get_bounty_pool(env: Env) -> Result<i128, Error> {
        Ok(read_config(&env)?.bounty_pool)
    }

    /// Queries the live SEP-41 USDC balance of this contract and verifies the strict
    /// solvency invariant:
    /// `contract_usdc_balance >= total_player_cash + bounty_pool + bot_thief_rebuild_budget`.
    pub fn get_solvency(env: Env) -> Result<SolvencyReport, Error> {
        let config = read_config(&env)?;
        let token_client = token::Client::new(&env, &config.usdc_token);
        let contract_usdc_balance = token_client.balance(&env.current_contract_address());
        let required_balance = config
            .total_player_cash
            .checked_add(config.bounty_pool)
            .and_then(|v| v.checked_add(config.bot_thief_rebuild_budget))
            .ok_or(Error::ArithmeticOverflow)?;

        Ok(SolvencyReport {
            contract_usdc_balance,
            total_player_cash: config.total_player_cash,
            bounty_pool: config.bounty_pool,
            bot_thief_rebuild_budget: config.bot_thief_rebuild_budget,
            required_balance,
            is_solvent: contract_usdc_balance >= required_balance,
        })
    }
}

// ---------------------------------------------------------------------------
// Internal Helpers (Turn Accrual, Bot Thief Siphon/Maintenance, Scout Roll)
// ---------------------------------------------------------------------------

/// Returns true during the final 24 hours of a round: now >= round_end - 24h.
/// In that window the 24-hour new-enterprise shield does not stop attacks.
/// Syndicate Rank (+/-1 tier) protection is unaffected. Uses saturating
/// subtraction so a malformed round_end can never underflow.
pub fn final_shields_down(now: u64, round_end: u64) -> bool {
    now >= round_end.saturating_sub(FINAL_SHIELDS_DOWN_SECS)
}

/// 24-hour shield for a newly created enterprise (or the respawned Bot Thief), unless the
/// round is already in its final 24 hours, in which case the enterprise gets no shield
/// (protection_until = now).
fn new_enterprise_protection_until(now: u64, round_end: u64) -> Result<u64, Error> {
    if final_shields_down(now, round_end) {
        return Ok(now);
    }
    now.checked_add(PROTECTION_DURATION_SECS)
        .ok_or(Error::ArithmeticOverflow)
}

/// Validates that an enterprise name is non-empty and within `MAX_NAME_LEN` bytes.
fn validate_name(name: &String) -> Result<(), Error> {
    if name.is_empty() || name.len() > MAX_NAME_LEN {
        return Err(Error::InvalidName);
    }
    Ok(())
}

/// Spawns the disguised Bot Thief enterprise for `config.round_id` with its minimum
/// garrison floor (8 Bodyguards + 6 Thugs = 110 defense power) and 24-hour protection.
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
        last_bounty_claim_ts: 0,
        last_defense_claim_ts: 0,
        attack_boost_until: 0,
        defense_boost_until: 0,
    };
    bot_enterprise.peak_power = compute_power_rating(&bot_enterprise)?;

    config.active_enterprises = config
        .active_enterprises
        .checked_add(1)
        .ok_or(Error::ArithmeticOverflow)?;

    write_enterprise(env, &bot_enterprise);
    append_enterprise_list(env, config.round_id, &config.bot_thief);
    Ok(())
}

/// Routes a player's USDC spend (`hire_units` or `claim_bounty`):
/// - **3%** goes to the Bot Thief enterprise (splitting 25% into `bot_thief_rebuild_budget`
///   when Bot Thief defense is below target, and the rest into Bot Thief's live `cash` pot).
/// - **97%** goes into `config.bounty_pool`.
/// - Executes one bounded gradual rebuild step for the Bot Thief if needed.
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
            let (target_bg, target_thugs) = compute_bot_thief_target_units(env, config)?;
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

            // Gradually rebuild up to BOT_THIEF_MAX_REBUILD_PER_TICK units if budget permits.
            let _ = rebuild_bot_thief_step(env, config)?;
        } else {
            // If Bot Thief is somehow already settled, route siphon cleanly to bounty_pool.
            config.bounty_pool = config
                .bounty_pool
                .checked_add(siphon)
                .ok_or(Error::ArithmeticOverflow)?;
        }
    }

    Ok(())
}

/// Computes the Bot Thief's target unit counts:
/// - Minimum floor: **8 Bodyguards + 6 Thugs** (110 defense power).
/// - Scales up to **~40% of the average active human player's defense power** when higher.
fn compute_bot_thief_target_units(env: &Env, config: &GameConfig) -> Result<(u32, u32), Error> {
    let addrs = read_enterprise_list(env, config.round_id);
    let mut total_def: u64 = 0;
    let mut human_count: u64 = 0;

    for addr in addrs.iter() {
        if addr == config.bot_thief {
            continue;
        }
        if let Ok(ent) = read_enterprise(env, config.round_id, &addr) {
            if !ent.settled {
                total_def = total_def.saturating_add(compute_defense_power(&ent)?);
                human_count = human_count.saturating_add(1);
            }
        }
    }

    let avg_def = if human_count > 0 {
        total_def / human_count
    } else {
        0
    };
    let target_def = avg_def.saturating_mul(BOT_THIEF_DEFENSE_RATIO_PCT) / 100;

    let min_def = u64::from(BOT_THIEF_MIN_BODYGUARDS) * BODYGUARD_DEFENSE
        + u64::from(BOT_THIEF_MIN_THUGS) * THUG_DEFENSE;

    if target_def <= min_def {
        return Ok((BOT_THIEF_MIN_BODYGUARDS, BOT_THIEF_MIN_THUGS));
    }

    // Add extra Bodyguards (+10 def) and an optional Thug (+5 def) above the floor to match ~40%.
    let extra_def = target_def - min_def;
    let extra_bg = u32::try_from(extra_def / BODYGUARD_DEFENSE).unwrap_or(u32::MAX / 2);
    let rem = extra_def % BODYGUARD_DEFENSE;
    let extra_thugs = if rem >= THUG_DEFENSE { 1 } else { 0 };

    Ok((
        BOT_THIEF_MIN_BODYGUARDS.saturating_add(extra_bg),
        BOT_THIEF_MIN_THUGS.saturating_add(extra_thugs),
    ))
}

/// Gradually rebuilds up to `BOT_THIEF_MAX_REBUILD_PER_TICK` (2) units toward the Bot Thief's
/// target garrison using `config.bot_thief_rebuild_budget`. Every stroop spent from the
/// rebuild budget is moved into `config.bounty_pool` so contract USDC conservation is exact.
fn rebuild_bot_thief_step(env: &Env, config: &mut GameConfig) -> Result<u32, Error> {
    let mut bot = read_enterprise(env, config.round_id, &config.bot_thief)?;
    if bot.settled {
        return Ok(0);
    }

    let (target_bg, target_thugs) = compute_bot_thief_target_units(env, config)?;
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

/// Computes the scout success probability in basis points (3500..=8500):
/// - At `min_scout_fee` (0.50 USDC): **35%** (3,500 bps)
/// - Linearly scales up to **85%** (8,500 bps) at `10 * min_scout_fee` (5.00 USDC)
fn compute_scout_chance_bps(fee_usdc: i128, min_fee: i128) -> Result<u32, Error> {
    if min_fee <= 0 {
        return Err(Error::InvalidAmount);
    }
    let max_fee = min_fee
        .checked_mul(10)
        .ok_or(Error::ArithmeticOverflow)?;
    if fee_usdc <= min_fee {
        return Ok(SCOUT_MIN_CHANCE_BPS);
    }
    if fee_usdc >= max_fee {
        return Ok(SCOUT_MAX_CHANCE_BPS);
    }

    let fee_above_min = fee_usdc
        .checked_sub(min_fee)
        .ok_or(Error::ArithmeticOverflow)?;
    let fee_span = max_fee
        .checked_sub(min_fee)
        .ok_or(Error::ArithmeticOverflow)?;
    let bonus_bps = fee_above_min
        .checked_mul(i128::from(SCOUT_MAX_CHANCE_BPS - SCOUT_MIN_CHANCE_BPS))
        .ok_or(Error::ArithmeticOverflow)?
        / fee_span;

    let bonus_u32 = u32::try_from(bonus_bps).map_err(|_| Error::ArithmeticOverflow)?;
    Ok(SCOUT_MIN_CHANCE_BPS
        .saturating_add(bonus_u32)
        .min(SCOUT_MAX_CHANCE_BPS))
}

/// Computes a deterministic, replay-resistant roll in `0..10_000` using SHA-256 over
/// ledger sequence, ledger timestamp, monotonic `scout_nonce`, and `fee_usdc`.
fn compute_scout_roll(env: &Env, nonce: u64, fee_usdc: i128) -> u32 {
    let mut preimage = [0u8; 36];
    preimage[0..4].copy_from_slice(&env.ledger().sequence().to_be_bytes());
    preimage[4..12].copy_from_slice(&env.ledger().timestamp().to_be_bytes());
    preimage[12..20].copy_from_slice(&nonce.to_be_bytes());
    preimage[20..36].copy_from_slice(&fee_usdc.to_be_bytes());

    let digest = env.crypto().sha256(&Bytes::from_slice(env, &preimage));
    let arr = digest.to_array();
    let sample = u32::from_be_bytes([arr[0], arr[1], arr[2], arr[3]]);
    sample % SCOUT_BPS_DENOMINATOR
}

/// Lazily credits 25 turns per elapsed 10-minute (600s) cycle up to `min(now, round_end)`,
/// preserving any fractional remainder seconds so players never lose partial cycles.
///
/// If at least one full 10-minute cycle has elapsed, any queued `pending_bonus_turns`
/// from `BountyReward::BonusTurns` are credited and cleared.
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
