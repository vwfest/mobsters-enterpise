use soroban_sdk::contracterror;

/// Explicit, deterministic error codes returned by the `mobsters-enterpise` contract.
///
/// Every failure path uses a typed error variant instead of panicking on user input,
/// making contract behavior predictable for wallets, frontends, and auditors.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// Contract has already been initialized.
    AlreadyInitialized = 1,
    /// Contract has not been initialized yet.
    NotInitialized = 2,
    /// Caller is not authorized for an admin-only operation.
    Unauthorized = 3,
    /// A reentrant external call was detected and rejected.
    Reentrancy = 4,
    /// Supplied numeric amount must be strictly greater than zero.
    InvalidAmount = 5,
    /// Arithmetic overflow or underflow detected by checked math.
    ArithmeticOverflow = 6,
    /// Player already owns an enterprise in the current round.
    EnterpriseAlreadyExists = 7,
    /// Target or caller does not have an enterprise in the current round.
    EnterpriseNotFound = 8,
    /// Player does not have enough turns to perform this action.
    InsufficientTurns = 9,
    /// Requested withdrawal, lock, spend, or scout fee exceeds unlocked USDC balance.
    InsufficientUnlockedCash = 10,
    /// Reserved (formerly: bounty pool could not cover a USDC bounty payout). Kept to preserve error codes.
    InsufficientBountyPool = 11,
    /// Player attempted to attack their own enterprise.
    SelfAttackNotAllowed = 12,
    /// Defender is still within their 12-hour new-enterprise protection window.
    TargetProtected = 13,
    /// Attack force is empty (zero units sent).
    NoUnitsSent = 14,
    /// Attack force violates the allowed unit types for the chosen attack method
    /// (e.g., Hack requires Bodyguards only; Drive-by requires Thugs only).
    InvalidUnitMix = 15,
    /// Attacker attempted to commit more units than they currently own.
    InsufficientUnits = 16,
    /// Current round has already ended; gameplay actions are closed.
    RoundEnded = 17,
    /// Round has not ended yet; settlement or starting a new round is premature.
    RoundStillActive = 18,
    /// Enterprise has already been settled for this round.
    AlreadySettled = 19,
    /// Cannot start a new round while enterprises from the previous round remain unsettled.
    UnsettledEnterprisesRemain = 20,
    /// Queuing additional bonus turns would exceed the safety cap.
    BonusTurnCapExceeded = 21,
    /// Enterprise name is empty or exceeds the 32-byte limit.
    InvalidName = 22,
    /// The Bot Thief enterprise never initiates attacks.
    BotThiefCannotAttack = 23,
    /// Player attempted to scout their own enterprise.
    SelfScoutNotAllowed = 24,
    /// Supplied scout fee is below the configured minimum scout fee.
    ScoutFeeTooLow = 25,
    /// Bot Thief address cannot equal the admin or USDC token address.
    InvalidBotThiefAddress = 26,
    /// Attacker's Syndicate Rank Tier is more than 1 tier above defender's tier (downward protection).
    RankGapTooLarge = 27,
    /// Enterprise already claimed a bounty within the last 24 hours (shared across reward types).
    BountyCooldownActive = 28,
    /// Attacker already raided this target within the 1-hour per-target cooldown window.
    AttackCooldownActive = 29,
    /// Initial enterprise deposit is below the anti-Sybil minimum deposit.
    DepositBelowMinimum = 30,
    /// Round jackpot has not been finalized yet.
    JackpotNotFinalized = 31,
    /// Caller is not a winning player for the requested round's jackpot.
    NotJackpotWinner = 32,
    /// Winner has already claimed their jackpot share for this round.
    JackpotAlreadyClaimed = 33,
    /// Developer fee for this round has already been claimed.
    DevFeeAlreadyClaimed = 34,
    /// Configured round duration is below the minimum allowed duration.
    InvalidRoundDuration = 35,
}
