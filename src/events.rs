use soroban_sdk::{contractevent, Address, String};

use crate::types::{AttackMethod, BountyReward, UnitForce, UnitType};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InitializedEvent {
    #[topic]
    pub admin: Address,
    pub usdc_token: Address,
    pub dev_fee_address: Address,
    pub round_id: u32,
    pub round_start: u64,
    pub round_end: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DevFeeAddressUpdatedEvent {
    #[topic]
    pub admin: Address,
    pub old_address: Address,
    pub new_address: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EnterpriseCreatedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub name: String,
    pub initial_deposit: i128,
    pub protection_until: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CashDepositedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub new_cash: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CashWithdrawnEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub remaining_cash: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CashLockedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub total_locked: i128,
}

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

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyClaimedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub reward: BountyReward,
    pub usdc_spent: i128,
    pub usdc_payout: i128,
    pub bonus_turns_queued: u32,
    pub boost_until: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyPoolFundedEvent {
    #[topic]
    pub funder: Address,
    pub amount: i128,
    pub new_pool: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectionForfeitedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub forfeited_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RevengeGrantedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub victim: Address,
    pub attacker: Address,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RevengeUsedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub revenger: Address,
    pub target: Address,
    pub used_at: u64,
}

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
    pub attacker_score_delta: i128,
    pub defender_score_delta: i128,
    pub revenge_used: bool,
    pub revenge_granted_until: u64,
}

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
    pub intel_expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundSettledEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub owner: Address,
    pub payout_usdc: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundJackpotFinalizedEvent {
    #[topic]
    pub round_id: u32,
    pub total_pool_usdc: i128,
    pub dev_fee_usdc: i128,
    pub player_pool_usdc: i128,
    pub rollover_usdc: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JackpotClaimedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub winner: Address,
    pub tier: u32,
    pub amount_usdc: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DevFeeClaimedEvent {
    #[topic]
    pub round_id: u32,
    #[topic]
    pub dev_fee_address: Address,
    pub amount_usdc: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NewRoundStartedEvent {
    #[topic]
    pub round_id: u32,
    pub round_start: u64,
    pub round_end: u64,
}
