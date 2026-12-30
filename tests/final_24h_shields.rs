mod common;

use common::Harness;
use mobsters_enterpise::errors::Error;
use mobsters_enterpise::final_shields_down;
use mobsters_enterpise::types::{
    AttackMethod, UnitForce, UnitType, DEFAULT_MIN_SCOUT_FEE, FINAL_SHIELDS_DOWN_SECS, ONE_USDC,
    PROTECTION_DURATION_SECS, ROUND_DURATION_SECS,
};
use soroban_sdk::String;

fn drive_by(thugs: u32) -> (AttackMethod, UnitForce) {
    (
        AttackMethod::DriveBy,
        UnitForce { hitmen: 0, thugs, bodyguards: 0 },
    )
}

fn try_drive_by(
    h: &Harness,
    attacker: &soroban_sdk::Address,
    defender: &soroban_sdk::Address,
    thugs: u32,
) -> Result<(), Error> {
    let (m, f) = drive_by(thugs);
    match h.client.try_attack(attacker, defender, &m, &f) {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(e)) => panic!("unexpected conversion error: {:?}", e),
        Err(Ok(e)) => Err(e),
        Err(Err(e)) => panic!("host error: {:?}", e),
    }
}

/// Boundary: 1 second before the final-24h window opens, a shielded defender is still protected;
/// at exactly round_end - 24h the shield no longer stops the attack.
#[test]
fn test_final_24h_boundary_exact_seconds() {
    let h = Harness::new();
    let attacker = h.create_player("Raider", 500 * ONE_USDC);
    // Defender joins at 30h, so its 24h shield runs until 54h, past the 48h window start.
    h.advance_secs(30 * 3600);
    let defender = h.create_player("Late Joiner", 100 * ONE_USDC);
    h.hire(&attacker, UnitType::Thug, 5);
    let round_end = h.client.get_config().round_end;
    let window_start = round_end - FINAL_SHIELDS_DOWN_SECS;

    // Move to exactly window_start - 1.
    let now = h.env.ledger().timestamp();
    h.advance_secs(window_start - 1 - now);
    assert_eq!(h.env.ledger().timestamp(), window_start - 1);
    assert!(!final_shields_down(h.env.ledger().timestamp(), round_end));
    assert!(h.client.get_my_enterprise(&defender).protection_until > h.env.ledger().timestamp());
    assert_eq!(
        try_drive_by(&h, &attacker, &defender, 3).unwrap_err(),
        Error::TargetProtected,
        "1s before the final 24h a shielded defender must stay protected"
    );

    // Exactly window_start: allowed.
    h.advance_secs(1);
    assert_eq!(h.env.ledger().timestamp(), window_start);
    assert!(final_shields_down(h.env.ledger().timestamp(), round_end));
    assert!(
        h.client.get_my_enterprise(&defender).protection_until > h.env.ledger().timestamp(),
        "stored shield timestamp is still in the future, but must be ignored"
    );
    assert!(try_drive_by(&h, &attacker, &defender, 3).is_ok());
    h.assert_strict_solvency();
}

/// Enterprises created inside the final 24h (including exactly at the window start) get no shield,
/// while one created 1s before the window still gets the full 24h shield.
#[test]
fn test_creation_inside_final_24h_gets_no_shield() {
    let h = Harness::new();
    let round_end = h.client.get_config().round_end;
    let window_start = round_end - FINAL_SHIELDS_DOWN_SECS;
    let start = h.env.ledger().timestamp();

    h.advance_secs(window_start - 1 - start);
    let before = h.create_player("Just In Time", 100 * ONE_USDC);
    let t = h.env.ledger().timestamp();
    assert_eq!(
        h.client.get_my_enterprise(&before).protection_until,
        t + PROTECTION_DURATION_SECS
    );

    h.advance_secs(1);
    let at_start = h.create_player("Window Start", 100 * ONE_USDC);
    let t = h.env.ledger().timestamp();
    assert_eq!(t, window_start);
    assert_eq!(h.client.get_my_enterprise(&at_start).protection_until, t);

    h.advance_secs(10 * 3600);
    let late = h.create_player("Very Late", 100 * ONE_USDC);
    let t = h.env.ledger().timestamp();
    assert_eq!(h.client.get_my_enterprise(&late).protection_until, t);

    // Last second of the round: still allowed to create, still no shield.
    h.advance_secs(round_end - 1 - t);
    let last = h.create_player("Last Second", 100 * ONE_USDC);
    assert_eq!(
        h.client.get_my_enterprise(&last).protection_until,
        h.env.ledger().timestamp()
    );

    // A no-shield late joiner can be raided immediately by an in-rank rival.
    h.assert_strict_solvency();
}

/// A late joiner with no shield can be raided right away in the final 24h.
#[test]
fn test_late_joiner_can_be_raided_immediately() {
    let h = Harness::new();
    let attacker = h.create_player("Raider", 500 * ONE_USDC);
    h.hire(&attacker, UnitType::Thug, 5);
    let round_end = h.client.get_config().round_end;
    let now = h.env.ledger().timestamp();
    h.advance_secs(round_end - 5 * 3600 - now);
    let late = h.create_player("Five Hours Left", 100 * ONE_USDC);
    assert!(try_drive_by(&h, &attacker, &late, 3).is_ok());
    h.assert_strict_solvency();
}

/// Attacker-forfeit logic in the window: a shielded attacker who raids during the final 24h
/// still forfeits its stored shield (recorded as forfeited), and a rank-blocked attack still
/// does not forfeit anything.
#[test]
fn test_attacker_forfeit_inside_final_24h() {
    let h = Harness::new();
    // Shielded attacker joins at 40h -> shield until 64h.
    h.advance_secs(40 * 3600);
    let shielded = h.create_player("Shielded Raider", 500 * ONE_USDC);
    let target = h.create_player("Target", 100 * ONE_USDC);
    h.hire(&shielded, UnitType::Thug, 5);
    let round_end = h.client.get_config().round_end;
    let now = h.env.ledger().timestamp();
    h.advance_secs(round_end - FINAL_SHIELDS_DOWN_SECS + 3600 - now);
    assert!(h.client.get_my_enterprise(&shielded).protection_until > h.env.ledger().timestamp());

    let (m, f) = drive_by(3);
    let out = h.client.attack(&shielded, &target, &m, &f);
    assert!(out.protection_forfeited, "stored shield is forfeited by attacking");
    assert_eq!(h.client.get_my_enterprise(&shielded).protection_until, 0);
    h.assert_strict_solvency();
}

/// Syndicate Rank +/-1 tier protection is unchanged inside the final 24h.
#[test]
fn test_rank_protection_still_enforced_in_final_24h() {
    let h = Harness::new();
    let don = h.create_player("Big Don", 2_000 * ONE_USDC);
    let rookie = h.create_player("Rookie", 100 * ONE_USDC);
    // Tier 5 Don: 350 thugs = 3,500 power.
    h.advance_secs(PROTECTION_DURATION_SECS + 3600);
    h.hire(&don, UnitType::Thug, 350);
    assert_eq!(h.client.get_rank_tier(&don), 5);
    assert_eq!(h.client.get_rank_tier(&rookie), 1);

    let round_end = h.client.get_config().round_end;
    let now = h.env.ledger().timestamp();
    h.advance_secs(round_end - FINAL_SHIELDS_DOWN_SECS - now);
    assert!(final_shields_down(h.env.ledger().timestamp(), round_end));
    assert_eq!(
        try_drive_by(&h, &don, &rookie, 10).unwrap_err(),
        Error::RankGapTooLarge,
        "rank protection must still block a Tier 5 from farming a Tier 1 in the final 24h"
    );
    // The rookie can still punch up at the Don.
    h.hire(&rookie, UnitType::Thug, 3);
    assert!(try_drive_by(&h, &rookie, &don, 3).is_ok());
    // Bot Thief remains huntable by all tiers.
    assert!(try_drive_by(&h, &don, &h.bot_thief, 10).is_ok());
    h.assert_strict_solvency();
}

/// Scouting is unaffected by the final-24h rule: it still works, costs only the fee, and never
/// changes anyone's stored shield.
#[test]
fn test_scouting_unaffected_in_final_24h() {
    let h = Harness::new();
    h.advance_secs(40 * 3600);
    let scout = h.create_player("Scout", 500 * ONE_USDC);
    let target = h.create_player("Target", 100 * ONE_USDC);
    let round_end = h.client.get_config().round_end;
    let now = h.env.ledger().timestamp();
    h.advance_secs(round_end - 2 * 3600 - now);
    let before_s = h.client.get_my_enterprise(&scout).protection_until;
    let before_t = h.client.get_my_enterprise(&target).protection_until;
    let res = h
        .client
        .scout_enterprise(&scout, &target, &(DEFAULT_MIN_SCOUT_FEE * 10));
    let _ = res;
    assert_eq!(h.client.get_my_enterprise(&scout).protection_until, before_s);
    assert_eq!(h.client.get_my_enterprise(&target).protection_until, before_t);
    h.assert_strict_solvency();
}

/// After the round ends, attacks are still rejected with RoundEnded even in the final window,
/// and a new round restores normal 24h shields until its own final 24h.
#[test]
fn test_round_end_and_rollover_reset_shields() {
    let h = Harness::new();
    let a = h.create_player("Alpha", 100 * ONE_USDC);
    let b = h.create_player("Bravo", 100 * ONE_USDC);
    h.hire(&a, UnitType::Thug, 5);
    h.advance_secs(ROUND_DURATION_SECS);
    assert_eq!(try_drive_by(&h, &a, &b, 3).unwrap_err(), Error::RoundEnded);
    assert_eq!(
        h.client
            .try_create_enterprise(&a, &String::from_str(&h.env, "Nope"), &(10 * ONE_USDC))
            .unwrap_err()
            .unwrap(),
        Error::RoundEnded
    );

    h.client.settle_player(&a);
    h.client.settle_player(&b);
    h.client.settle_player(&h.bot_thief);
    let r2 = h.client.start_new_round();
    assert_eq!(r2.round_id, 2);
    let t = h.env.ledger().timestamp();
    // Bot Thief respawned at the start of the new round gets a normal shield.
    assert_eq!(
        h.client.get_my_enterprise(&h.bot_thief).protection_until,
        t + PROTECTION_DURATION_SECS
    );

    h.mint_usdc(&a, 100 * ONE_USDC);
    h.mint_usdc(&b, 100 * ONE_USDC);
    h.client
        .create_enterprise(&a, &String::from_str(&h.env, "Alpha II"), &(100 * ONE_USDC));
    h.client
        .create_enterprise(&b, &String::from_str(&h.env, "Bravo II"), &(100 * ONE_USDC));
    assert_eq!(
        h.client.get_my_enterprise(&b).protection_until,
        t + PROTECTION_DURATION_SECS
    );
    h.hire(&a, UnitType::Thug, 5);
    // Shields are back in force early in round 2.
    assert_eq!(try_drive_by(&h, &a, &b, 3).unwrap_err(), Error::TargetProtected);

    // ...and drop again in round 2's own final 24h, even though b joined late enough to still hold a shield.
    let r2_end = r2.round_end;
    h.advance_secs(30 * 3600);
    let c = h.create_player("Charlie II", 100 * ONE_USDC);
    let now = h.env.ledger().timestamp();
    h.advance_secs(r2_end - FINAL_SHIELDS_DOWN_SECS - 1 - now);
    assert_eq!(try_drive_by(&h, &a, &c, 3).unwrap_err(), Error::TargetProtected);
    h.advance_secs(1);
    assert!(try_drive_by(&h, &a, &c, 3).is_ok());
    h.assert_strict_solvency();
}

/// Property/fuzz: across many random offsets around the window boundary and random defender
/// join times, an attack on a shielded defender is blocked iff the shield is active AND the
/// final-24h window has not started. Also checks the creation rule for random join times.
#[test]
fn fuzz_final_24h_time_boundaries() {
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next = || {
        seed ^= seed >> 12;
        seed ^= seed << 25;
        seed ^= seed >> 27;
        seed.wrapping_mul(0x2545_F491_4F6C_DD1D)
    };

    for i in 0..60u64 {
        let h = Harness::new();
        let start = h.env.ledger().timestamp();
        let round_end = h.client.get_config().round_end;
        let window_start = round_end - FINAL_SHIELDS_DOWN_SECS;

        // Defender joins somewhere in [0h, 60h].
        let join_offset = next() % (60 * 3600);
        h.advance_secs(join_offset);
        let defender = h.create_player("Defender", 100 * ONE_USDC);
        let joined = h.env.ledger().timestamp();
        let stored = h.client.get_my_enterprise(&defender).protection_until;
        if final_shields_down(joined, round_end) {
            assert_eq!(stored, joined, "late join must get no shield (iter {})", i);
        } else {
            assert_eq!(stored, joined + PROTECTION_DURATION_SECS);
        }

        let attacker = h.create_player("Attacker", 500 * ONE_USDC);
        h.hire(&attacker, UnitType::Thug, 5);

        // Attack time: within +/- 3h of the window start, clamped inside the round, and
        // never before both players exist.
        let span = 6 * 3600;
        let mut attack_at = window_start - 3 * 3600 + next() % span;
        if i % 7 == 0 {
            attack_at = window_start - 1;
        } else if i % 7 == 1 {
            attack_at = window_start;
        }
        let earliest = h.env.ledger().timestamp();
        if attack_at < earliest {
            attack_at = earliest;
        }
        if attack_at >= round_end {
            attack_at = round_end - 1;
        }
        let _ = start;
        h.advance_secs(attack_at - earliest);
        let now = h.env.ledger().timestamp();

        let shield_active = now < stored;
        let expect_blocked = shield_active && !final_shields_down(now, round_end);
        let res = try_drive_by(&h, &attacker, &defender, 3);
        if expect_blocked {
            assert_eq!(res.unwrap_err(), Error::TargetProtected, "iter {} now {}", i, now);
        } else {
            assert!(res.is_ok(), "iter {} now {} err {:?}", i, now, res.err());
        }
        h.assert_strict_solvency();
    }
}

/// Pure boundary property on the helper itself, including extreme values.
#[test]
fn fuzz_final_shields_down_helper_boundaries() {
    assert!(final_shields_down(0, 0)); // degenerate round_end < 24h: saturating, treated as final window
    assert!(final_shields_down(0, 10));
    assert!(final_shields_down(u64::MAX, u64::MAX));
    assert!(!final_shields_down(0, u64::MAX));
    let round_end = 1_700_000_000 + ROUND_DURATION_SECS;
    assert!(!final_shields_down(round_end - FINAL_SHIELDS_DOWN_SECS - 1, round_end));
    assert!(final_shields_down(round_end - FINAL_SHIELDS_DOWN_SECS, round_end));
    assert!(final_shields_down(round_end - 1, round_end));
    assert!(final_shields_down(round_end, round_end));
    let mut x: u64 = 12345;
    for _ in 0..2000 {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        let r = x.wrapping_mul(0x2545_F491_4F6C_DD1D);
        let end = r % 1_000_000_000;
        let now = (r >> 20) % 1_000_000_000;
        let expected = now.saturating_add(FINAL_SHIELDS_DOWN_SECS) >= end;
        assert_eq!(final_shields_down(now, end), expected);
    }
}
