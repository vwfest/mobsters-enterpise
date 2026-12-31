use soroban_sdk::{contracttype, Address, String, Vec};

// ---------------------------------------------------------------------------
// Game Constants (v2 Consolidated Specification for mobsters-enterprise)
// ---------------------------------------------------------------------------

/// Standard Stellar Testnet USDC decimal places (7 decimals: 1 USDC = 10_000_000 stroops).
pub const USDC_DECIMALS: u32 = 7;

/// 1.0000000 Testnet USDC expressed in stroops.
pub const ONE_USDC: i128 = 10_000_000;

/// Duration of one turn-regeneration cycle: 10 minutes (600 seconds).
pub const TURN_CYCLE_SECS: u64 = 600;

/// Number of turns granted to each enterprise every 10-minute cycle.
pub const TURNS_PER_CYCLE: u32 = 25;

/// Starting turns granted when an enterprise is created (one full cycle).
pub const STARTING_TURNS: u32 = 25;

/// New-enterprise attack protection window: 12 hours (43,200 seconds).
/// Capped at `round_end - FINAL_SHIELDS_DOWN_SECS` so no shield is ever active in the final 24h.
pub const PROTECTION_DURATION_SECS: u64 = 43_200;

/// Final stretch of a round during which every new-enterprise shield is down: 24 hours (86,400 seconds).
pub const FINAL_SHIELDS_DOWN_SECS: u64 = 86_400;

/// Default duration of a competitive round: 3 days / 72 hours (259,200 seconds).
pub const ROUND_DURATION_SECS: u64 = 259_200;

/// Minimum allowed round duration for configurable test rounds: 60 seconds.
pub const MIN_ROUND_DURATION_SECS: u64 = 60;

/// Turn cost to execute an attack.
pub const ATTACK_COST_TURNS: u32 = 3;

/// Per-attacker-per-target attack cooldown: 1 hour (3,600 seconds).
/// Applies to both attacking and scoring (revenge bypasses this once, then sets it afterward).
pub const ATTACK_PAIR_COOLDOWN_SECS: u64 = 3_600;

/// Revenge window after being attacked by a human player: 12 hours (43,200 seconds).
pub const REVENGE_WINDOW_SECS: u64 = 43_200;

/// Bounded maximum pending revenge entries stored per player per round.
pub const MAX_PENDING_REVENGES: u32 = 32;

/// Scout intel expiration window: 6 hours (21,600 seconds).
pub const SCOUT_INTEL_TTL_SECS: u64 = 21_600;

/// Turn cost to execute a bounty mission.
pub const BOUNTY_COST_TURNS: u32 = 2;

/// Bonus turns credited on the next 10-minute cycle when choosing `BountyReward::BonusTurns`.
pub const BOUNTY_BONUS_TURNS: u32 = 100;

/// Minimum time between two bounty claims by the same enterprise: 24 hours (86,400 seconds).
pub const BOUNTY_COOLDOWN_SECS: u64 = 86_400;

/// Duration of an `AttackBoost` or `DefenseBoost` bounty perk: 5 minutes (300 seconds).
pub const BOUNTY_BOOST_DURATION_SECS: u64 = 300;

/// Bounty perk multiplier in basis points: +15% (11,500 / 10,000), rounded DOWN.
pub const BOUNTY_BOOST_BPS: u64 = 11_500;
pub const BPS_DENOMINATOR: u64 = 10_000;

/// Minimum initial deposit required to create an enterprise (anti-Sybil floor): 1.00 Testnet USDC.
pub const MIN_CREATE_DEPOSIT_USDC: i128 = ONE_USDC;

/// Minimum cumulative round deposit required to count as a non-Sybil active account
/// for Bot Thief average-defense scaling and Strategy Score eligibility: 5.00 Testnet USDC.
pub const MIN_SYBIL_STAKE_USDC: i128 = 5 * ONE_USDC;

/// Default USDC spend fee per unit hired: 0.10 Testnet USDC (1_000_000 stroops).
/// 3% of this spend siphons to the Bot Thief; 97% funds the round jackpot pool.
pub const DEFAULT_HIRE_USDC_COST: i128 = 1_000_000;

/// Default USDC spend fee per bounty executed: 0.50 Testnet USDC (5_000_000 stroops).
/// 3% of this spend siphons to the Bot Thief; 97% funds the round jackpot pool.
pub const DEFAULT_BOUNTY_USDC_COST: i128 = 5_000_000;

/// Default minimum USDC fee to scout another enterprise: 0.50 Testnet USDC (5_000_000 stroops).
pub const DEFAULT_MIN_SCOUT_FEE: i128 = 5_000_000;

/// Bot Thief siphon rate on player USDC spend (hiring units & bounties): 3%.
pub const BOT_THIEF_SIPHON_PCT: i128 = 3;

/// Fraction of incoming Bot Thief siphon allocated to gradual defense rebuilding when damaged: 25%.
pub const BOT_THIEF_REBUILD_SLICE_PCT: i128 = 25;

/// Target Bot Thief defense ratio relative to average qualified human player defense power: 40%.
pub const BOT_THIEF_DEFENSE_RATIO_PCT: u64 = 40;

/// Minimum Bot Thief garrison floor: 8 Bodyguards + 6 Thugs (defense power = 110).
pub const BOT_THIEF_MIN_BODYGUARDS: u32 = 8;
pub const BOT_THIEF_MIN_THUGS: u32 = 6;

/// Rebuild cost per unit from the Bot Thief's rebuild budget: 0.001 Testnet USDC (10_000 stroops).
pub const BOT_THIEF_UNIT_REBUILD_COST: i128 = 10_000;

/// Maximum units the Bot Thief may rebuild per incoming siphon / maintenance tick.
pub const BOT_THIEF_MAX_REBUILD_PER_TICK: u32 = 2;

/// Scout success chance bounds in basis points (out of 10,000):
/// - Base scales linearly from 35% (3,500 bps) at `min_scout_fee` up to 85% (8,500 bps) at `10 * min_scout_fee`
/// - Reduced by `SCOUT_TARGET_TIER_PENALTY_BPS` (500 bps = 5%) per target rank tier above Tier 1
/// - Hard-capped strictly below 100% at 85% (`SCOUT_MAX_CHANCE_BPS`) and floored at 15% (`SCOUT_MIN_EFFECTIVE_CHANCE_BPS`).
pub const SCOUT_MIN_CHANCE_BPS: u32 = 3_500;
pub const SCOUT_MAX_CHANCE_BPS: u32 = 8_500;
pub const SCOUT_TARGET_TIER_PENALTY_BPS: u32 = 500;
pub const SCOUT_MIN_EFFECTIVE_CHANCE_BPS: u32 = 1_500;
pub const SCOUT_BPS_DENOMINATOR: u32 = 10_000;

// ---------------------------------------------------------------------------
// Jackpot Payout & Strategy Score Constants
// ---------------------------------------------------------------------------

/// Developer fee share of the round jackpot pool: 10% (1,000 bps).
pub const DEV_FEE_BPS: u64 = 1_000;

/// Player jackpot share of the round jackpot pool: 90% (9,000 bps).
pub const PLAYER_JACKPOT_BPS: u64 = 9_000;

/// Tier weights splitting the 90% player jackpot share across the 5 rank tiers (sum = 10,000 bps = 100%).
pub const TIER_1_WEIGHT_BPS: u64 = 1_000; // 10%
pub const TIER_2_WEIGHT_BPS: u64 = 1_200; // 12%
pub const TIER_3_WEIGHT_BPS: u64 = 1_800; // 18%
pub const TIER_4_WEIGHT_BPS: u64 = 2_500; // 25%
pub const TIER_5_WEIGHT_BPS: u64 = 3_500; // 35%

/// Ordered tier weights indexed by `(tier - 1)`: Tier 1..=Tier 5.
pub const TIER_WEIGHT_BPS: [u64; 5] = [
    TIER_1_WEIGHT_BPS,
    TIER_2_WEIGHT_BPS,
    TIER_3_WEIGHT_BPS,
    TIER_4_WEIGHT_BPS,
    TIER_5_WEIGHT_BPS,
];

/// Base win bonus for a qualifying equal-power raid victory (in stroop-equivalent Strategy Score units).
pub const WIN_BONUS_BASE_POINTS: i128 = 100 * ONE_USDC;

/// Base defense bonus for holding off a qualifying equal-power raid (in stroop-equivalent Strategy Score units).
pub const DEFENSE_BONUS_BASE_POINTS: i128 = 100 * ONE_USDC;

/// Minimum opponent-to-self power ratio in bps (50%) required to earn non-revenge combat bonus points.
pub const SCORE_WEAK_TARGET_MIN_RATIO_BPS: u64 = 5_000;

/// Maximum opponent-to-self power ratio multiplier in bps (2.0x) for giant-slaying / underdog defense.
pub const SCORE_MAX_POWER_RATIO_BPS: u64 = 20_000;

/// Bounded maximum leaders tracked per tier in persistent storage (O(1) bounded work).
pub const MAX_TIER_LEADERS_PER_TIER: u32 = 16;

/// Maximum enterprises returned by unpaginated `list_enterprises`.
pub const MAX_LIST_ENTERPRISES: u32 = 100;

/// Maximum UTF-8 byte length for an enterprise name.
pub const MAX_NAME_LEN: u32 = 32;

/// Maximum banked turns per enterprise: 10 hours of regeneration (1,500 turns).
pub const MAX_TURNS: u32 = 1_500;

/// Overflow-safe upper bound on queued next-cycle bonus turns.
pub const MAX_PENDING_BONUS_TURNS: u32 = 100;

// Unit costs and combat stats
pub const HITMAN_COST_TURNS: u32 = 2;
pub const HITMAN_ATTACK: u64 = 10;
pub const HITMAN_DEFENSE: u64 = 2;

pub const THUG_COST_TURNS: u32 = 1;
pub const THUG_ATTACK: u64 = 5;
pub const THUG_DEFENSE: u64 = 5;

pub const BODYGUARD_COST_TURNS: u32 = 2;
pub const BODYGUARD_ATTACK: u64 = 2;
pub const BODYGUARD_DEFENSE: u64 = 10;

// Attack method percentages (out of 100)
pub const HACK_LOOT_PCT: i128 = 8;
pub const HACK_ATTACKER_LOSS_PCT: u64 = 20;
pub const HACK_DEFENDER_LOSS_PCT: u64 = 10;

pub const INVADE_LOOT_PCT: i128 = 15;
pub const INVADE_ATTACKER_LOSS_PCT: u64 = 35;
pub const INVADE_DEFENDER_LOSS_PCT: u64 = 25;

pub const DRIVEBY_LOOT_PCT: i128 = 6;
pub const DRIVEBY_ATTACKER_LOSS_PCT: u64 = 10;
pub const DRIVEBY_DEFENDER_LOSS_PCT: u64 = 5;

// Syndicate Rank Tier thresholds
pub const RANK_TIER_2_MIN_POWER: u64 = 200;
pub const RANK_TIER_3_MIN_POWER: u64 = 600;
pub const RANK_TIER_4_MIN_POWER: u64 = 1_500;
pub const RANK_TIER_5_MIN_POWER: u64 = 3_500;

// ---------------------------------------------------------------------------
// Public Contract Types
// ---------------------------------------------------------------------------

/// Public Syndicate Rank Tier (1..=5) derived from Offense + Defense power.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RankTier {
    /// 0 – 199 power
    StreetRunner = 1,
    /// 200 – 599 power
    Enforcer = 2,
    /// 600 – 1,499 power
    Capo = 3,
    /// 1,500 – 3,499 power
    Underboss = 4,
    /// 3,500+ power
    Don = 5,
}

impl RankTier {
    /// Returns the numeric tier value (1..=5).
    pub const fn as_u32(self) -> u32 {
        self as u32
    }
}

/// Hireable unit types in `mobsters-enterpise`.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum UnitType {
    /// Cost: 2 turns | Attack: 10 | Defense: 2 (offensive specialist)
    Hitman = 0,
    /// Cost: 1 turn | Attack: 5 | Defense: 5 (versatile, required for Drive-by)
    Thug = 1,
    /// Cost: 2 turns | Attack: 2 | Defense: 10 (defensive specialist, required for Hack)
    Bodyguard = 2,
}

impl UnitType {
    /// Returns the turn cost to hire one unit of this type.
    pub const fn turn_cost(self) -> u32 {
        match self {
            UnitType::Hitman => HITMAN_COST_TURNS,
            UnitType::Thug => THUG_COST_TURNS,
            UnitType::Bodyguard => BODYGUARD_COST_TURNS,
        }
    }
}

/// The three supported attack methods after a defender's protection ends.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum AttackMethod {
    /// Bodyguards only. Winner takes 8% of defender cash; 20% attacker loss, 10% defender loss.
    Hack = 0,
    /// Any mix of units. Winner takes 15% of defender cash; 35% attacker loss, 25% defender loss.
    InvadeHq = 1,
    /// Thugs only. Winner takes 6% of defender cash; 10% attacker loss, 5% defender loss (safest).
    DriveBy = 2,
}

/// Perk choice when completing a 2-turn bounty. Bounties never pay USDC out of `bounty_pool`.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum BountyReward {
    /// +100 extra turns credited on the next 10-minute cycle. Shares the 24h daily-pick cooldown.
    BonusTurns = 0,
    /// +15% offensive attack power for 5 minutes (rounded down, never stacks). Shares 24h daily-pick cooldown.
    AttackBoost = 1,
    /// +15% defensive power for 5 minutes (rounded down, never stacks). Own 24h cooldown.
    DefenseBoost = 2,
}

/// How fog-of-war intel about a target enterprise was acquired.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum IntelSource {
    /// Revealed via a successful `scout_enterprise` probe.
    Scout = 0,
    /// Revealed automatically after winning an `attack` against the target.
    AttackVictory = 1,
}

/// Exact counts of units committed to an attack or lost as casualties.
#[contracttype]
#[derive(Copy, Clone, Debug, Default, Eq, PartialEq)]
pub struct UnitForce {
    pub hitmen: u32,
    pub thugs: u32,
    pub bodyguards: u32,
}

impl UnitForce {
    /// Total number of units in this force using saturating arithmetic.
    pub const fn total(&self) -> u64 {
        (self.hitmen as u64) + (self.thugs as u64) + (self.bodyguards as u64)
    }
}

/// Stored per-viewer fog-of-war snapshot of a target enterprise's hidden state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScoutIntel {
    pub target: Address,
    /// Target's defense power at the time of reveal.
    pub defense_power: u64,
    /// Target's Testnet USDC balance (stroops) at the time of reveal.
    pub cash: i128,
    /// Ledger timestamp when this intel was captured.
    pub revealed_at_ts: u64,
    /// Ledger timestamp when this intel expires (`revealed_at_ts + SCOUT_INTEL_TTL_SECS`).
    pub expires_at_ts: u64,
    /// Whether acquired via scouting or winning an attack.
    pub source: IntelSource,
}

/// Result returned by `scout_enterprise`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScoutResult {
    /// True if the scout infiltrated and returned with intel; false if caught and killed.
    pub success: bool,
    /// Computed success probability in basis points (1500..=8500).
    pub success_chance_bps: u32,
    /// Total Testnet USDC fee paid by the caller (stroops).
    pub fee_paid: i128,
    /// Revealed target defense power if `success == true`, otherwise `None`.
    pub revealed_defense_power: Option<u64>,
    /// Revealed target Testnet USDC balance if `success == true`, otherwise `None`.
    pub revealed_cash: Option<i128>,
    /// Expiration timestamp of the intel if `success == true`, otherwise `0`.
    pub intel_expires_at: u64,
}

/// Pending revenge right granted to a human defender when attacked by another human player.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingRevenge {
    pub attacker: Address,
    /// Exclusive expiry timestamp: active iff `now < expires_at` (`11:59:59` allowed, `12:00:00` expired).
    pub expires_at: u64,
}

/// Full private state of a player's (or the disguised Bot Thief's) enterprise for a single round.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Enterprise {
    pub owner: Address,
    pub name: String,
    pub round_id: u32,
    /// Total Testnet USDC vault balance in stroops (includes `locked_cash`).
    pub cash: i128,
    /// Portion of `cash` voluntarily locked until round end.
    pub locked_cash: i128,
    /// Currently available turns (max `MAX_TURNS`).
    pub turns: u32,
    /// Queued bonus turns from `BountyReward::BonusTurns`, credited on next 10-min cycle.
    pub pending_bonus_turns: u32,
    /// Ledger timestamp of the last turn accrual boundary.
    pub last_turn_ts: u64,
    /// Timestamp until which new-enterprise attack protection holds (12h max, capped at round_end - 24h).
    pub protection_until: u64,
    pub hitmen: u32,
    pub thugs: u32,
    pub bodyguards: u32,
    /// True once `settle_player` has paid out this enterprise after `round_end`.
    pub settled: bool,
    pub wins: u32,
    pub losses: u32,
    /// Monotonically non-decreasing peak Offense + Defense power reached during this round.
    pub peak_power: u64,
    /// Monotonically non-decreasing prize tier (1..=5) derived from `peak_power` (anti-sandbagging).
    pub peak_tier: u32,
    /// Cumulative Testnet USDC deposited during this round (for Sybil qualification).
    pub total_deposited: i128,
    /// Total USDC loot won from qualifying human raids this round (stroops).
    pub raid_loot_won: i128,
    /// Total USDC loot lost to qualifying human raids this round (stroops).
    pub raid_loot_lost: i128,
    /// Total combat bonus points earned (winning raids + successful defenses).
    pub combat_bonus_won: i128,
    /// Total combat bonus points deducted (losing raids as defender or failing attacks as attacker).
    pub combat_bonus_lost: i128,
    /// Cached Strategy Score: `max(0, raid_loot_won - raid_loot_lost) + max(0, combat_bonus_won - combat_bonus_lost)`.
    pub strategy_score: i128,
    /// Count of qualifying gameplay actions taken this round (hires, bounties, scouts, attacks).
    pub actions_taken: u32,
    /// Whether this enterprise is currently counted in `config.qualified_human_count`.
    pub counts_for_sybil: bool,
    /// Defense power last contributed to `config.qualified_total_defense` for exact O(1) updates.
    pub counted_defense: u64,
    /// Ledger timestamp of the last `BonusTurns` or `AttackBoost` bounty claim (0 if never claimed).
    pub last_bounty_claim_ts: u64,
    /// Ledger timestamp of the last `DefenseBoost` bounty claim (0 if never claimed).
    pub last_defense_claim_ts: u64,
    /// Ledger timestamp until which the +15% Attack Boost perk is active.
    pub attack_boost_until: u64,
    /// Ledger timestamp until which the +15% Defense Boost perk is active.
    pub defense_boost_until: u64,
}

impl Enterprise {
    /// Total living units across all three classes.
    pub const fn total_units(&self) -> u64 {
        (self.hitmen as u64) + (self.thugs as u64) + (self.bodyguards as u64)
    }

    /// True if this human enterprise meets the anti-Sybil minimum stake (5 USDC deposited) and has units/activity.
    pub const fn is_sybil_qualified(&self) -> bool {
        self.total_deposited >= MIN_SYBIL_STAKE_USDC && self.total_units() > 0
    }

    /// Projects this enterprise into its fog-of-war safe public metadata.
    pub fn to_public(&self) -> Result<PublicEnterprise, crate::errors::Error> {
        let tier = crate::combat::compute_rank_tier(self)?.as_u32();
        Ok(PublicEnterprise {
            owner: self.owner.clone(),
            name: self.name.clone(),
            round_id: self.round_id,
            protection_until: self.protection_until,
            settled: self.settled,
            wins: self.wins,
            losses: self.losses,
            rank_tier: tier,
            peak_tier: self.peak_tier,
            strategy_score: self.strategy_score,
            attack_boost_until: self.attack_boost_until,
            defense_boost_until: self.defense_boost_until,
        })
    }
}

/// Fog-of-war safe public view of an enterprise returned by `list_enterprises` and
/// `get_public_enterprise`. Deliberately omits exact Testnet USDC balance, unit counts, and defense power.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PublicEnterprise {
    pub owner: Address,
    pub name: String,
    pub round_id: u32,
    pub protection_until: u64,
    pub settled: bool,
    pub wins: u32,
    pub losses: u32,
    /// Public Syndicate Rank Tier (1..=5) for combat rank-gap checks.
    pub rank_tier: u32,
    /// Monotonic round prize tier (1..=5) based on peak power.
    pub peak_tier: u32,
    /// Public round Strategy Score.
    pub strategy_score: i128,
    pub attack_boost_until: u64,
    pub defense_boost_until: u64,
}

/// Global contract configuration and accounting state stored in Soroban instance storage.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GameConfig {
    pub admin: Address,
    pub usdc_token: Address,
    /// Dedicated developer fee recipient (10% of finalized round jackpot pool).
    pub dev_fee_address: Address,
    /// Disguised Bot Thief address (appears as a normal enterprise in `list_enterprises`).
    pub bot_thief: Address,
    /// Disguised syndicate name for the Bot Thief enterprise.
    pub bot_thief_name: String,
    /// Active competitive round number (starts at 1).
    pub round_id: u32,
    pub round_start: u64,
    pub round_end: u64,
    /// Configured round duration in seconds (default 72h = 259,200s; configurable for test instances).
    pub round_duration_secs: u64,
    /// Sum of `cash` across all unsettled enterprises in the active round (players + Bot Thief).
    pub total_player_cash: i128,
    /// Segregated Testnet USDC jackpot / bounty pool (receives 97% of player hires/bounties + scout fees).
    pub bounty_pool: i128,
    /// Segregated Bot Thief defense-rebuild reserve.
    pub bot_thief_rebuild_budget: i128,
    /// Segregated reserve holding finalized round jackpot shares & dev fees awaiting claim.
    pub unclaimed_jackpot_reserve: i128,
    /// Number of currently unsettled enterprises (human players + Bot Thief).
    pub active_enterprises: u32,
    /// O(1) running count of unsettled Sybil-qualified human enterprises.
    pub qualified_human_count: u64,
    /// O(1) running sum of defense power across unsettled Sybil-qualified human enterprises.
    pub qualified_total_defense: u64,
    pub hire_usdc_cost: i128,
    pub bounty_usdc_cost: i128,
    pub min_scout_fee: i128,
    pub scout_nonce: u64,
}

/// Bounded leaderboard entry for a single rank tier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TierLeaderEntry {
    pub owner: Address,
    pub name: String,
    pub strategy_score: i128,
    pub peak_tier: u32,
}

/// Live view of a single tier's jackpot share and top Strategy Score leaders.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TierLeaderboardView {
    pub tier: u32,
    pub weight_bps: u64,
    pub estimated_prize_usdc: i128,
    pub leaders: Vec<TierLeaderEntry>,
}

/// Immutable per-tier prize snapshot created when a round jackpot is finalized.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundTierSnapshot {
    pub tier: u32,
    pub weight_bps: u64,
    pub tier_share_usdc: i128,
    pub winning_score: i128,
    pub winners: Vec<Address>,
    pub per_winner_payout: i128,
}

/// Immutable round jackpot snapshot enabling claim-based payouts with zero unbounded loops.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundJackpotSnapshot {
    pub round_id: u32,
    pub total_pool_usdc: i128,
    pub dev_fee_usdc: i128,
    pub dev_fee_address: Address,
    pub dev_fee_claimed: bool,
    pub player_pool_usdc: i128,
    pub rollover_usdc: i128,
    pub tiers: Vec<RoundTierSnapshot>,
}

/// Structured result returned from an `attack` invocation.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AttackOutcome {
    pub attacker_won: bool,
    pub attack_power: u64,
    pub revealed_defense_power: Option<u64>,
    pub revealed_defender_cash: Option<i128>,
    pub cash_stolen: i128,
    pub jackpot_payout: i128,
    pub attacker_losses: UnitForce,
    pub defender_losses: UnitForce,
    pub protection_forfeited: bool,
    /// Net Strategy Score change for the attacker from this raid.
    pub attacker_score_delta: i128,
    /// Net Strategy Score change for the defender from this raid.
    pub defender_score_delta: i128,
    /// True if this attack consumed a pending Revenge right.
    pub revenge_used: bool,
    /// Expiry timestamp of the Revenge right granted to the defender (0 if none granted).
    pub revenge_granted_until: u64,
}

/// Live on-chain solvency snapshot comparing actual Testnet USDC balance vs all contract liabilities.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SolvencyReport {
    pub contract_usdc_balance: i128,
    pub total_player_cash: i128,
    pub bounty_pool: i128,
    pub bot_thief_rebuild_budget: i128,
    pub unclaimed_jackpot_reserve: i128,
    pub required_balance: i128,
    pub is_solvent: bool,
}
