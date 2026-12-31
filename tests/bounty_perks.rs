mod common;

use common::Harness;
use mobsters_enterpise::combat::{apply_boost, compute_rank_tier};
use mobsters_enterpise::errors::Error;
use mobsters_enterpise::types::{
    AttackMethod, BountyReward, UnitForce, UnitType, BOUNTY_BOOST_DURATION_SECS, BOUNTY_COOLDOWN_SECS, DEFAULT_BOUNTY_USDC_COST, MAX_TURNS, TURN_CYCLE_SECS,
    MAX_PENDING_BONUS_TURNS, ONE_USDC, PROTECTION_DURATION_SECS, ROUND_DURATION_SECS,
};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::Address;

const ALL: [BountyReward; 3] = [
    BountyReward::BonusTurns,
    BountyReward::AttackBoost,
    BountyReward::DefenseBoost,
];

fn err_of<T: core::fmt::Debug>(
    r: Result<T, Result<Error, soroban_sdk::InvokeError>>,
) -> Error {
    r.unwrap_err().unwrap()
}

fn pool_inflow() -> i128 {
    DEFAULT_BOUNTY_USDC_COST - DEFAULT_BOUNTY_USDC_COST * 3 / 100
}

fn drive_by(thugs: u32) -> UnitForce {
    UnitForce { hitmen: 0, thugs, bodyguards: 0 }
}

/// Exploit regression: the old drain loop (claim USDC bounty repeatedly with saved turns)
/// now fails on the 2nd claim inside 24h, for every reward type and every ordering.
#[test]
fn exploit_regression_second_claim_within_24h_rejected_for_all_reward_pairs() {
    for first in ALL {
        for second in ALL {
            let shared = (first == BountyReward::DefenseBoost) == (second == BountyReward::DefenseBoost);
            let h = Harness::new();
            let alice = h.create_player("Drainer", 1_000 * ONE_USDC);
            h.bounty(&alice, first);
            let before = h.client.get_my_enterprise(&alice);
            let pool_before = h.client.get_bounty_pool();

            if !shared {
                // DefenseBoost has its own cooldown: claimable the same day.
                h.bounty(&alice, second);
                h.assert_strict_solvency();
                continue;
            }
            // Immediate repeat
            assert_eq!(err_of(h.client.try_claim_bounty(&alice, &second)), Error::BountyCooldownActive);
            // Just under 24h later (boundary 86,399)
            h.advance_secs(BOUNTY_COOLDOWN_SECS - 1);
            assert_eq!(err_of(h.client.try_claim_bounty(&alice, &second)), Error::BountyCooldownActive);

            let after = h.client.get_my_enterprise(&alice);
            assert_eq!(after.cash, before.cash, "rejected claim must not charge the fee");
            assert_eq!(after.last_bounty_claim_ts, before.last_bounty_claim_ts);
            assert_eq!(h.client.get_bounty_pool(), pool_before);
            h.assert_strict_solvency();

            // Exactly +86,400 from the first claim succeeds.
            h.advance_secs(1);
            h.bounty(&alice, second);
            h.assert_strict_solvency();
        }
    }
}

/// Repeated drain attempts over a day can never pull USDC out of the pool.
#[test]
fn exploit_regression_drain_loop_cannot_reduce_pool() {
    let h = Harness::new();
    h.fund_bounty(50 * ONE_USDC);
    let alice = h.create_player("Loop", 1_000 * ONE_USDC);
    let pool_start = h.client.get_bounty_pool();
    let cash_start = h.client.get_my_enterprise(&alice).cash;
    let mut ok = 0;
    for i in 0..144u64 {
        for reward in ALL {
            if h.client.try_claim_bounty(&alice, &reward).is_ok() {
                ok += 1;
            }
        }
        assert!(h.client.get_bounty_pool() >= pool_start);
        h.advance_secs(600);
        let _ = i;
    }
    assert_eq!(ok, 2, "one daily pick plus one defense claim per 24h window");
    assert_eq!(h.client.get_bounty_pool(), pool_start + 2 * pool_inflow());
    assert_eq!(h.client.get_my_enterprise(&alice).cash, cash_start - 2 * DEFAULT_BOUNTY_USDC_COST);
    h.assert_strict_solvency();
}

#[test]
fn fee_is_half_usdc_and_claim_never_pays_usdc() {
    assert_eq!(DEFAULT_BOUNTY_USDC_COST, 5_000_000);
    let h = Harness::new();
    let alice = h.create_player("Fees", 10 * ONE_USDC);
    for reward in ALL {
        let cash = h.client.get_my_enterprise(&alice).cash;
        let pool = h.client.get_bounty_pool();
        let ent = h.bounty(&alice, reward);
        assert_eq!(ent.cash, cash - 5_000_000);
        assert_eq!(h.client.get_bounty_pool(), pool + pool_inflow());
        h.assert_strict_solvency();
        h.advance_secs(BOUNTY_COOLDOWN_SECS);
    }
}

#[test]
fn empty_pool_claim_succeeds_without_touching_player_deposits() {
    let h = Harness::new();
    let alice = h.create_player("Safe", 1_000 * ONE_USDC);
    assert_eq!(h.client.get_bounty_pool(), 0);
    h.bounty(&alice, BountyReward::DefenseBoost);
    assert_eq!(h.client.get_bounty_pool(), pool_inflow());
    h.assert_strict_solvency();
}

#[test]
fn bot_thief_cannot_claim_and_round_end_and_settled_rejected() {
    let h = Harness::new();
    let alice = h.create_player("Late", 100 * ONE_USDC);
    assert_eq!(
        err_of(h.client.try_claim_bounty(&h.bot_thief, &BountyReward::AttackBoost)),
        Error::Unauthorized
    );
    let stranger = Address::generate(&h.env);
    assert_eq!(
        err_of(h.client.try_claim_bounty(&stranger, &BountyReward::BonusTurns)),
        Error::EnterpriseNotFound
    );

    h.advance_secs(ROUND_DURATION_SECS);
    assert_eq!(
        err_of(h.client.try_claim_bounty(&alice, &BountyReward::BonusTurns)),
        Error::RoundEnded
    );
    h.client.settle_player(&alice);
    assert_eq!(
        err_of(h.client.try_claim_bounty(&alice, &BountyReward::DefenseBoost)),
        Error::RoundEnded
    );
}

#[test]
fn cooldown_is_per_enterprise_and_resets_in_a_new_round() {
    let h = Harness::new();
    let alice = h.create_player("A", 100 * ONE_USDC);
    let bob = h.create_player("B", 100 * ONE_USDC);
    h.bounty(&alice, BountyReward::BonusTurns);
    // Bob is independent.
    h.bounty(&bob, BountyReward::BonusTurns);
    assert_eq!(err_of(h.client.try_claim_bounty(&alice, &BountyReward::BonusTurns)), Error::BountyCooldownActive);

    h.advance_secs(ROUND_DURATION_SECS);
    h.client.settle_player(&alice);
    h.client.settle_player(&bob);
    h.client.settle_player(&h.bot_thief);
    h.client.start_new_round();
    h.mint_usdc(&alice, 100 * ONE_USDC);
    h.client.create_enterprise(&alice, &soroban_sdk::String::from_str(&h.env, "A2"), &(100 * ONE_USDC));
    let ent = h.client.get_my_enterprise(&alice);
    assert_eq!(ent.last_bounty_claim_ts, 0);
    assert_eq!(ent.attack_boost_until, 0);
    h.bounty(&alice, BountyReward::AttackBoost);
}

#[test]
fn insufficient_turns_or_cash_does_not_start_cooldown() {
    let h = Harness::new();
    let poor = h.create_player("Poor", ONE_USDC);
    h.client.withdraw_cash(&poor, &(ONE_USDC - 100_000)); // 0.01 USDC < 0.50 fee
    assert_eq!(
        err_of(h.client.try_claim_bounty(&poor, &BountyReward::BonusTurns)),
        Error::InsufficientUnlockedCash
    );
    assert_eq!(h.client.get_my_enterprise(&poor).last_bounty_claim_ts, 0);
}

#[test]
fn bonus_turn_cap_still_enforced() {
    // With a 24h cooldown a 72h round allows at most 3 bonus claims (+9), far below the cap,
    // but the guard must remain in place.
    let h = Harness::new();
    let alice = h.create_player("Cap", 100 * ONE_USDC);
    for _ in 0..3 {
        let _ = h.client.try_claim_bounty(&alice, &BountyReward::BonusTurns);
        h.advance_secs(BOUNTY_COOLDOWN_SECS);
    }
    assert!(h.client.get_my_enterprise(&alice).pending_bonus_turns <= MAX_PENDING_BONUS_TURNS);
    h.assert_strict_solvency();
}

#[test]
fn attack_boost_applies_only_inside_window_with_floor_rounding() {
    let h = Harness::new();
    let alice = h.create_player("Atk", 500 * ONE_USDC);
    let bob = h.create_player("Def", 500 * ONE_USDC);
    let bob2 = h.create_player("Def2", 500 * ONE_USDC);
    let bob3 = h.create_player("Def3", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&alice, UnitType::Thug, 10); // 50 ATK
    h.hire(&bob, UnitType::Thug, 11); // 55 DEF
    h.hire(&bob2, UnitType::Thug, 11);
    h.hire(&bob3, UnitType::Thug, 11);

    h.bounty(&alice, BountyReward::AttackBoost);
    let claimed = h.client.get_my_enterprise(&alice).last_bounty_claim_ts;

    // 50 * 1.15 = 57.5 -> 57 (rounded down) > 55: attacker wins while boosted.
    let out = h.client.attack(&alice, &bob, &AttackMethod::DriveBy, &drive_by(10));
    assert_eq!(out.attack_power, 57);
    assert!(out.attacker_won);

    // Boundary: one second before expiry still boosted (hit bob2 so 1h pair cooldown doesn't collide).
    let now = h.env.ledger().timestamp();
    h.advance_secs(claimed + BOUNTY_BOOST_DURATION_SECS - 1 - now);
    let out = h.client.attack(&alice, &bob2, &AttackMethod::DriveBy, &drive_by(8));
    assert_eq!(out.attack_power, 46); // floor(40 * 1.15)

    // Exactly at expiry (+300s): boost is gone (hit bob3).
    h.advance_secs(1);
    let out = h.client.attack(&alice, &bob3, &AttackMethod::DriveBy, &drive_by(8));
    assert_eq!(out.attack_power, 40);
    assert!(!out.attacker_won);
    h.assert_strict_solvency();
}

#[test]
fn defense_boost_applies_only_inside_window_and_scout_sees_effective_defense() {
    let h = Harness::new();
    let alice = h.create_player("Atk", 500 * ONE_USDC);
    let bob = h.create_player("Def", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&alice, UnitType::Thug, 11); // 55 ATK
    h.hire(&bob, UnitType::Thug, 10); // 50 DEF -> boosted 57

    h.bounty(&bob, BountyReward::DefenseBoost);
    let claimed = h.client.get_my_enterprise(&bob).last_defense_claim_ts;

    let scout = h.client.scout_enterprise(&alice, &bob, &(5 * ONE_USDC));
    if scout.success {
        assert_eq!(scout.revealed_defense_power, Some(57));
    }

    let out = h.client.attack(&alice, &bob, &AttackMethod::DriveBy, &drive_by(11));
    assert!(!out.attacker_won, "55 ATK cannot beat boosted 57 DEF");

    let now = h.env.ledger().timestamp();
    h.advance_secs(claimed + BOUNTY_BOOST_DURATION_SECS - now + mobsters_enterpise::types::ATTACK_PAIR_COOLDOWN_SECS);
    let bob_def = h.client.get_my_enterprise(&bob);
    assert!(h.env.ledger().timestamp() >= bob_def.defense_boost_until);
    let out = h.client.attack(&alice, &bob, &AttackMethod::DriveBy, &drive_by(7));
    assert_eq!(out.attack_power, 35);
    h.assert_strict_solvency();
}

#[test]
fn boost_multiplier_rounds_down_and_never_stacks() {
    assert_eq!(apply_boost(0).unwrap(), 0);
    assert_eq!(apply_boost(1).unwrap(), 1); // 1.15 -> 1
    assert_eq!(apply_boost(6).unwrap(), 6); // 6.9 -> 6
    assert_eq!(apply_boost(7).unwrap(), 8); // 8.05 -> 8
    assert_eq!(apply_boost(20).unwrap(), 23);
    assert_eq!(apply_boost(50).unwrap(), 57); // 57.5 -> 57
    assert!(apply_boost(u64::MAX).is_err());

    // Claiming a different perk later cannot raise an existing boost above +15%.
    let h = Harness::new();
    let alice = h.create_player("Stack", 500 * ONE_USDC);
    let bob = h.create_player("Wall", 500 * ONE_USDC);
    let bob2 = h.create_player("Wall2", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&alice, UnitType::Thug, 10);
    h.hire(&bob, UnitType::Thug, 11);
    h.hire(&bob2, UnitType::Thug, 11);
    h.bounty(&alice, BountyReward::AttackBoost);
    h.advance_secs(BOUNTY_COOLDOWN_SECS);
    h.bounty(&alice, BountyReward::DefenseBoost);
    let out = h.client.attack(&alice, &bob, &AttackMethod::DriveBy, &drive_by(10));
    assert_eq!(out.attack_power, 50, "attack boost expired; defense boost must not boost attacks");
}

#[test]
fn boosts_do_not_change_syndicate_rank() {
    let h = Harness::new();
    let alice = h.create_player("Rank", 500 * ONE_USDC);
    h.hire(&alice, UnitType::Hitman, 8);
    let before = h.client.get_my_enterprise(&alice);
    let tier_before = compute_rank_tier(&before).unwrap();
    let pub_before = h.client.get_public_enterprise(&alice).rank_tier;
    h.bounty(&alice, BountyReward::AttackBoost);
    h.advance_secs(BOUNTY_COOLDOWN_SECS);
    h.bounty(&alice, BountyReward::DefenseBoost);
    let after = h.client.get_my_enterprise(&alice);
    assert_eq!(after.peak_power, before.peak_power);
    assert_eq!(compute_rank_tier(&after).unwrap(), tier_before);
    assert_eq!(h.client.get_public_enterprise(&alice).rank_tier, pub_before);
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn range(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

/// Fuzz-style: 12 players, 6 simulated days of random claims, hires and attacks.
/// Invariants: solvency exact, bounty_pool never decreases from a successful claim,
/// each player claims at most once per 86,400s, boosts never exceed +15%.
#[test]
fn fuzz_multi_player_multi_day_bounty_invariants() {
    for seed in 1..=40u64 {
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let h = Harness::new();
        h.fund_bounty(5 * ONE_USDC);
        let mut players = std::vec::Vec::new();
        for i in 0..12u32 {
            let name = std::format!("P{}", i);
            players.push(h.create_player(&name, 300 * ONE_USDC));
        }
        let mut last_ok = [None::<u64>; 12];
        let mut last_def = [None::<u64>; 12];
        let mut successes = 0u32;
        for _step in 0..400u32 {
            let idx = rng.range(12) as usize;
            let p = &players[idx];
            match rng.range(4) {
                0 | 1 => {
                    let reward = ALL[rng.range(3) as usize];
                    let pool_before = h.client.get_bounty_pool();
                    let cash_before = h.client.get_my_enterprise(p).cash;
                    let now = h.env.ledger().timestamp();
                    let res = h.client.try_claim_bounty(p, &reward);
                    if res.is_ok() {
                        successes += 1;
                        let slot = if reward == BountyReward::DefenseBoost { &mut last_def[idx] } else { &mut last_ok[idx] };
                        if let Some(prev) = *slot {
                            assert!(now - prev >= BOUNTY_COOLDOWN_SECS, "cooldown bypassed");
                        }
                        *slot = Some(now);
                        assert!(h.client.get_bounty_pool() >= pool_before, "claim reduced pool");
                        assert!(h.client.get_my_enterprise(p).cash <= cash_before, "claim paid USDC");
                        let e = h.client.get_my_enterprise(p);
                        for until in [e.attack_boost_until, e.defense_boost_until] {
                            assert!(until <= now + BOUNTY_BOOST_DURATION_SECS, "boost stacked beyond 5 min");
                        }
                    } else {
                        assert_eq!(h.client.get_bounty_pool(), pool_before);
                    }
                }
                2 => {
                    let unit = match rng.range(3) {
                        0 => UnitType::Hitman,
                        1 => UnitType::Thug,
                        _ => UnitType::Bodyguard,
                    };
                    let _ = h.client.try_hire_units(p, &unit, &(1 + rng.range(3) as u32));
                }
                _ => {
                    let t = rng.range(12) as usize;
                    if t != idx {
                        let target = players[t].clone();
                        let thugs = h.client.get_my_enterprise(p).thugs;
                        if thugs > 0 {
                            let _ = h.client.try_attack(p, &target, &AttackMethod::DriveBy, &drive_by(1 + rng.range(thugs as u64) as u32));
                        }
                    }
                }
            }
            h.advance_secs(rng.range(3 * 3600));
            if h.env.ledger().timestamp() >= 1_700_000_000 + ROUND_DURATION_SECS - 1 {
                break;
            }
            h.assert_strict_solvency();
        }
        assert!(successes > 0);
        h.assert_strict_solvency();
    }
}

#[test]
fn defense_boost_has_its_own_cooldown_separate_from_daily_pick() {
    let h = Harness::new();
    let alice = h.create_player("Split", 1_000 * ONE_USDC);
    h.bounty(&alice, BountyReward::AttackBoost);
    // Defense claimable the same day as the attack boost.
    let ent = h.bounty(&alice, BountyReward::DefenseBoost);
    assert!(ent.attack_boost_until > 0 && ent.defense_boost_until > 0);
    // Second defense within 24h rejected; boundary 86,399 rejected, 86,400 allowed.
    assert_eq!(err_of(h.client.try_claim_bounty(&alice, &BountyReward::DefenseBoost)), Error::BountyCooldownActive);
    // Shared daily-pick cooldown still blocks turns after attack.
    assert_eq!(err_of(h.client.try_claim_bounty(&alice, &BountyReward::BonusTurns)), Error::BountyCooldownActive);
    h.advance_secs(BOUNTY_COOLDOWN_SECS - 1);
    assert_eq!(err_of(h.client.try_claim_bounty(&alice, &BountyReward::DefenseBoost)), Error::BountyCooldownActive);
    h.advance_secs(1);
    h.bounty(&alice, BountyReward::DefenseBoost);
    h.bounty(&alice, BountyReward::BonusTurns);
    let e = h.client.get_my_enterprise(&alice);
    assert_eq!(e.pending_bonus_turns, 100);
    h.assert_strict_solvency();

    // Reverse order: defense first does not block the daily pick.
    let bob = h.create_player("Split2", 1_000 * ONE_USDC);
    h.bounty(&bob, BountyReward::DefenseBoost);
    h.bounty(&bob, BountyReward::BonusTurns);
    assert_eq!(err_of(h.client.try_claim_bounty(&bob, &BountyReward::AttackBoost)), Error::BountyCooldownActive);
    h.assert_strict_solvency();
}

#[test]
fn bonus_turns_plus_100_applies_next_cycle_and_clamps_at_max_turns() {
    let h = Harness::new();
    let alice = h.create_player("Bonus", 100 * ONE_USDC);
    h.bounty(&alice, BountyReward::BonusTurns);
    assert_eq!(h.client.get_my_enterprise(&alice).pending_bonus_turns, 100);
    h.advance_secs(TURN_CYCLE_SECS);
    // 23 left + 25 cycle + 100 bonus
    assert_eq!(h.client.preview_turns(&alice), 148);

    // Fill turns to the cap, then claim bonus: result must clamp at 1,500.
    let bob = h.create_player("Capped", 100 * ONE_USDC);
    h.advance_secs(60 * TURN_CYCLE_SECS);
    assert_eq!(h.client.preview_turns(&bob), MAX_TURNS);
    h.bounty(&bob, BountyReward::BonusTurns);
    assert_eq!(h.client.get_my_enterprise(&bob).turns, MAX_TURNS - 2);
    h.advance_secs(TURN_CYCLE_SECS);
    assert_eq!(h.client.preview_turns(&bob), MAX_TURNS);
    // Stored pending clears lazily on the next state-changing call; preview already reflects the clamp.

    // Pending cap: a second bonus claim is impossible within the cooldown, and the
    // pending queue can never exceed MAX_PENDING_BONUS_TURNS (100).
    assert_eq!(MAX_PENDING_BONUS_TURNS, 100);
    let carol = h.create_player("Queue", 100 * ONE_USDC);
    h.bounty(&carol, BountyReward::BonusTurns);
    let _ = h.client.try_claim_bounty(&carol, &BountyReward::BonusTurns);
    assert!(h.client.get_my_enterprise(&carol).pending_bonus_turns <= MAX_PENDING_BONUS_TURNS);
    h.assert_strict_solvency();
}

#[test]
fn boost_lasts_5_minutes_and_public_view_exposes_boost_status() {
    assert_eq!(BOUNTY_BOOST_DURATION_SECS, 300);
    let h = Harness::new();
    let alice = h.create_player("Glow", 500 * ONE_USDC);
    let bob = h.create_player("Wall", 500 * ONE_USDC);
    let bob2 = h.create_player("Wall2", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&alice, UnitType::Thug, 10);
    h.hire(&bob, UnitType::Thug, 11);
    h.hire(&bob2, UnitType::Thug, 11);
    let pub0 = h.client.get_public_enterprise(&alice);
    assert_eq!(pub0.attack_boost_until, 0);
    h.bounty(&alice, BountyReward::AttackBoost);
    let claimed = h.client.get_my_enterprise(&alice).last_bounty_claim_ts;
    let p = h.client.get_public_enterprise(&alice);
    assert_eq!(p.attack_boost_until, claimed + 300);
    assert_eq!(p.defense_boost_until, 0);

    h.advance_secs(299);
    let out = h.client.attack(&alice, &bob, &AttackMethod::DriveBy, &drive_by(10));
    assert_eq!(out.attack_power, 57, "active at t+299");
    h.advance_secs(1);
    let out = h.client.attack(&alice, &bob2, &AttackMethod::DriveBy, &drive_by(8));
    assert_eq!(out.attack_power, 40, "inactive at t+300");
    // Public expiry timestamp is in the past now, so clients clear the glow.
    assert!(h.client.get_public_enterprise(&alice).attack_boost_until <= claimed + 300);
    h.assert_strict_solvency();
}
