use soroban_sdk::{contractevent, Address, String};

use crate::types::{AttackMethod, BountyReward, UnitForce, UnitType};

/// Emitted when the contract is initialized and Round 1 begins.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InitializedEvent {
    #[topic]
    pub admin: Address,
    pub usdc_token: Address,
    pub round_id: u32,
    pub round_start: u64,
    pub round_end: u64,
}

/// Emitted when a player creates a new enterprise with an initial USDC deposit.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EnterpriseCreatedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub name: String,
    pub protection_until: u64,
}

/// Emitted when a player deposits additional real USDC into their enterprise.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CashDepositedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

/// Emitted when a player locks a portion of their cash until round settlement.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CashLockedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

/// Emitted when a player withdraws unlocked real USDC to their wallet.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CashWithdrawnEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub amount: i128,
}

/// Emitted when someone funds the segregated USDC bounty pool.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyPoolFundedEvent {
    #[topic]
    pub funder: Address,
    pub amount: i128,
    pub new_bounty_pool: i128,
}

/// Emitted when a player hires units by spending turns and USDC.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UnitsHiredEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub unit_type: UnitType,
    pub amount: u32,
    pub turns_spent: u32,
    pub usdc_spent: i128,
}

/// Emitted when a player completes a 2-turn bounty mission.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyClaimedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub reward: BountyReward,
    pub usdc_spent: i128,
}

/// Emitted when an enterprise forfeits its 24-hour protection early by attacking another player.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectionForfeitedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub forfeited_at: u64,
}

/// Emitted after every combat engagement (fog-of-war safe: never leaks hidden defender cash/defense).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AttackResolvedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub attacker: Address,
    #[topic]
    pub defender: Address,
    pub method: AttackMethod,
    pub attacker_won: bool,
    pub attack_power: u64,
    pub cash_stolen: i128,
    pub jackpot_payout: i128,
    pub attacker_losses: UnitForce,
    pub defender_losses: UnitForce,
}

/// Emitted when a player wipes out the Bot Thief's defending units to 0 and claims the jackpot.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BotThiefJackpotEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub winner: Address,
    pub normal_loot_usdc: i128,
    pub jackpot_usdc: i128,
}

/// Emitted after every scout attempt (fog-of-war safe: never exposes hidden cash or defense power).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ScoutAttemptedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub caller: Address,
    #[topic]
    pub target: Address,
    pub fee_usdc: i128,
    pub success: bool,
    pub success_chance_bps: u32,
}

/// Emitted when a player's final cash is settled and paid out after a 72-hour round ends.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundSettledEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub payout_usdc: i128,
}

/// Emitted when a new 72-hour round starts.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NewRoundStartedEvent {
    #[topic]
    pub round_id: u32,
    pub round_start: u64,
    pub round_end: u64,
}
