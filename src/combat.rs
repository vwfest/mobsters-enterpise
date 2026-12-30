use crate::errors::Error;
use crate::types::{
    BOUNTY_BOOST_BPS, BPS_DENOMINATOR,
    AttackMethod, AttackOutcome, Enterprise, RankTier, UnitForce, BODYGUARD_ATTACK,
    BODYGUARD_DEFENSE, DRIVEBY_ATTACKER_LOSS_PCT, DRIVEBY_DEFENDER_LOSS_PCT, DRIVEBY_LOOT_PCT,
    HACK_ATTACKER_LOSS_PCT, HACK_DEFENDER_LOSS_PCT, HACK_LOOT_PCT, HITMAN_ATTACK, HITMAN_DEFENSE,
    INVADE_ATTACKER_LOSS_PCT, INVADE_DEFENDER_LOSS_PCT, INVADE_LOOT_PCT, RANK_TIER_2_MIN_POWER,
    RANK_TIER_3_MIN_POWER, RANK_TIER_4_MIN_POWER, RANK_TIER_5_MIN_POWER, THUG_ATTACK, THUG_DEFENSE,
};

/// Parameters defining a single attack method's risk/reward profile.
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct MethodSpec {
    pub loot_pct: i128,
    pub attacker_loss_pct: u64,
    pub defender_loss_pct: u64,
}

/// Returns the exact loot and casualty percentages for each attack method.
pub const fn method_spec(method: AttackMethod) -> MethodSpec {
    match method {
        AttackMethod::Hack => MethodSpec {
            loot_pct: HACK_LOOT_PCT,
            attacker_loss_pct: HACK_ATTACKER_LOSS_PCT,
            defender_loss_pct: HACK_DEFENDER_LOSS_PCT,
        },
        AttackMethod::InvadeHq => MethodSpec {
            loot_pct: INVADE_LOOT_PCT,
            attacker_loss_pct: INVADE_ATTACKER_LOSS_PCT,
            defender_loss_pct: INVADE_DEFENDER_LOSS_PCT,
        },
        AttackMethod::DriveBy => MethodSpec {
            loot_pct: DRIVEBY_LOOT_PCT,
            attacker_loss_pct: DRIVEBY_ATTACKER_LOSS_PCT,
            defender_loss_pct: DRIVEBY_DEFENDER_LOSS_PCT,
        },
    }
}

/// Validates that the committed `sent` force is non-empty, obeys the method's unit restriction,
/// and does not exceed the attacker's owned units.
pub fn validate_attack_force(
    method: AttackMethod,
    sent: &UnitForce,
    attacker: &Enterprise,
) -> Result<(), Error> {
    let total_sent = u64::from(sent.hitmen)
        .checked_add(u64::from(sent.thugs))
        .and_then(|v| v.checked_add(u64::from(sent.bodyguards)))
        .ok_or(Error::ArithmeticOverflow)?;

    if total_sent == 0 {
        return Err(Error::NoUnitsSent);
    }

    // Enforce method-specific unit restrictions.
    match method {
        AttackMethod::Hack => {
            if sent.hitmen > 0 || sent.thugs > 0 || sent.bodyguards == 0 {
                return Err(Error::InvalidUnitMix);
            }
        }
        AttackMethod::DriveBy => {
            if sent.hitmen > 0 || sent.bodyguards > 0 || sent.thugs == 0 {
                return Err(Error::InvalidUnitMix);
            }
        }
        AttackMethod::InvadeHq => {
            // Any non-empty mix of units is allowed.
        }
    }

    if sent.hitmen > attacker.hitmen
        || sent.thugs > attacker.thugs
        || sent.bodyguards > attacker.bodyguards
    {
        return Err(Error::InsufficientUnits);
    }

    Ok(())
}

/// Computes deterministic offensive power: `hitmen * 10 + thugs * 5 + bodyguards * 2`.
pub fn compute_attack_power(force: &UnitForce) -> Result<u64, Error> {
    let h = u64::from(force.hitmen)
        .checked_mul(HITMAN_ATTACK)
        .ok_or(Error::ArithmeticOverflow)?;
    let t = u64::from(force.thugs)
        .checked_mul(THUG_ATTACK)
        .ok_or(Error::ArithmeticOverflow)?;
    let b = u64::from(force.bodyguards)
        .checked_mul(BODYGUARD_ATTACK)
        .ok_or(Error::ArithmeticOverflow)?;

    h.checked_add(t)
        .and_then(|v| v.checked_add(b))
        .ok_or(Error::ArithmeticOverflow)
}

/// Computes deterministic defensive power: `hitmen * 2 + thugs * 5 + bodyguards * 10`.
pub fn compute_defense_power(defender: &Enterprise) -> Result<u64, Error> {
    let h = u64::from(defender.hitmen)
        .checked_mul(HITMAN_DEFENSE)
        .ok_or(Error::ArithmeticOverflow)?;
    let t = u64::from(defender.thugs)
        .checked_mul(THUG_DEFENSE)
        .ok_or(Error::ArithmeticOverflow)?;
    let b = u64::from(defender.bodyguards)
        .checked_mul(BODYGUARD_DEFENSE)
        .ok_or(Error::ArithmeticOverflow)?;

    h.checked_add(t)
        .and_then(|v| v.checked_add(b))
        .ok_or(Error::ArithmeticOverflow)
}

/// Computes total Offense + Defense power rating for an enterprise using checked `u64` math:
/// - Hitman: `10 + 2 = 12`
/// - Thug: `5 + 5 = 10`
/// - Bodyguard: `2 + 10 = 12`
pub fn compute_power_rating(enterprise: &Enterprise) -> Result<u64, Error> {
    let full_force = UnitForce {
        hitmen: enterprise.hitmen,
        thugs: enterprise.thugs,
        bodyguards: enterprise.bodyguards,
    };
    let attack = compute_attack_power(&full_force)?;
    let defense = compute_defense_power(enterprise)?;
    attack.checked_add(defense).ok_or(Error::ArithmeticOverflow)
}

/// Applies the +15% bounty boost multiplier (11,500 / 10,000) with checked math, rounding DOWN.
/// The multiplier is fixed, so a boost can never stack above +15%.
pub fn apply_boost(power: u64) -> Result<u64, Error> {
    power
        .checked_mul(BOUNTY_BOOST_BPS)
        .map(|v| v / BPS_DENOMINATOR)
        .ok_or(Error::ArithmeticOverflow)
}

/// Attack power of the sent force including the attacker's bounty attack boost while
/// now < attack_boost_until. Used only for combat resolution, never for Syndicate Rank.
pub fn effective_attack_power(
    sent: &UnitForce,
    attacker: &Enterprise,
    now: u64,
) -> Result<u64, Error> {
    let base = compute_attack_power(sent)?;
    if now < attacker.attack_boost_until {
        apply_boost(base)
    } else {
        Ok(base)
    }
}

/// Defense power including the defender's bounty defense boost while now < defense_boost_until.
/// Used for combat resolution and for defense power revealed by scouting or a winning attack.
/// Syndicate Rank always uses the unboosted compute_defense_power.
pub fn effective_defense_power(defender: &Enterprise, now: u64) -> Result<u64, Error> {
    let base = compute_defense_power(defender)?;
    if now < defender.defense_boost_until {
        apply_boost(base)
    } else {
        Ok(base)
    }
}

/// Computes anti-smurfing effective power: `max(current_power, peak_power / 2)`.
pub fn compute_effective_power(enterprise: &Enterprise) -> Result<u64, Error> {
    let current = compute_power_rating(enterprise)?;
    let floor = enterprise.peak_power / 2;
    Ok(current.max(floor))
}

/// Maps an effective power rating to one of the 5 public Syndicate Rank Tiers.
pub const fn rank_tier_from_power(effective_power: u64) -> RankTier {
    if effective_power >= RANK_TIER_5_MIN_POWER {
        RankTier::Don
    } else if effective_power >= RANK_TIER_4_MIN_POWER {
        RankTier::Underboss
    } else if effective_power >= RANK_TIER_3_MIN_POWER {
        RankTier::Capo
    } else if effective_power >= RANK_TIER_2_MIN_POWER {
        RankTier::Enforcer
    } else {
        RankTier::StreetRunner
    }
}

/// Computes an enterprise's public Syndicate Rank Tier (1..=5).
pub fn compute_rank_tier(enterprise: &Enterprise) -> Result<RankTier, Error> {
    let effective = compute_effective_power(enterprise)?;
    Ok(rank_tier_from_power(effective))
}

/// Checks whether `attacker` is permitted to raid `defender` under Syndicate Rank fair-play rules:
/// - Downward protection: attacker cannot raid a player more than 1 Rank Tier below them
///   (`attacker_tier <= defender_tier + 1`).
/// - Punching UP is always allowed (`attacker_tier < defender_tier`).
/// - The disguised Bot Thief is exempt so every active tier can compete for the jackpot.
pub fn can_attack_by_rank(
    attacker: &Enterprise,
    defender: &Enterprise,
    defender_is_bot_thief: bool,
) -> Result<bool, Error> {
    if defender_is_bot_thief {
        return Ok(true);
    }
    let attacker_tier = compute_rank_tier(attacker)?.as_u32();
    let defender_tier = compute_rank_tier(defender)?.as_u32();
    Ok(attacker_tier <= defender_tier.saturating_add(1))
}

/// Computes exact integer casualty count for a single unit stack using ceiling division:
/// `ceil(count * loss_pct / 100)`, clamped to `count`.
///
/// Exact multiples yield exact percentages (e.g., 25% of 20 = 5; 10% of 10 = 1), while
/// small remaining stacks (1..3 units) still take at least 1 casualty so garrisons—including
/// the Bot Thief—can genuinely be reduced to 0 units in combat.
fn calc_unit_loss(count: u32, loss_pct: u64) -> Result<u32, Error> {
    if count == 0 || loss_pct == 0 {
        return Ok(0);
    }
    let numerator = u64::from(count)
        .checked_mul(loss_pct)
        .and_then(|v| v.checked_add(99))
        .ok_or(Error::ArithmeticOverflow)?;
    let lost = (numerator / 100).min(u64::from(count));
    u32::try_from(lost).map_err(|_| Error::ArithmeticOverflow)
}

/// Computes casualties across all three unit types for a given force and loss percentage.
fn calc_force_losses(force: &UnitForce, loss_pct: u64) -> Result<UnitForce, Error> {
    Ok(UnitForce {
        hitmen: calc_unit_loss(force.hitmen, loss_pct)?,
        thugs: calc_unit_loss(force.thugs, loss_pct)?,
        bodyguards: calc_unit_loss(force.bodyguards, loss_pct)?,
    })
}

/// Resolves combat deterministically and mutates `attacker` and `defender` in memory.
///
/// If `defender_is_bot_thief` is true and defender's remaining units reach **exactly 0**
/// after combat, the entire remaining Bot Thief USDC balance is paid out as a bonus jackpot
/// on top of the normal attack loot, resetting Bot Thief's cash balance to 0.
///
/// Invariants preserved:
/// - `attacker.cash + defender.cash` is strictly conserved (zero dust created or lost).
/// - `defender.locked_cash <= defender.cash` is maintained even after loot/jackpot deduction.
/// - Unit counts never underflow.
/// - Fog-of-war: `revealed_defense_power` and `revealed_defender_cash` are populated ONLY
///   when `attacker_won == true`.
pub fn resolve_combat(
    method: AttackMethod,
    sent: &UnitForce,
    attacker: &mut Enterprise,
    defender: &mut Enterprise,
    defender_is_bot_thief: bool,
    protection_forfeited: bool,
    now: u64,
) -> Result<AttackOutcome, Error> {
    let spec = method_spec(method);
    // Bounty perks: +15% attack / defense while active (rounded down, never stacked).
    let attack_power = effective_attack_power(sent, attacker, now)?;
    let defense_power = effective_defense_power(defender, now)?;

    // Attacker wins strictly when attack_power > defense_power; ties hold for the defender.
    let attacker_won = attack_power > defense_power;

    // Normal percentage loot of defender's current USDC balance (floor division prevents dust).
    let cash_stolen = if attacker_won && defender.cash > 0 {
        defender
            .cash
            .checked_mul(spec.loot_pct)
            .ok_or(Error::ArithmeticOverflow)?
            / 100
    } else {
        0
    };

    let defending_force = UnitForce {
        hitmen: defender.hitmen,
        thugs: defender.thugs,
        bodyguards: defender.bodyguards,
    };

    // Casualties apply to both sides regardless of battle winner so attacking is always risky.
    let attacker_losses = calc_force_losses(sent, spec.attacker_loss_pct)?;
    let defender_losses = calc_force_losses(&defending_force, spec.defender_loss_pct)?;

    // Apply normal cash transfer atomically (strict conservation).
    if cash_stolen > 0 {
        defender.cash = defender
            .cash
            .checked_sub(cash_stolen)
            .ok_or(Error::ArithmeticOverflow)?;
        if defender.locked_cash > defender.cash {
            defender.locked_cash = defender.cash;
        }
        attacker.cash = attacker
            .cash
            .checked_add(cash_stolen)
            .ok_or(Error::ArithmeticOverflow)?;
    }

    // Apply unit casualties.
    attacker.hitmen = attacker
        .hitmen
        .checked_sub(attacker_losses.hitmen)
        .ok_or(Error::ArithmeticOverflow)?;
    attacker.thugs = attacker
        .thugs
        .checked_sub(attacker_losses.thugs)
        .ok_or(Error::ArithmeticOverflow)?;
    attacker.bodyguards = attacker
        .bodyguards
        .checked_sub(attacker_losses.bodyguards)
        .ok_or(Error::ArithmeticOverflow)?;

    defender.hitmen = defender
        .hitmen
        .checked_sub(defender_losses.hitmen)
        .ok_or(Error::ArithmeticOverflow)?;
    defender.thugs = defender
        .thugs
        .checked_sub(defender_losses.thugs)
        .ok_or(Error::ArithmeticOverflow)?;
    defender.bodyguards = defender
        .bodyguards
        .checked_sub(defender_losses.bodyguards)
        .ok_or(Error::ArithmeticOverflow)?;

    // Bot Thief wipeout jackpot: if defender is Bot Thief and defending units reach exactly 0,
    // award the ENTIRE remaining Bot Thief USDC balance as a bonus payout and reset cash to 0.
    let mut jackpot_payout: i128 = 0;
    if defender_is_bot_thief && defender.total_units() == 0 && defender.cash > 0 {
        jackpot_payout = defender.cash;
        defender.cash = 0;
        defender.locked_cash = 0;
        attacker.cash = attacker
            .cash
            .checked_add(jackpot_payout)
            .ok_or(Error::ArithmeticOverflow)?;
    }

    // Record battle stats.
    if attacker_won {
        attacker.wins = attacker.wins.saturating_add(1);
        defender.losses = defender.losses.saturating_add(1);
    } else {
        attacker.losses = attacker.losses.saturating_add(1);
        defender.wins = defender.wins.saturating_add(1);
    }

    // Fog-of-war: only reveal post-combat defender defense power & exact USDC if attacker won.
    let (revealed_defense_power, revealed_defender_cash) = if attacker_won {
        (Some(effective_defense_power(defender, now)?), Some(defender.cash))
    } else {
        (None, None)
    };

    Ok(AttackOutcome {
        attacker_won,
        attack_power,
        revealed_defense_power,
        revealed_defender_cash,
        cash_stolen,
        jackpot_payout,
        attacker_losses,
        defender_losses,
        protection_forfeited,
    })
}
