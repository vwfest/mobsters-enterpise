use soroban_sdk::{contracttype, Address, String};

// ---------------------------------------------------------------------------
// Game Constants (Exact Consolidated Specification for mobsters-enterpise)
// ---------------------------------------------------------------------------

/// Standard Stellar USDC decimal places (7 decimals: 1 USDC = 10_000_000 stroops).
pub const USDC_DECIMALS: u32 = 7;

/// 1.0000000 USDC expressed in stroops.
pub const ONE_USDC: i128 = 10_000_000;

/// Duration of one turn-regeneration cycle: 10 minutes (600 seconds).
pub const TURN_CYCLE_SECS: u64 = 600;

/// Number of turns granted to each enterprise every 10-minute cycle.
pub const TURNS_PER_CYCLE: u32 = 25;

/// Starting turns granted when an enterprise is created (one full cycle).
pub const STARTING_TURNS: u32 = 25;

/// New-enterprise attack protection window: 24 hours (86,400 seconds).
pub const PROTECTION_DURATION_SECS: u64 = 86_400;

/// Final stretch of a round during which every new-enterprise shield is down: 24 hours.
pub const FINAL_SHIELDS_DOWN_SECS: u64 = 86_400;

/// Exact duration of a competitive round: 3 days / 72 hours (259,200 seconds).
pub const ROUND_DURATION_SECS: u64 = 259_200;

/// Turn cost to execute a bounty mission.
pub const BOUNTY_COST_TURNS: u32 = 2;

/// Bonus turns credited on the next 10-minute cycle when choosing `BountyReward::BonusTurns`.
pub const BOUNTY_BONUS_TURNS: u32 = 100;

/// Minimum time between two bounty claims by the same enterprise: 24 hours (86,400 seconds).
/// Shared across every `BountyReward` type. Resets naturally each round because enterprises
/// are stored per `(round_id, owner)`.
pub const BOUNTY_COOLDOWN_SECS: u64 = 86_400;

/// Duration of an `AttackBoost` or `DefenseBoost` bounty perk: 5 minutes (300 seconds).
pub const BOUNTY_BOOST_DURATION_SECS: u64 = 300;

/// Bounty perk multiplier in basis points: +15% (11,500 / 10,000), rounded DOWN.
/// Boosts never stack: an active boost is always exactly this multiplier.
pub const BOUNTY_BOOST_BPS: u64 = 11_500;
pub const BPS_DENOMINATOR: u64 = 10_000;

/// Default USDC spend fee per unit hired: 0.10 USDC (1_000_000 stroops).
/// 3% of this spend siphons to the Bot Thief; 97% funds the USDC bounty pool.
pub const DEFAULT_HIRE_USDC_COST: i128 = 1_000_000;

/// Default USDC spend fee per bounty executed: 0.50 USDC (5_000_000 stroops).
/// 3% of this spend siphons to the Bot Thief; 97% funds the USDC bounty pool.
pub const DEFAULT_BOUNTY_USDC_COST: i128 = 5_000_000;

/// Default minimum USDC fee to scout another enterprise: 0.50 USDC (5_000_000 stroops).
pub const DEFAULT_MIN_SCOUT_FEE: i128 = 5_000_000;

/// Bot Thief siphon rate on player USDC spend (hiring units & bounties): 3%.
pub const BOT_THIEF_SIPHON_PCT: i128 = 3;

/// Fraction of incoming Bot Thief siphon allocated to gradual defense rebuilding when damaged: 25%.
pub const BOT_THIEF_REBUILD_SLICE_PCT: i128 = 25;

/// Target Bot Thief defense ratio relative to average active player defense power: 40%.
pub const BOT_THIEF_DEFENSE_RATIO_PCT: u64 = 40;

/// Minimum Bot Thief garrison floor: 8 Bodyguards + 6 Thugs (defense power = 110).
pub const BOT_THIEF_MIN_BODYGUARDS: u32 = 8;
pub const BOT_THIEF_MIN_THUGS: u32 = 6;

/// Rebuild cost per unit from the Bot Thief's rebuild budget: 0.001 USDC (10_000 stroops).
pub const BOT_THIEF_UNIT_REBUILD_COST: i128 = 10_000;

/// Maximum units the Bot Thief may rebuild per incoming siphon / maintenance tick,
/// ensuring defense recovery after combat losses is gradual rather than instant.
pub const BOT_THIEF_MAX_REBUILD_PER_TICK: u32 = 2;

/// Scout success chance bounds in basis points (out of 10,000):
/// - 35% (3,500 bps) at `min_scout_fee` (0.50 USDC)
/// - Scales linearly up to 85% (8,500 bps) at `10 * min_scout_fee` (5.00 USDC)
pub const SCOUT_MIN_CHANCE_BPS: u32 = 3_500;
pub const SCOUT_MAX_CHANCE_BPS: u32 = 8_500;
pub const SCOUT_BPS_DENOMINATOR: u32 = 10_000;

/// Maximum UTF-8 byte length for an enterprise name.
pub const MAX_NAME_LEN: u32 = 32;

/// Maximum banked turns per enterprise: 10 hours of regeneration
/// (10 hours = 60 cycles * 25 turns/cycle = 1,500 turns).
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

// Syndicate Rank Tier thresholds (effective power = max(current_power, peak_power / 2))
pub const RANK_TIER_2_MIN_POWER: u64 = 200;
pub const RANK_TIER_3_MIN_POWER: u64 = 600;
pub const RANK_TIER_4_MIN_POWER: u64 = 1_500;
pub const RANK_TIER_5_MIN_POWER: u64 = 3_500;

// ---------------------------------------------------------------------------
// Public Contract Types
// ---------------------------------------------------------------------------

/// Public Syndicate Rank Tier (1..=5) derived from Offense + Defense effective power.
///
/// Allows players to see a rival's competitive league without leaking exact defense power,
/// unit composition, or USDC vault balance.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RankTier {
    /// 0 – 199 effective power
    StreetRunner = 1,
    /// 200 – 599 effective power
    Enforcer = 2,
    /// 600 – 1,499 effective power
    Capo = 3,
    /// 1,500 – 3,499 effective power
    Underboss = 4,
    /// 3,500+ effective power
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
    /// Receive +100 extra turns on the next 10-minute turn cycle.
    BonusTurns = 0,
    /// +15% attack power for 24 hours from the claim (non-stacking).
    AttackBoost = 1,
    /// +15% defense power for 24 hours from the claim (non-stacking).
    DefenseBoost = 2,
}

/// How fog-of-war intelligence on another enterprise was obtained.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum IntelSource {
    /// Obtained via a successful `scout_enterprise` infiltration.
    Scout = 0,
    /// Obtained automatically upon winning an `attack` against the target.
    AttackWin = 1,
}

/// A composition of units committed to an attack or lost in combat.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq, Default)]
pub struct UnitForce {
    pub hitmen: u32,
    pub thugs: u32,
    pub bodyguards: u32,
}

/// Full persistent state for an enterprise within a specific round.
///
/// Only returned to the authenticated owner via `get_my_enterprise`. Other players
/// see `PublicEnterprise` (fog-of-war) until they reveal `ScoutIntel`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Enterprise {
    /// Wallet address that owns and controls this enterprise.
    pub owner: Address,
    /// Display name of the syndicate (the Bot Thief uses a normal syndicate name too).
    pub name: String,
    /// Round number this enterprise belongs to.
    pub round_id: u32,
    /// Total real USDC balance owned by this enterprise (in 7-decimal stroops).
    pub cash: i128,
    /// Portion of `cash` currently locked until round settlement (`locked_cash <= cash`).
    /// Unlocked cash (`cash - locked_cash`) can be withdrawn at any time.
    pub locked_cash: i128,
    /// Currently spendable turns.
    pub turns: u32,
    /// Queued bonus turns (+3 per BonusTurns bounty) credited on the next 10-minute cycle.
    pub pending_bonus_turns: u32,
    /// Ledger timestamp of the last credited 10-minute turn boundary.
    pub last_turn_ts: u64,
    /// Ledger timestamp until which this enterprise cannot be attacked (0 if forfeited).
    pub protection_until: u64,
    /// Owned Hitmen count.
    pub hitmen: u32,
    /// Owned Thugs count.
    pub thugs: u32,
    /// Owned Bodyguards count.
    pub bodyguards: u32,
    /// True once final round cash has been settled and transferred back to `owner`.
    pub settled: bool,
    /// Total offensive victories recorded this round.
    pub wins: u32,
    /// Total offensive or defensive losses recorded this round.
    pub losses: u32,
    /// Highest Offense + Defense power rating reached by this enterprise in the current round.
    /// Used for the anti-smurfing rank floor: `effective_power = max(current_power, peak_power / 2)`.
    pub peak_power: u64,
    /// Ledger timestamp of this enterprise's last "daily pick" bounty claim, i.e. `BonusTurns`
    /// or `AttackBoost` (0 if never claimed this round). Enforces their shared 24-hour cooldown.
    pub last_bounty_claim_ts: u64,
    /// Ledger timestamp of this enterprise's last `DefenseBoost` claim (0 if never this round).
    /// `DefenseBoost` has its own separate 24-hour cooldown.
    pub last_defense_claim_ts: u64,
    /// Ledger timestamp until which the +15% attack boost is active (0 if none). Public so the name glow is verifiable.
    pub attack_boost_until: u64,
    /// Ledger timestamp until which the +15% defense boost is active (0 if none). Public so the name glow is verifiable.
    pub defense_boost_until: u64,
}

/// Fog-of-war safe public view of an enterprise shown in listings.
///
/// Intentionally omits `cash`, unit counts, and `defense_power` so other players'
/// defenses and exact USDC balances remain hidden by default, and omits any Bot Thief
/// flag so the Bot Thief blends in as a normal syndicate.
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
    /// Public Syndicate Rank Tier (1..=5) without exposing exact defense power or cash.
    pub rank_tier: u32,
    /// Ledger timestamp until which the +15% attack boost glow is active (0 if none). Intentionally public.
    pub attack_boost_until: u64,
    /// Ledger timestamp until which the +15% defense boost glow is active (0 if none). Intentionally public.
    pub defense_boost_until: u64,
}

impl Enterprise {
    /// Projects this enterprise into its fog-of-war safe public view.
    pub fn to_public(&self) -> Result<PublicEnterprise, crate::errors::Error> {
        let rank_tier = crate::combat::compute_rank_tier(self)?.as_u32();
        Ok(PublicEnterprise {
            owner: self.owner.clone(),
            name: self.name.clone(),
            round_id: self.round_id,
            protection_until: self.protection_until,
            settled: self.settled,
            wins: self.wins,
            losses: self.losses,
            rank_tier,
            attack_boost_until: self.attack_boost_until,
            defense_boost_until: self.defense_boost_until,
        })
    }

    /// Total number of defending units currently held by this enterprise.
    pub fn total_units(&self) -> u64 {
        u64::from(self.hitmen) + u64::from(self.thugs) + u64::from(self.bodyguards)
    }
}

/// Revealed fog-of-war intelligence stored for `(viewer, target)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScoutIntel {
    /// Enterprise the intel describes.
    pub target: Address,
    /// Target's total defense power at the time of reveal.
    pub defense_power: u64,
    /// Target's exact USDC balance (stroops) at the time of reveal.
    pub cash: i128,
    /// Ledger timestamp when this intel snapshot was captured.
    pub revealed_at_ts: u64,
    /// Whether this intel came from a successful scout or a winning attack.
    pub source: IntelSource,
}

/// Result returned from `scout_enterprise`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScoutResult {
    /// True if the scout infiltrated and returned intel; false if caught and killed.
    pub success: bool,
    /// Exact success probability used for this roll in basis points (3500..=8500).
    pub success_chance_bps: u32,
    /// USDC fee paid by the caller (routed to `bounty_pool` on success, or 100% to target on failure).
    pub fee_paid: i128,
    /// Target's total defense power on success; `None` on failure.
    pub revealed_defense_power: Option<u64>,
    /// Target's exact USDC balance (stroops) on success; `None` on failure.
    pub revealed_cash: Option<i128>,
}

/// Global contract configuration and accounting ledger for the active round.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GameConfig {
    /// Admin address permitted to start a new round after all enterprises settle.
    pub admin: Address,
    /// SEP-41 / Soroban Asset Contract address for USDC.
    pub usdc_token: Address,
    /// Address of the disguised Bot Thief enterprise.
    pub bot_thief: Address,
    /// Disguised display name of the Bot Thief enterprise (e.g., "Velvet Syndicate").
    pub bot_thief_name: String,
    /// Monotonically increasing round counter (starts at 1).
    pub round_id: u32,
    /// Ledger timestamp when the current round started.
    pub round_start: u64,
    /// Ledger timestamp when the current round ends (`round_start + 259_200`).
    pub round_end: u64,
    /// Real USDC fee per unit hired (default 0.10 USDC). 3% siphons to Bot Thief, 97% to bounty pool.
    pub hire_usdc_cost: i128,
    /// Real USDC fee per bounty executed (default 0.50 USDC). 3% siphons to Bot Thief, 97% to bounty pool.
    pub bounty_usdc_cost: i128,
    /// Minimum USDC fee to scout another enterprise (default 0.50 USDC).
    pub min_scout_fee: i128,
    /// Running sum of `enterprise.cash` across all unsettled enterprises (including Bot Thief).
    pub total_player_cash: i128,
    /// Dedicated USDC bounty reserve (strictly isolated from player cash). Bounties never pay out of it.
    pub bounty_pool: i128,
    /// Segregated USDC budget sliced from incoming Bot Thief siphons to slowly rebuild defense.
    pub bot_thief_rebuild_budget: i128,
    /// Number of unsettled enterprises currently participating in the active round.
    pub active_enterprises: u32,
    /// Monotonically increasing nonce mixed into scout rolls for replay resistance.
    pub scout_nonce: u64,
}

/// Structured result returned from an `attack` invocation.
///
/// Respects fog-of-war: `revealed_defense_power` and `revealed_defender_cash` are populated
/// ONLY when `attacker_won == true`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AttackOutcome {
    /// True iff `attack_power > defense_power`.
    pub attacker_won: bool,
    /// Deterministic offensive power of the committed force.
    pub attack_power: u64,
    /// Defender's post-combat defense power if attacker won; `None` if attacker lost (fog-of-war).
    pub revealed_defense_power: Option<u64>,
    /// Defender's post-combat exact USDC balance if attacker won; `None` if attacker lost.
    pub revealed_defender_cash: Option<i128>,
    /// Normal percentage USDC stroops transferred from defender to attacker (0 if defender held).
    pub cash_stolen: i128,
    /// Bonus Bot Thief jackpot USDC awarded when reducing Bot Thief defense units to exactly 0.
    pub jackpot_payout: i128,
    /// Exact units lost by the attacker.
    pub attacker_losses: UnitForce,
    /// Exact units lost by the defender.
    pub defender_losses: UnitForce,
    /// True if the attacker broke their own 24-hour protection window by initiating this attack.
    pub protection_forfeited: bool,
}

/// Live on-chain solvency snapshot comparing actual USDC balance vs all contract liabilities.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SolvencyReport {
    /// Actual USDC held by the contract according to `usdc_token.balance(&contract)`.
    pub contract_usdc_balance: i128,
    /// Sum of all unsettled enterprise cash balances (players + Bot Thief).
    pub total_player_cash: i128,
    /// Segregated USDC bounty reserve.
    pub bounty_pool: i128,
    /// Segregated Bot Thief defense-rebuild reserve.
    pub bot_thief_rebuild_budget: i128,
    /// Minimum required USDC balance (`total_player_cash + bounty_pool + bot_thief_rebuild_budget`).
    pub required_balance: i128,
    /// True iff `contract_usdc_balance >= required_balance`.
    pub is_solvent: bool,
}
