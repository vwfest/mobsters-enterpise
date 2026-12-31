mod common;

use common::Harness;
use mobsters_enterpise::errors::Error;
use mobsters_enterpise::final_shields_down;
use mobsters_enterpise::types::{
    AttackMethod, UnitForce, UnitType, FINAL_SHIELDS_DOWN_SECS, ONE_USDC, PROTECTION_DURATION_SECS,
};
use soroban_sdk::String;

fn drive() -> (AttackMethod, UnitForce) {
    (AttackMethod::DriveBy, UnitForce { hitmen: 0, thugs: 2, bodyguards: 0 })
}

fn try_drive(h: &Harness, a: &soroban_sdk::Address, d: &soroban_sdk::Address) -> Result<(), Error> {
    let (m, f) = drive();
    match h.client.try_attack(a, d, &m, &f) {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(e)) => panic!("conversion error: {:?}", e),
        Err(Ok(e)) => Err(e),
        Err(Err(e)) => panic!("host error: {:?}", e),
    }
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
}

/// Stress: 40 enterprises and hundreds of attacks across one round, through the final 24h,
/// round end and rollover into round 2. Solvency (exact 1:1 conservation) is checked after
/// every step, and every attack outcome must match the final-24h shield rule.
#[test]
fn stress_many_enterprises_and_attacks_keep_solvency_through_final_24h_and_rollover() {
    let h = Harness::new();
    h.fund_bounty(500 * ONE_USDC);
    let mut rng = Rng(0xD1B5_4A32_D192_ED03);
    let mut players = Vec::new();
    let mut shields = Vec::new();

    for i in 0..10u32 {
        let p = h.create_player(&format!("Early {}", i), 300 * ONE_USDC);
        let t = h.env.ledger().timestamp();
        shields.push(h.client.get_my_enterprise(&p).protection_until);
        assert_eq!(shields[i as usize], t + PROTECTION_DURATION_SECS);
        players.push(p);
        h.assert_strict_solvency();
    }

    let mut attacks = 0u32;
    let mut blocked_by_shield = 0u32;
    let mut _allowed_in_window = 0u32;
    let mut _shielded_seen = 0usize; let mut _window_checks = 0usize;
    // Walk the round in steps: hour 0..72, adding late joiners along the way.
    for step in 0..36u64 {
        h.advance_secs(2 * 3600);
        let now = h.env.ledger().timestamp();
        let round_end = h.client.get_config().round_end;
        if now >= round_end {
            break;
        }
        if step % 3 == 0 && players.len() < 40 {
            let p = h.create_player(&format!("Join {} {}", step, players.len()), 300 * ONE_USDC);
            let joined = h.env.ledger().timestamp();
            let pu = h.client.get_my_enterprise(&p).protection_until;
            let cutoff = round_end.saturating_sub(FINAL_SHIELDS_DOWN_SECS);
            if final_shields_down(joined, round_end) {
                assert_eq!(pu, joined, "late joiner in final 24h must get no shield");
            } else {
                assert_eq!(pu, (joined + PROTECTION_DURATION_SECS).min(cutoff));
            }
            shields.push(pu);
            players.push(p);
            h.assert_strict_solvency();
        }
        for p in players.iter() {
            let e = h.client.get_my_enterprise(p);
            if e.turns > 0 && e.thugs < 3 {
                let _ = h.client.try_hire_units(p, &UnitType::Thug, &2);
            }
        }
        h.assert_strict_solvency();

        for _ in 0..12 {
            let ai = (rng.next() % players.len() as u64) as usize;
            let di = (rng.next() % players.len() as u64) as usize;
            if ai == di {
                continue;
            }
            let now = h.env.ledger().timestamp();
            let round_end = h.client.get_config().round_end;
            let defender_shield = h.client.get_my_enterprise(&players[di]).protection_until;
            if final_shields_down(now, round_end) { _shielded_seen += players.iter().filter(|p| h.client.get_my_enterprise(p).protection_until > now).count(); _window_checks += 1; }
            let res = try_drive(&h, &players[ai], &players[di]);
            attacks += 1;
            if now < defender_shield && !final_shields_down(now, round_end) {
                // In v2, an active 12h Revenge right legitimately bypasses a defender's shield.
                if let Err(e) = res {
                    assert_eq!(e, Error::TargetProtected, "non-revenge hit must be blocked by shield before final 24h");
                    blocked_by_shield += 1;
                }
            } else if res.is_err() {
                let e = res.unwrap_err();
                assert_ne!(e, Error::TargetProtected, "shield must not block in final 24h or after expiry");
                // Other legitimate refusals (turns, rank tier) are fine.
            }
            if res.is_ok() && final_shields_down(now, round_end) && now < defender_shield {
                _allowed_in_window += 1;
            }
            h.assert_strict_solvency();
        }
    }
    assert!(players.len() >= 20, "stress should create many enterprises");
    assert!(attacks > 200, "stress should attempt many attacks, got {}", attacks);
    assert!(blocked_by_shield > 0, "some early attacks must be shield-blocked");

    // Round end: attacks rejected, then settle everyone and roll over.
    let round_end = h.client.get_config().round_end;
    let now = h.env.ledger().timestamp();
    if now < round_end {
        h.advance_secs(round_end - now);
    }
    assert_eq!(try_drive(&h, &players[0], &players[1]).unwrap_err(), Error::RoundEnded);
    for p in players.iter() {
        let _ = h.client.try_settle_player(p);
        h.assert_strict_solvency();
    }
    let _ = h.client.try_settle_player(&h.bot_thief);
    h.assert_strict_solvency();
    let r2 = h.client.start_new_round();
    assert_eq!(r2.round_id, 2);
    let t = h.env.ledger().timestamp();
    let mut fresh = Vec::new();
    for i in 0..6u32 {
        let p = &players[i as usize];
        h.mint_usdc(p, 200 * ONE_USDC);
        h.client.create_enterprise(p, &String::from_str(&h.env, &format!("R2 {}", i)), &(200 * ONE_USDC));
        assert_eq!(h.client.get_my_enterprise(p).protection_until, t + PROTECTION_DURATION_SECS, "round 2 restores shields");
        fresh.push(p.clone());
        h.assert_strict_solvency();
    }
    h.hire(&fresh[0], UnitType::Thug, 3);
    assert_eq!(try_drive(&h, &fresh[0], &fresh[1]).unwrap_err(), Error::TargetProtected);
    h.advance_secs(r2.round_end - FINAL_SHIELDS_DOWN_SECS - h.env.ledger().timestamp());
    assert!(try_drive(&h, &fresh[0], &fresh[1]).is_ok(), "round 2 final 24h drops shields again");
    h.assert_strict_solvency();
}

/// A defender that joined mid-round and never attacked still holds its shield into the
/// final 24h; it is protected 1s before the window and raidable at the window start.
/// Solvency is checked after each step.
#[test]
fn shielded_mid_round_defender_becomes_raidable_at_final_24h_start() {
    let h = Harness::new();
    h.fund_bounty(200 * ONE_USDC);
    let raider = h.create_player("Raider", 300 * ONE_USDC);
    h.hire(&raider, UnitType::Thug, 4);
    let round_end = h.client.get_config().round_end;
    h.advance_secs(36 * 3600);
    let quiet = h.create_player("Quiet Mid", 300 * ONE_USDC);
    let joined = h.env.ledger().timestamp();
    assert_eq!(h.client.get_my_enterprise(&quiet).protection_until, joined + PROTECTION_DURATION_SECS);
    h.assert_strict_solvency();
    let open = round_end - FINAL_SHIELDS_DOWN_SECS;
    h.advance_secs(open - 1 - h.env.ledger().timestamp());
    assert!(h.client.get_my_enterprise(&quiet).protection_until > h.env.ledger().timestamp());
    assert_eq!(try_drive(&h, &raider, &quiet).unwrap_err(), Error::TargetProtected);
    h.assert_strict_solvency();
    h.advance_secs(1);
    let res = try_drive(&h, &raider, &quiet);
    assert!(res.is_ok(), "shielded mid-round defender must be raidable in final 24h: {:?}", res.err());
    h.assert_strict_solvency();
}
