use crate::errors::Error;
use crate::types::{
    AttackMethod, AttackOutcome, Enterprise, RankTier, UnitForce, BODYGUARD_ATTACK,
    BODYGUARD_DEFENSE, BOUNTY_BOOST_BPS, BPS_DENOMINATOR, DRIVEBY_ATTACKER_LOSS_PCT,
    DRIVEBY_DEFENDER_LOSS_PCT, DRIVEBY_LOOT_PCT, HACK_ATTACKER_LOSS_PCT, HACK_DEFENDER_LOSS_PCT,
    HACK_LOOT_PCT, HITMAN_ATTACK, HITMAN_DEFENSE, INVADE_ATTACKER_LOSS_PCT,
    INVADE_DEFENDER_LOSS_PCT, INVADE_LOOT_PCT, RANK_TIER_2_MIN_POWER, RANK_TIER_3_MIN_POWER,
    RANK_TIER_4_MIN_POWER, RANK_TIER_5_MIN_POWER, SCORE_MAX_POWER_RATIO_BPS,
    SCORE_WEAK_TARGET_MIN_RATIO_BPS, THUG_ATTACK, THUG_DEFENSE,
};

#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct MethodSpec {
    pub loot_pct: i128,
    pub attacker_loss_pct: u64,
    pub defender_loss_pct: u64,
}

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
        AttackMethod::InvadeHq => {}
    }

    if sent.hitmen > attacker.hitmen
        || sent.thugs > attacker.thugs
        || sent.bodyguards > attacker.bodyguards
    {
        return Err(Error::InsufficientUnits);
    }

    Ok(())
}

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

pub fn apply_boost(power: u64) -> Result<u64, Error> {
    power
        .checked_mul(BOUNTY_BOOST_BPS)
        .map(|v| v / BPS_DENOMINATOR)
        .ok_or(Error::ArithmeticOverflow)
}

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

pub fn effective_defense_power(defender: &Enterprise, now: u64) -> Result<u64, Error> {
    let base = compute_defense_power(defender)?;
    if now < defender.defense_boost_until {
        apply_boost(base)
    } else {
        Ok(base)
    }
}

pub fn compute_effective_power(enterprise: &Enterprise) -> Result<u64, Error> {
    let current = compute_power_rating(enterprise)?;
    let floor = enterprise.peak_power / 2;
    Ok(current.max(floor))
}

pub const fn rank_tier_from_power(power: u64) -> RankTier {
    if power >= RANK_TIER_5_MIN_POWER {
        RankTier::Don
    } else if power >= RANK_TIER_4_MIN_POWER {
        RankTier::Underboss
    } else if power >= RANK_TIER_3_MIN_POWER {
        RankTier::Capo
    } else if power >= RANK_TIER_2_MIN_POWER {
        RankTier::Enforcer
    } else {
        RankTier::StreetRunner
    }
}

pub fn compute_rank_tier(enterprise: &Enterprise) -> Result<RankTier, Error> {
    let effective = compute_effective_power(enterprise)?;
    Ok(rank_tier_from_power(effective))
}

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

/// Computes a player's deterministic Strategy Score for the round:
/// `max(0, (raid_loot_won - raid_loot_lost) + (combat_bonus_won - combat_bonus_lost))`.
///
/// Using a single combined zero-floor keeps every human raid strictly zero-sum before
/// flooring, preventing 2-account and 3+-account rings from creating positive combined
/// scores by trading wins and defenses. Spending never enters this formula (0 points).
pub fn compute_strategy_score(
    raid_loot_won: i128,
    raid_loot_lost: i128,
    combat_bonus_won: i128,
    combat_bonus_lost: i128,
) -> Result<i128, Error> {
    let net_loot = raid_loot_won
        .checked_sub(raid_loot_lost)
        .ok_or(Error::ArithmeticOverflow)?;
    let net_bonus = combat_bonus_won
        .checked_sub(combat_bonus_lost)
        .ok_or(Error::ArithmeticOverflow)?;
    Ok(net_loot
        .checked_add(net_bonus)
        .ok_or(Error::ArithmeticOverflow)?
        .max(0))
}

/// Computes the power-weighted combat bonus (win bonus or defense bonus):
/// - `ratio_bps = opp_power * 10_000 / self_power` (capped at 2.0x = 20,000 bps).
/// - For non-revenge raids, opponents below 50% of `self_power` earn **0** bonus points.
/// - For revenge raids, the weak-target reduction does not apply (minimum 1.0x = 10,000 bps).
pub fn compute_power_weighted_bonus(
    base_points: i128,
    opp_power: u64,
    self_power: u64,
    is_revenge: bool,
) -> Result<i128, Error> {
    if opp_power == 0 {
        return Ok(if is_revenge { base_points } else { 0 });
    }
    let ratio_bps: u128 = if self_power == 0 {
        u128::from(SCORE_MAX_POWER_RATIO_BPS)
    } else {
        u128::from(opp_power)
            .checked_mul(u128::from(BPS_DENOMINATOR))
            .ok_or(Error::ArithmeticOverflow)?
            / u128::from(self_power)
    };

    let effective_bps: u128 = if is_revenge {
        ratio_bps.clamp(
            u128::from(BPS_DENOMINATOR),
            u128::from(SCORE_MAX_POWER_RATIO_BPS),
        )
    } else if ratio_bps < u128::from(SCORE_WEAK_TARGET_MIN_RATIO_BPS) {
        return Ok(0);
    } else {
        ratio_bps.min(u128::from(SCORE_MAX_POWER_RATIO_BPS))
    };

    let eff_i128 = i128::try_from(effective_bps).map_err(|_| Error::ArithmeticOverflow)?;
    base_points
        .checked_mul(eff_i128)
        .ok_or(Error::ArithmeticOverflow)?
        .checked_div(i128::from(BPS_DENOMINATOR))
        .ok_or(Error::ArithmeticOverflow)
}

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

fn calc_force_losses(force: &UnitForce, loss_pct: u64) -> Result<UnitForce, Error> {
    Ok(UnitForce {
        hitmen: calc_unit_loss(force.hitmen, loss_pct)?,
        thugs: calc_unit_loss(force.thugs, loss_pct)?,
        bodyguards: calc_unit_loss(force.bodyguards, loss_pct)?,
    })
}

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
    let attack_power = effective_attack_power(sent, attacker, now)?;
    let defense_power = effective_defense_power(defender, now)?;

    let attacker_won = attack_power > defense_power;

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

    let attacker_losses = calc_force_losses(sent, spec.attacker_loss_pct)?;
    let defender_losses = calc_force_losses(&defending_force, spec.defender_loss_pct)?;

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

    if attacker_won {
        attacker.wins = attacker.wins.saturating_add(1);
        defender.losses = defender.losses.saturating_add(1);
    } else {
        attacker.losses = attacker.losses.saturating_add(1);
        defender.wins = defender.wins.saturating_add(1);
    }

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
        attacker_score_delta: 0,
        defender_score_delta: 0,
        revenge_used: false,
        revenge_granted_until: 0,
    })
}
