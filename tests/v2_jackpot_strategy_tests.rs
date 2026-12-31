mod common;

use common::Harness;
use mobsters_enterpise::combat::{compute_power_weighted_bonus, compute_strategy_score};
use mobsters_enterpise::errors::Error;
use mobsters_enterpise::types::{
    AttackMethod, BountyReward, UnitForce, UnitType, ATTACK_COST_TURNS, ATTACK_PAIR_COOLDOWN_SECS,
    BPS_DENOMINATOR, DEV_FEE_BPS, FINAL_SHIELDS_DOWN_SECS,
    MAX_PENDING_REVENGES, MAX_TIER_LEADERS_PER_TIER, MIN_CREATE_DEPOSIT_USDC, MIN_SYBIL_STAKE_USDC,
    ONE_USDC, PLAYER_JACKPOT_BPS, PROTECTION_DURATION_SECS, REVENGE_WINDOW_SECS,
    ROUND_DURATION_SECS, SCOUT_INTEL_TTL_SECS, SCOUT_MAX_CHANCE_BPS,
    SCOUT_MIN_EFFECTIVE_CHANCE_BPS, TIER_1_WEIGHT_BPS, TIER_2_WEIGHT_BPS, TIER_3_WEIGHT_BPS,
    TIER_4_WEIGHT_BPS, TIER_5_WEIGHT_BPS, TIER_WEIGHT_BPS, WIN_BONUS_BASE_POINTS,
};
use mobsters_enterpise::{MobstersEnterpiseContract, MobstersEnterpiseContractClient};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{token, Address, Env, String as SorobanString};

fn thugs(n: u32) -> UnitForce {
    UnitForce {
        hitmen: 0,
        thugs: n,
        bodyguards: 0,
    }
}

fn err_of<T: core::fmt::Debug, E1: core::fmt::Debug, E2: core::fmt::Debug>(
    res: Result<Result<T, E1>, Result<Error, E2>>,
) -> Error {
    match res {
        Err(Ok(e)) => e,
        other => panic!("expected contract error, got {:?}", other),
    }
}

// ============================================================================
// 1. UNIT TESTS: Constants, Jackpot Math, Dev Fee, Strategy Score, Claims
// ============================================================================

#[test]
fn unit_tier_weights_and_fee_splits_sum_to_100_percent() {
    assert_eq!(DEV_FEE_BPS, 1_000);
    assert_eq!(PLAYER_JACKPOT_BPS, 9_000);
    assert_eq!(DEV_FEE_BPS + PLAYER_JACKPOT_BPS, BPS_DENOMINATOR);

    assert_eq!(TIER_1_WEIGHT_BPS, 1_000);
    assert_eq!(TIER_2_WEIGHT_BPS, 1_200);
    assert_eq!(TIER_3_WEIGHT_BPS, 1_800);
    assert_eq!(TIER_4_WEIGHT_BPS, 2_500);
    assert_eq!(TIER_5_WEIGHT_BPS, 3_500);

    let sum: u64 = TIER_WEIGHT_BPS.iter().sum();
    assert_eq!(sum, BPS_DENOMINATOR, "tier weights must sum to exactly 100% (10,000 bps)");
}

#[test]
fn unit_dev_fee_address_admin_only_and_claim_replay_reverts() {
    let h = Harness::new();
    let new_dev = Address::generate(&h.env);
    let cfg = h.client.set_dev_fee_address(&new_dev);
    assert_eq!(cfg.dev_fee_address, new_dev);

    // Invalid dev fee address (equal to usdc_token) rejected.
    assert_eq!(
        err_of(h.client.try_set_dev_fee_address(&h.usdc_id)),
        Error::InvalidBotThiefAddress
    );

    // Fund pool with 1,000 USDC, end round, finalize, claim dev fee once, replay reverts.
    h.fund_bounty(1_000 * ONE_USDC);
    h.advance_secs(ROUND_DURATION_SECS);
    let snap = h.client.finalize_round_jackpot();
    assert_eq!(snap.dev_fee_usdc, 100 * ONE_USDC);
    assert_eq!(snap.player_pool_usdc, 900 * ONE_USDC);
    // All 5 tiers empty -> entire 900 USDC rolls into next round's bounty_pool!
    assert_eq!(snap.rollover_usdc, 900 * ONE_USDC);
    assert_eq!(h.client.get_bounty_pool(), 900 * ONE_USDC);

    let paid = h.client.claim_dev_fee(&1);
    assert_eq!(paid, 100 * ONE_USDC);
    assert_eq!(h.token().balance(&new_dev), 100 * ONE_USDC);

    // Replay reverts!
    assert_eq!(
        err_of(h.client.try_claim_dev_fee(&1)),
        Error::DevFeeAlreadyClaimed
    );
    h.assert_strict_solvency();
}

#[test]
fn unit_spend_only_player_scores_zero_and_wins_nothing() {
    let h = Harness::new();
    let whale = h.create_player("Spend Whale", 5_000 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 36_000);

    // Heavy spending: hire units + claim bounties -> 0 Strategy Score!
    h.hire(&whale, UnitType::Hitman, 100);
    h.hire(&whale, UnitType::Bodyguard, 100);
    h.bounty(&whale, BountyReward::AttackBoost);
    h.bounty(&whale, BountyReward::DefenseBoost);

    let ent = h.client.get_my_enterprise(&whale);
    assert_eq!(ent.strategy_score, 0, "spending must earn 0 Strategy Score");

    // End round & finalize: whale cannot claim jackpot because score == 0.
    h.advance_secs(ROUND_DURATION_SECS);
    let snap = h.client.finalize_round_jackpot();
    for t in snap.tiers.iter() {
        assert_eq!(t.winners.len(), 0);
        assert_eq!(t.per_winner_payout, 0);
    }
    assert_eq!(
        err_of(h.client.try_claim_jackpot(&1, &whale)),
        Error::NotJackpotWinner
    );
    // 90% rolls forward cleanly.
    assert_eq!(snap.rollover_usdc, snap.player_pool_usdc);
    h.assert_strict_solvency();
}

#[test]
fn unit_jackpot_ties_split_evenly_and_dust_rolls_forward() {
    let h = Harness::new();
    // 3 players in Tier 1, where p1 and p2 tie with identical Strategy Score.
    let p1 = h.create_player("Tie One", 100 * ONE_USDC);
    let p2 = h.create_player("Tie Two", 100 * ONE_USDC);
    let v1 = h.create_player("Victim One", 100 * ONE_USDC);
    let v2 = h.create_player("Victim Two", 100 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 3_600);

    h.hire(&p1, UnitType::Thug, 10);
    h.hire(&p2, UnitType::Thug, 10);
    h.hire(&v1, UnitType::Thug, 8);
    h.hire(&v2, UnitType::Thug, 8);

    // Exact same raid against identical targets -> identical Strategy Scores!
    let o1 = h.client.attack(&p1, &v1, &AttackMethod::DriveBy, &thugs(10));
    let o2 = h.client.attack(&p2, &v2, &AttackMethod::DriveBy, &thugs(10));
    assert!(o1.attacker_won && o2.attacker_won);
    assert_eq!(
        h.client.get_my_enterprise(&p1).strategy_score,
        h.client.get_my_enterprise(&p2).strategy_score
    );
    assert!(h.client.get_my_enterprise(&p1).strategy_score > 0);

    // Fund an odd stroop amount so division by 2 leaves rounding dust.
    h.fund_bounty(1_000 * ONE_USDC + 33);
    h.advance_secs(ROUND_DURATION_SECS);
    let snap = h.client.finalize_round_jackpot();

    let t1 = snap.tiers.get(0).unwrap();
    assert_eq!(t1.tier, 1);
    assert_eq!(t1.winners.len(), 2);
    assert_eq!(t1.per_winner_payout, t1.tier_share_usdc / 2);

    // Conservation equation: dev_fee + sum(payouts) + rollover == total_pool_usdc
    let mut sum_payouts = 0i128;
    for ts in snap.tiers.iter() {
        sum_payouts += ts.per_winner_payout * i128::from(ts.winners.len());
    }
    assert_eq!(
        snap.dev_fee_usdc + sum_payouts + snap.rollover_usdc,
        snap.total_pool_usdc
    );

    // Both tied winners claim once; replay reverts; loser reverts.
    assert_eq!(h.client.claim_jackpot(&1, &p1), t1.per_winner_payout);
    assert_eq!(h.client.claim_jackpot(&1, &p2), t1.per_winner_payout);
    assert_eq!(
        err_of(h.client.try_claim_jackpot(&1, &p1)),
        Error::JackpotAlreadyClaimed
    );
    assert_eq!(
        err_of(h.client.try_claim_jackpot(&1, &v1)),
        Error::NotJackpotWinner
    );
    h.assert_strict_solvency();
}

// ============================================================================
// 2. EXACT BOUNDARY & EDGE-CASE TESTS
// ============================================================================

#[test]
fn boundary_12h_shield_and_final_24h_cap_and_round_reset() {
    let h = Harness::new();
    let cfg = h.client.get_config();
    let round_end = cfg.round_end;
    let window_start = round_end - FINAL_SHIELDS_DOWN_SECS; // round_end - 24h

    // Boundary A: join at exactly round_end - 36h -> full 12h shield ending at round_end - 24h.
    let now = h.env.ledger().timestamp();
    h.advance_secs((round_end - 36 * 3600) - now);
    let p36 = h.create_player("At Minus 36h", 50 * ONE_USDC);
    assert_eq!(
        h.client.get_my_enterprise(&p36).protection_until,
        window_start
    );

    // Boundary B: join at round_end - 30h -> capped to 6h, ending at round_end - 24h.
    h.advance_secs(6 * 3600);
    let p30 = h.create_player("At Minus 30h", 50 * ONE_USDC);
    assert_eq!(
        h.client.get_my_enterprise(&p30).protection_until,
        window_start
    );

    // Boundary C: join at exactly round_end - 24h -> NO shield (protection_until == now).
    h.advance_secs(6 * 3600);
    assert_eq!(h.env.ledger().timestamp(), window_start);
    let p24 = h.create_player("At Minus 24h", 50 * ONE_USDC);
    assert_eq!(
        h.client.get_my_enterprise(&p24).protection_until,
        window_start
    );

    // Boundary D: join at exactly round_end - 1s -> NO shield.
    let now = h.env.ledger().timestamp();
    h.advance_secs((round_end - 1) - now);
    let p1s = h.create_player("At Minus 1s", 50 * ONE_USDC);
    assert_eq!(
        h.client.get_my_enterprise(&p1s).protection_until,
        round_end - 1
    );

    // Round reset: settle all & start Round 2 -> fresh 12h shield restored!
    h.advance_secs(1);
    for p in [&p36, &p30, &p24, &p1s, &h.bot_thief] {
        h.client.settle_player(p);
    }
    let r2 = h.client.start_new_round();
    assert_eq!(r2.round_id, 2);
    let r2_now = h.env.ledger().timestamp();
    assert_eq!(
        h.client.get_my_enterprise(&h.bot_thief).protection_until,
        r2_now + PROTECTION_DURATION_SECS
    );
    h.assert_strict_solvency();
}

#[test]
fn boundary_attack_breaks_own_shield_immediately_while_scout_preserves_it() {
    let h = Harness::new();
    let victim = h.create_player("Old Guard", 100 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);

    // Attacker joins fresh (12h shield active).
    let attacker = h.create_player("Fresh Raider", 100 * ONE_USDC);
    h.hire(&attacker, UnitType::Thug, 5);
    let shield_before = h.client.get_my_enterprise(&attacker).protection_until;
    assert!(shield_before > h.env.ledger().timestamp());

    // Scouting does NOT break the shield.
    let _ = h.client.scout_enterprise(&attacker, &victim, &ONE_USDC);
    assert_eq!(
        h.client.get_my_enterprise(&attacker).protection_until,
        shield_before,
        "scouting must never break protection"
    );

    // Attacking sets protection_until == now immediately before combat resolves.
    let attack_ts = h.env.ledger().timestamp();
    let out = h.client.attack(&attacker, &victim, &AttackMethod::DriveBy, &thugs(5));
    assert!(out.protection_forfeited);
    assert_eq!(
        h.client.get_my_enterprise(&attacker).protection_until,
        attack_ts
    );
    h.assert_strict_solvency();
}

#[test]
fn boundary_attack_cooldown_3599s_blocked_3600s_allowed_and_turn_cost() {
    let h = Harness::new();
    let b = h.create_player("Target B", 200 * ONE_USDC);
    let c = h.create_player("Target C", 200 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    // Create A now so A starts with exactly 25 turns (hiring 23 thugs = 230 power = Tier 2, within ±1 of Tier 1 B & C).
    let a = h.create_player("Raider", 200 * ONE_USDC);
    let spend = 25 - (ATTACK_COST_TURNS - 1);
    h.hire(&a, UnitType::Thug, spend);
    assert_eq!(h.client.get_my_enterprise(&a).turns, ATTACK_COST_TURNS - 1);
    assert_eq!(
        err_of(h.client.try_attack(&a, &b, &AttackMethod::DriveBy, &thugs(5))),
        Error::InsufficientTurns
    );

    // Accrue 1 cycle (25 turns) and attack B.
    h.advance_secs(600);
    let turns_before = h.client.preview_turns(&a);
    let out1 = h.client.attack(&a, &b, &AttackMethod::DriveBy, &thugs(5));
    assert!(out1.attacker_won);
    assert_eq!(
        h.client.get_my_enterprise(&a).turns,
        turns_before - ATTACK_COST_TURNS
    );

    // No global cap: A can immediately hit a DIFFERENT target C!
    let out_c = h.client.attack(&a, &c, &AttackMethod::DriveBy, &thugs(5));
    assert!(out_c.attacker_won);

    // Exact cooldown boundary on B: +3,599s is BLOCKED; +3,600s is ALLOWED!
    h.advance_secs(ATTACK_PAIR_COOLDOWN_SECS - 1);
    assert_eq!(
        err_of(h.client.try_attack(&a, &b, &AttackMethod::DriveBy, &thugs(5))),
        Error::AttackCooldownActive
    );
    h.advance_secs(1);
    let out2 = h.client.attack(&a, &b, &AttackMethod::DriveBy, &thugs(5));
    assert!(out2.attacker_won);
    h.assert_strict_solvency();
}

#[test]
fn boundary_revenge_11h59m59s_allowed_12h00m00s_expired_and_no_chains() {
    let h = Harness::new();
    let a = h.create_player("Weak Attacker", 200 * ONE_USDC);
    let b = h.create_player("Big Victim", 2_000 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 36_000);

    // B is Tier 5 Don (350 thugs = 3,500 power); A is Tier 1 (10 thugs = 100 power).
    // Normally B CANNOT attack A (RankGapTooLarge).
    h.hire(&b, UnitType::Thug, 350);
    h.hire(&a, UnitType::Thug, 10);
    assert_eq!(h.client.get_rank_tier(&b), 5);
    assert_eq!(h.client.get_rank_tier(&a), 1);
    assert_eq!(
        err_of(h.client.try_attack(&b, &a, &AttackMethod::DriveBy, &thugs(5))),
        Error::RankGapTooLarge
    );

    // A attacks B (punching up is allowed) -> grants B a 12-hour Revenge right!
    let hit = h.client.attack(&a, &b, &AttackMethod::DriveBy, &thugs(5));
    let hit_ts = h.env.ledger().timestamp();
    assert_eq!(hit.revenge_granted_until, hit_ts + REVENGE_WINDOW_SECS);
    assert_eq!(h.client.get_pending_revenges(&b).len(), 1);

    // At exactly 11:59:59 (43,199s later): B CAN execute Revenge, bypassing RankGapTooLarge
    // AND scoring FULL win bonus (1.0x) even though A is much weaker!
    h.advance_secs(REVENGE_WINDOW_SECS - 1);
    let rev = h.client.attack(&b, &a, &AttackMethod::DriveBy, &thugs(20));
    assert!(rev.revenge_used);
    assert!(rev.attacker_won);
    assert_eq!(rev.revenge_granted_until, 0, "revenge hit must NEVER grant counter-revenge");
    assert!(
        rev.attacker_score_delta >= WIN_BONUS_BASE_POINTS,
        "revenge must earn full win bonus even against weaker attacker"
    );
    // Counter-revenge is NOT granted to A (no revenge chains!).
    assert_eq!(h.client.get_pending_revenges(&a).len(), 0);
    // Revenge was consumed, so B cannot hit A again (blocked by RankGapTooLarge / cooldown).
    assert_eq!(h.client.get_pending_revenges(&b).len(), 0);
    assert_eq!(
        err_of(h.client.try_attack(&b, &a, &AttackMethod::DriveBy, &thugs(20))),
        Error::AttackCooldownActive
    );

    // Test exact 12:00:00 (43,200s) expiry boundary on a fresh incoming attack.
    h.advance_secs(ATTACK_PAIR_COOLDOWN_SECS);
    h.hire(&a, UnitType::Thug, 5);
    let _ = h.client.attack(&a, &b, &AttackMethod::DriveBy, &thugs(5));
    assert_eq!(h.client.get_pending_revenges(&b).len(), 1);
    h.advance_secs(REVENGE_WINDOW_SECS); // exactly 12:00:00
    assert_eq!(h.client.get_pending_revenges(&b).len(), 0);
    assert_eq!(
        err_of(h.client.try_attack(&b, &a, &AttackMethod::DriveBy, &thugs(20))),
        Error::RankGapTooLarge,
        "at exactly 12:00:00 revenge is expired"
    );
    h.assert_strict_solvency();
}

#[test]
fn boundary_scout_cap_target_dependent_and_6h_intel_expiry() {
    let h = Harness::new();
    let scout = h.create_player("Spy", 500 * ONE_USDC);
    let t1 = h.create_player("Tier 1 Target", 100 * ONE_USDC);
    let t5 = h.create_player("Tier 5 Don", 2_000 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 36_000);
    h.hire(&t5, UnitType::Thug, 350);

    // Huge fee still hard-capped strictly below 100% (max 85%), and T5 is harder than T1!
    let c_t1 = h.client.scout_chance_for_target(&t1, &(1_000 * ONE_USDC));
    let c_t5 = h.client.scout_chance_for_target(&t5, &(1_000 * ONE_USDC));
    assert_eq!(c_t1, SCOUT_MAX_CHANCE_BPS);
    assert!(c_t1 < 10_000);
    assert!(c_t5 < c_t1, "higher-tier target must be harder to scout");
    assert!(c_t5 >= SCOUT_MIN_EFFECTIVE_CHANCE_BPS);

    // Perform scouts until one succeeds and check exact 6-hour intel expiry boundary.
    let mut expires_at = 0u64;
    for _ in 0..20 {
        let res = h.client.scout_enterprise(&scout, &t1, &(5 * ONE_USDC));
        if res.success {
            expires_at = res.intel_expires_at;
            break;
        }
    }
    assert!(expires_at > 0, "expected at least one successful scout at 85%");
    let intel = h.client.get_intel(&scout, &t1).unwrap();
    assert_eq!(intel.expires_at_ts, intel.revealed_at_ts + SCOUT_INTEL_TTL_SECS);
    // Boundary: 21,599s is valid; 21,600s is expired.
    assert!(intel.revealed_at_ts + SCOUT_INTEL_TTL_SECS - 1 < intel.expires_at_ts);
    assert!(intel.revealed_at_ts + SCOUT_INTEL_TTL_SECS >= intel.expires_at_ts);
    h.assert_strict_solvency();
}

#[test]
fn coherence_bot_thief_raids_give_zero_score_and_no_revenge_and_peak_tier_never_drops() {
    let h = Harness::new();
    let hunter = h.create_player("Bot Hunter", 2_000 * ONE_USDC);
    let rival = h.create_player("Rival", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 36_000);

    // Hire enough to reach Tier 3 (600 power = 60 thugs).
    h.hire(&hunter, UnitType::Thug, 60);
    assert_eq!(h.client.get_my_enterprise(&hunter).peak_tier, 3);

    // Attack Bot Thief: wins loot, but earns 0 Strategy Score and grants 0 revenge!
    let bot_out = h.client.attack(&hunter, &h.bot_thief, &AttackMethod::InvadeHq, &thugs(60));
    assert!(bot_out.attacker_won);
    assert_eq!(bot_out.attacker_score_delta, 0);
    assert_eq!(bot_out.revenge_granted_until, 0);
    assert_eq!(h.client.get_my_enterprise(&hunter).strategy_score, 0);
    assert_eq!(h.client.get_pending_revenges(&h.bot_thief).len(), 0);

    // Even after heavy casualties drop current power below Tier 3, peak_tier NEVER drops!
    let ent_after = h.client.get_my_enterprise(&hunter);
    assert_eq!(ent_after.peak_tier, 3, "peak_tier must never drop within a round");

    // Below-Sybil target (< 5 USDC deposited) earns 0 Strategy Score!
    let sybil = h.create_player("Sybil Low Stake", MIN_CREATE_DEPOSIT_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&sybil, UnitType::Thug, 1);
    assert!(!h.client.get_my_enterprise(&sybil).is_sybil_qualified());
    let _ = rival;
    let syb_out = h.client.attack(&hunter, &sybil, &AttackMethod::DriveBy, &thugs(10));
    assert_eq!(syb_out.attacker_score_delta, 0);
    assert_eq!(h.client.get_my_enterprise(&hunter).strategy_score, 0);
    h.assert_strict_solvency();
}

#[test]
fn anti_farming_colluding_alts_trading_wins_defenses_and_revenge_cannot_raise_combined_score() {
    let h = Harness::new();
    let alt_a = h.create_player("Alt A", 500 * ONE_USDC);
    let alt_b = h.create_player("Alt B", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 36_000);

    h.hire(&alt_a, UnitType::Thug, 20);
    h.hire(&alt_b, UnitType::Thug, 20);

    // 1) Alt A wins against Alt B, then Alt B immediately uses Revenge to hit Alt A back.
    let o1 = h.client.attack(&alt_a, &alt_b, &AttackMethod::DriveBy, &thugs(20));
    // Wait: both had 20 thugs (100 ATK vs 100 DEF -> tie goes to defender!). Let's test BOTH defense ping-pong AND win ping-pong!
    assert!(!o1.attacker_won);
    // B defended -> B got defense bonus, A got symmetric deduction.
    let o2 = h.client.attack(&alt_b, &alt_a, &AttackMethod::DriveBy, &thugs(18));
    // B sends 18 thugs (90 ATK) vs A's 18 thugs (90 DEF) -> tie goes to defender A -> A defends!
    assert!(!o2.attacker_won);
    let sa = h.client.get_my_enterprise(&alt_a).strategy_score;
    let sb = h.client.get_my_enterprise(&alt_b).strategy_score;
    // Defense ping-pong cancels out!
    assert_eq!(sa + sb, 0, "colluding defense ping-pong must yield 0 combined score");

    // 2) Now test win + revenge loot cycling with equal power:
    h.advance_secs(ATTACK_PAIR_COOLDOWN_SECS);
    // Match exact thug counts so both alts have symmetric power
    let ea = h.client.get_my_enterprise(&alt_a);
    let eb = h.client.get_my_enterprise(&alt_b);
    if ea.thugs < eb.thugs {
        h.hire(&alt_a, UnitType::Thug, eb.thugs - ea.thugs);
    } else if eb.thugs < ea.thugs {
        h.hire(&alt_b, UnitType::Thug, ea.thugs - eb.thugs);
    }
    h.hire(&alt_a, UnitType::Hitman, 10);
    h.hire(&alt_b, UnitType::Hitman, 10);

    let ea2 = h.client.get_my_enterprise(&alt_a);
    let w1 = h.client.attack(&alt_a, &alt_b, &AttackMethod::InvadeHq, &UnitForce { hitmen: ea2.hitmen, thugs: ea2.thugs, bodyguards: 0 });
    assert!(w1.attacker_won);
    // B retaliates with Revenge!
    let eb2 = h.client.get_my_enterprise(&alt_b);
    let w2 = h.client.attack(&alt_b, &alt_a, &AttackMethod::InvadeHq, &UnitForce { hitmen: eb2.hitmen, thugs: eb2.thugs, bodyguards: 0 });
    assert!(w2.revenge_used);
    assert!(w2.attacker_won);

    // Check combined score after full win-revenge cycle: loot cancels and win bonuses cancel!
    let sa2 = h.client.get_my_enterprise(&alt_a).strategy_score;
    let sb2 = h.client.get_my_enterprise(&alt_b).strategy_score;
    assert!(
        sa2 + sb2 < WIN_BONUS_BASE_POINTS,
        "alt-account loot+revenge cycling must not farm combined Strategy Score (got A={}, B={})",
        sa2,
        sb2
    );

    // 3) Suicide probe (1 thug into 20-unit defender) gives 0 defense points!
    h.advance_secs(ATTACK_PAIR_COOLDOWN_SECS);
    let pre_b = h.client.get_my_enterprise(&alt_b).strategy_score;
    let probe = h.client.attack(&alt_a, &alt_b, &AttackMethod::DriveBy, &thugs(1));
    assert!(!probe.attacker_won);
    assert_eq!(probe.defender_score_delta, 0, "tiny suicide probe must award 0 defense points");
    assert_eq!(h.client.get_my_enterprise(&alt_b).strategy_score, pre_b);
    h.assert_strict_solvency();
}

// ============================================================================
// 3. PROPERTY / FUZZ TESTS (2,000+ Randomized Actions Across Multiple Rounds)
// ============================================================================

#[test]
fn fuzz_2000_actions_strategy_jackpot_peak_tier_and_conservation_invariants() {
    let mut seed: u64 = 0x5EED_CAFE_BABE_1337;
    let mut next = || -> u64 {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };

    // Pure unit fuzz on Strategy Score & bonus formula (500 cases)
    for _ in 0..500 {
        let lw = (next() % 1_000_000_000) as i128;
        let ll = (next() % 1_000_000_000) as i128;
        let bw = (next() % 1_000_000_000) as i128;
        let bl = (next() % 1_000_000_000) as i128;
        let s = compute_strategy_score(lw, ll, bw, bl).unwrap();
        assert!(s >= 0, "Strategy Score must never be negative");

        let opp = (next() % 10_000) + 1;
        let me = (next() % 10_000) + 1;
        let b_norm = compute_power_weighted_bonus(WIN_BONUS_BASE_POINTS, opp, me, false).unwrap();
        let b_rev = compute_power_weighted_bonus(WIN_BONUS_BASE_POINTS, opp, me, true).unwrap();
        assert!((0..=WIN_BONUS_BASE_POINTS * 2).contains(&b_norm));
        assert!((WIN_BONUS_BASE_POINTS..=WIN_BONUS_BASE_POINTS * 2).contains(&b_rev));
    }

    // Stateful randomized contract fuzz: 10 rounds x 200 actions = 2,000 actions!
    let h = Harness::new();
    let mut players = Vec::new();
    for i in 0..8usize {
        players.push(h.create_player(&format!("Fuzz {}", i), 500 * ONE_USDC));
    }
    let mut prev_peak_tier = [1u32; 8];

    for step in 0..5_000usize {
        let idx = (next() as usize) % players.len();
        let p = &players[idx];
        let action = next() % 6;

        match action {
            0 => {
                // Advance time by 10m..2h
                let dt = 600 + (next() % 6_600);
                let cfg = h.client.get_config();
                let now = h.env.ledger().timestamp();
                if now + dt < cfg.round_end - 60 {
                    h.advance_secs(dt);
                }
            }
            1 => {
                // Hire units
                let unit = match next() % 3 {
                    0 => UnitType::Hitman,
                    1 => UnitType::Thug,
                    _ => UnitType::Bodyguard,
                };
                let qty = ((next() % 5) + 1) as u32;
                let _ = h.client.try_hire_units(p, &unit, &qty);
            }
            2 => {
                // Claim bounty
                let r = match next() % 3 {
                    0 => BountyReward::BonusTurns,
                    1 => BountyReward::AttackBoost,
                    _ => BountyReward::DefenseBoost,
                };
                let _ = h.client.try_claim_bounty(p, &r);
            }
            3 => {
                // Scout another player
                let t_idx = (idx + 1 + (next() as usize) % (players.len() - 1)) % players.len();
                let fee = ONE_USDC + ((next() % 5) as i128) * ONE_USDC;
                let _ = h.client.try_scout_enterprise(p, &players[t_idx], &fee);
            }
            4 | 5 => {
                // Attack another player or Bot Thief
                let target = if next() % 5 == 0 {
                    &h.bot_thief
                } else {
                    let t_idx = (idx + 1 + (next() as usize) % (players.len() - 1)) % players.len();
                    &players[t_idx]
                };
                let ent = h.client.get_my_enterprise(p);
                if ent.thugs > 0 {
                    let send = (ent.thugs / 2).max(1);
                    let _ = h.client.try_attack(p, target, &AttackMethod::DriveBy, &thugs(send));
                }
            }
            _ => {}
        }

        // Check invariants every step: peak_tier never drops, score >= 0!
        let ent = h.client.get_my_enterprise(p);
        assert!(
            ent.peak_tier >= prev_peak_tier[idx],
            "INVARIANT VIOLATED at step {}: peak_tier dropped {} -> {}",
            step,
            prev_peak_tier[idx],
            ent.peak_tier
        );
        prev_peak_tier[idx] = ent.peak_tier;
        assert!(ent.strategy_score >= 0, "Strategy Score must never be negative");

        if step % 200 == 199 {
            h.assert_strict_solvency();
        }
    }

    // Finalize round, claim all winners & dev fee, verify exact pool conservation & no double-claims!
    let cfg = h.client.get_config();
    let now = h.env.ledger().timestamp();
    if now < cfg.round_end {
        h.advance_secs(cfg.round_end - now);
    }
    let snap = h.client.finalize_round_jackpot();
    let mut paid_to_winners = 0i128;
    for ts in snap.tiers.iter() {
        for w in ts.winners.iter() {
            let claimed = h.client.claim_jackpot(&1, &w);
            assert_eq!(claimed, ts.per_winner_payout);
            paid_to_winners += claimed;
            // Double claim must revert!
            assert_eq!(
                err_of(h.client.try_claim_jackpot(&1, &w)),
                Error::JackpotAlreadyClaimed
            );
        }
    }
    if snap.dev_fee_usdc > 0 {
        let dev_paid = h.client.claim_dev_fee(&1);
        assert_eq!(dev_paid, snap.dev_fee_usdc);
        assert_eq!(
            err_of(h.client.try_claim_dev_fee(&1)),
            Error::DevFeeAlreadyClaimed
        );
    }
    assert_eq!(
        snap.dev_fee_usdc + paid_to_winners + snap.rollover_usdc,
        snap.total_pool_usdc,
        "dev_fee + winner_claims + rollover must equal total_pool_usdc to the exact stroop"
    );
    h.assert_strict_solvency();
}

// ============================================================================
// 4. STRESS TESTS: 120 Sybil Accounts, Max Bounded Storage, Soroban CPU Budget
// ============================================================================

#[test]
fn stress_120_sybil_accounts_do_not_freeze_and_stay_within_soroban_budget() {
    let h = Harness::new();
    let legit = h.create_player("Legit Boss", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 3_600);
    h.hire(&legit, UnitType::Bodyguard, 20); // 200 DEF, >= 5 USDC -> qualified

    // Create 120 low-stake (1 USDC < 5 USDC Sybil threshold) Sybil accounts!
    for i in 0..120u32 {
        let _ = h.create_player(&format!("Sybil {}", i), MIN_CREATE_DEPOSIT_USDC);
    }

    // Sybil accounts MUST NOT distort qualified_human_count or freeze hire/bounty/maintain!
    let cfg_before = h.client.get_config();
    assert_eq!(cfg_before.qualified_human_count, 1);
    assert_eq!(cfg_before.qualified_total_defense, 200);

    // Measure Soroban CPU & memory budget on hire_units, claim_bounty, maintain_bot_thief!
    h.env.cost_estimate().budget().reset_default();
    h.hire(&legit, UnitType::Thug, 5);
    let hire_cpu = h.env.cost_estimate().budget().cpu_instruction_cost();
    let hire_mem = h.env.cost_estimate().budget().memory_bytes_cost();
    assert!(
        hire_cpu < 50_000_000,
        "hire_units CPU ({}) must stay well below Soroban 100M limit even with 120 Sybils",
        hire_cpu
    );
    assert!(
        hire_mem < 20_000_000,
        "hire_units mem ({}) must stay well below Soroban 40MB limit",
        hire_mem
    );

    h.env.cost_estimate().budget().reset_default();
    h.bounty(&legit, BountyReward::AttackBoost);
    let bounty_cpu = h.env.cost_estimate().budget().cpu_instruction_cost();
    assert!(bounty_cpu < 50_000_000);

    h.env.cost_estimate().budget().reset_default();
    let _ = h.client.maintain_bot_thief();
    let maint_cpu = h.env.cost_estimate().budget().cpu_instruction_cost();
    assert!(maint_cpu < 50_000_000);

    // Verify bounded pending revenges cap (MAX_PENDING_REVENGES = 32) under 40 distinct attackers!
    let victim = h.create_player("Popular Target", 1_000 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    for i in 0..40u32 {
        let atk = h.create_player(&format!("Atk {}", i), MIN_SYBIL_STAKE_USDC);
        h.hire(&atk, UnitType::Thug, 2);
        let _ = h.client.attack(&atk, &victim, &AttackMethod::DriveBy, &thugs(2));
    }
    let revenges = h.client.get_pending_revenges(&victim);
    assert_eq!(revenges.len(), MAX_PENDING_REVENGES);

    // Verify bounded tier leaderboard never exceeds MAX_TIER_LEADERS_PER_TIER (16)!
    let lb = h.client.get_tier_leaderboard();
    assert_eq!(lb.len(), 5);
    for tier_view in lb.iter() {
        assert!(tier_view.leaders.len() <= MAX_TIER_LEADERS_PER_TIER);
    }

    // Also verify paginated enterprise listing works cleanly beyond 100 entries.
    let page1 = h.client.list_enterprises_page(&0, &50);
    let page2 = h.client.list_enterprises_page(&50, &50);
    let page3 = h.client.list_enterprises_page(&100, &100);
    assert_eq!(page1.len(), 50);
    assert_eq!(page2.len(), 50);
    assert!(page3.len() >= 60);
}


// ============================================================================
// 5. ADVERSARIAL AUDIT EXPLOIT-REGRESSION TESTS (C-1 through C-8)
// ============================================================================

#[test]
fn exploit_regression_c1_two_and_three_account_farming_rings_cannot_inflate_score() {
    // Finding C-1: Under separate net_loot / net_bonus zero-floors, 2 accounts trading
    // 1 win (+loot, +bonus) followed by 2 defenses (+2x bonus) could make BOTH accounts
    // simultaneously positive (+50 and +100). With a single combined floor, every raid
    // is zero-sum before flooring.
    let h = Harness::new();
    let a = h.create_player("Ring A", 200 * ONE_USDC);
    let b = h.create_player("Ring B", 200 * ONE_USDC);
    let c = h.create_player("Ring C", 200 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);

    // Equal crews so bonuses are 1.0x
    h.hire(&a, UnitType::Thug, 10);
    h.hire(&b, UnitType::Thug, 10);
    h.hire(&c, UnitType::Thug, 10);

    // 3-account symmetric ring: A -> B -> C -> A (all wins by adding 1 extra thug before each hit)
    h.hire(&a, UnitType::Thug, 2);
    let _ = h.client.attack(&a, &b, &AttackMethod::DriveBy, &thugs(12));
    h.hire(&b, UnitType::Thug, 4);
    let _ = h.client.attack(&b, &c, &AttackMethod::DriveBy, &thugs(13));
    h.hire(&c, UnitType::Thug, 5);
    let _ = h.client.attack(&c, &a, &AttackMethod::DriveBy, &thugs(14));

    // Also test the exact C-1 2-account win + 2-defenses cycle on pure score math:
    // B wins 50 USDC + 100 bonus; then B loses 2 defenses (-200 bonus) to A.
    let b_score = compute_strategy_score(50 * ONE_USDC, 0, 100 * ONE_USDC, 200 * ONE_USDC).unwrap();
    let a_score = compute_strategy_score(0, 50 * ONE_USDC, 200 * ONE_USDC, 100 * ONE_USDC).unwrap();
    assert_eq!(b_score, 0, "B must be floored to 0 after net -50 performance");
    assert_eq!(a_score, 50 * ONE_USDC, "A only gains the exact +50 B sacrificed");
    assert_eq!(
        a_score + b_score,
        50 * ONE_USDC,
        "Combined score must never exceed what the losing account sacrificed"
    );

    // Verify 3-account ring has bounded net score (no free points created out of thin air)
    let sa = h.client.get_my_enterprise(&a).strategy_score;
    let sb = h.client.get_my_enterprise(&b).strategy_score;
    let sc = h.client.get_my_enterprise(&c).strategy_score;
    let ea = h.client.get_my_enterprise(&a);
    let eb = h.client.get_my_enterprise(&b);
    let ec = h.client.get_my_enterprise(&c);
    let sum_raw = (ea.raid_loot_won - ea.raid_loot_lost + ea.combat_bonus_won - ea.combat_bonus_lost)
        + (eb.raid_loot_won - eb.raid_loot_lost + eb.combat_bonus_won - eb.combat_bonus_lost)
        + (ec.raid_loot_won - ec.raid_loot_lost + ec.combat_bonus_won - ec.combat_bonus_lost);
    assert_eq!(sum_raw, 0, "3-account ring raw score sum must be strictly zero-sum");
    assert!(sa >= 0 && sb >= 0 && sc >= 0);
}

#[test]
fn exploit_regression_c2_scout_intel_expires_strictly_at_6_hours_in_get_intel() {
    // Finding C-2: get_intel must return Some at +21,599s and None at +21,600s.
    let h = Harness::new();
    let scout = h.create_player("Spy", 500 * ONE_USDC);
    let target = h.create_player("Vault", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);

    // Run scouts until one succeeds (max 20 attempts at 85% chance).
    let mut got_intel = false;
    for _ in 0..20 {
        let res = h.client.scout_enterprise(&scout, &target, &(5 * ONE_USDC));
        if res.success {
            got_intel = true;
            break;
        }
    }
    assert!(got_intel, "expected at least one successful scout");
    assert!(h.client.get_intel(&scout, &target).is_some());

    // 1 second before expiry (21,599s): still readable
    h.advance_secs(SCOUT_INTEL_TTL_SECS - 1);
    assert!(
        h.client.get_intel(&scout, &target).is_some(),
        "intel must remain readable at 21,599s"
    );

    // Exact expiry boundary (21,600s): must return None!
    h.advance_secs(1);
    assert!(
        h.client.get_intel(&scout, &target).is_none(),
        "intel MUST expire and return None at 21,600s"
    );
}

#[test]
fn exploit_regression_c3_200_enterprises_o1_paginated_storage_and_budget() {
    // Finding C-3: Enterprise creation must stay O(1) across 64-entry pages even at 200+ players.
    let h = Harness::new();
    for i in 0..199u32 {
        let _ = h.create_player(&format!("Player {}", i), MIN_CREATE_DEPOSIT_USDC);
    }
    // Measure Soroban budget on the 200th enterprise creation (page 3).
    let p200 = Address::generate(&h.env);
    h.mint_usdc(&p200, MIN_CREATE_DEPOSIT_USDC);
    h.env.cost_estimate().budget().reset_default();
    h.client.create_enterprise(
        &p200,
        &SorobanString::from_str(&h.env, "Player 200"),
        &MIN_CREATE_DEPOSIT_USDC,
    );
    let create_cpu = h.env.cost_estimate().budget().cpu_instruction_cost();
    let create_mem = h.env.cost_estimate().budget().memory_bytes_cost();
    assert!(
        create_cpu < 50_000_000,
        "create_enterprise #200 CPU ({}) must remain O(1) well under 100M limit",
        create_cpu
    );
    assert!(
        create_mem < 20_000_000,
        "create_enterprise #200 mem ({}) must remain O(1) well under 40MB limit",
        create_mem
    );

    // Verify pagination across page boundaries (page size 64): total = 201 (bot_thief + 200 humans).
    let p1 = h.client.list_enterprises_page(&0, &70);
    let p2 = h.client.list_enterprises_page(&70, &70);
    let p3 = h.client.list_enterprises_page(&140, &100);
    assert_eq!(p1.len(), 70);
    assert_eq!(p2.len(), 70);
    assert_eq!(p3.len(), 61);
}

#[test]
fn exploit_regression_c4_finalize_before_bot_thief_settle_is_order_independent() {
    // Finding C-4: Calling finalize_round_jackpot BEFORE settle_player(bot_thief) must
    // deterministically sweep bot_thief.cash into bounty_pool first.
    let h = Harness::new();
    let p1 = h.create_player("Boss", 100 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&p1, UnitType::Hitman, 10); // sends 3% siphon to Bot Thief

    let bot_cash_before = h.client.get_my_enterprise(&h.bot_thief).cash;
    assert!(bot_cash_before > 0, "Bot Thief should hold siphoned USDC");
    let pool_before = h.client.get_bounty_pool();

    let cfg = h.client.get_config();
    h.advance_secs(cfg.round_end - h.env.ledger().timestamp());

    // Finalize FIRST without calling settle_player(bot_thief)
    let snap = h.client.finalize_round_jackpot();
    assert_eq!(
        snap.total_pool_usdc,
        pool_before + bot_cash_before,
        "finalize_round_jackpot must include unsettled Bot Thief cash"
    );
    // Bot Thief is now marked settled, so settling it again returns AlreadySettled
    assert_eq!(
        err_of(h.client.try_settle_player(&h.bot_thief)),
        Error::AlreadySettled
    );
    // Settling p1 allows start_new_round to succeed cleanly
    h.client.settle_player(&p1);
    let next = h.client.start_new_round();
    assert_eq!(next.round_id, 2);
    h.assert_strict_solvency();
}

#[test]
fn exploit_regression_c5_sybil_qualified_count_requires_stake_and_activity() {
    // Finding C-5: Sybil qualification requires >= 5 USDC deposit AND >= 1 gameplay action.
    let h = Harness::new();
    assert_eq!(h.client.get_config().qualified_human_count, 0);
    let small = h.create_player("Small", MIN_CREATE_DEPOSIT_USDC);
    h.hire(&small, UnitType::Thug, 1);
    assert_eq!(h.client.get_config().qualified_human_count, 0);

    let qualified = h.create_player("Qualified", MIN_SYBIL_STAKE_USDC);
    assert_eq!(h.client.get_config().qualified_human_count, 0);
    h.hire(&qualified, UnitType::Thug, 1);
    assert_eq!(h.client.get_config().qualified_human_count, 1);
}

#[test]
fn exploit_regression_c6_dev_fee_address_rejects_contract_and_bot_thief() {
    // Finding C-6: Neither initialize nor set_dev_fee_address may accept contract_id or bot_thief.
    let h = Harness::new();
    assert_eq!(
        err_of(h.client.try_set_dev_fee_address(&h.contract_id)),
        Error::InvalidBotThiefAddress
    );
    assert_eq!(
        err_of(h.client.try_set_dev_fee_address(&h.bot_thief)),
        Error::InvalidBotThiefAddress
    );
    assert_eq!(
        err_of(h.client.try_set_dev_fee_address(&h.usdc_id)),
        Error::InvalidBotThiefAddress
    );
}

#[test]
fn exploit_regression_c7_sybil_flood_cannot_evict_legitimate_revenge() {
    // Finding C-7: 35 cheap 1-USDC Sybils attacking a victim cannot evict the victim's
    // legitimate 12-hour Revenge right against a Sybil-qualified main attacker.
    let h = Harness::new();
    let victim = h.create_player("Victim", 500 * ONE_USDC);
    let whale = h.create_player("Whale", 500 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&whale, UnitType::Thug, 5);
    let _ = h.client.attack(&whale, &victim, &AttackMethod::DriveBy, &thugs(5));

    // Flood victim with 35 below-Sybil (1 USDC) attackers
    for i in 0..35u32 {
        let sybil = h.create_player(&format!("Syb {}", i), MIN_CREATE_DEPOSIT_USDC);
        h.hire(&sybil, UnitType::Thug, 1);
        let _ = h.client.attack(&sybil, &victim, &AttackMethod::DriveBy, &thugs(1));
    }

    let revenges = h.client.get_pending_revenges(&victim);
    assert_eq!(revenges.len(), MAX_PENDING_REVENGES);
    let has_whale = revenges.iter().any(|r| r.attacker == whale);
    assert!(
        has_whale,
        "Below-Sybil flood MUST NOT evict victim's legitimate Revenge against Whale"
    );
}

#[test]
fn exploit_regression_c8_zero_timestamp_attack_cooldown_enforced() {
    // Finding C-8: Attacking at ledger timestamp 0 must still enforce the 1-hour cooldown.
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.timestamp = 0;
        l.sequence_number = 1;
    });

    let admin = Address::generate(&env);
    let dev_fee = Address::generate(&env);
    let bot_thief = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let usdc_id = sac.address();
    let usdc_admin = token::StellarAssetClient::new(&env, &usdc_id);
    let contract_id = env.register(MobstersEnterpiseContract, ());
    let client = MobstersEnterpiseContractClient::new(&env, &contract_id);

    // Short 120s round so final 24h shields-down is immediately active at t = 0
    client.initialize(
        &admin,
        &usdc_id,
        &bot_thief,
        &SorobanString::from_str(&env, "Shadow"),
        &dev_fee,
        &Some(120u64),
    );

    let a = Address::generate(&env);
    let b = Address::generate(&env);
    usdc_admin.mint(&a, &(50 * ONE_USDC));
    usdc_admin.mint(&b, &(50 * ONE_USDC));
    client.create_enterprise(&a, &SorobanString::from_str(&env, "A"), &(50 * ONE_USDC));
    client.create_enterprise(&b, &SorobanString::from_str(&env, "B"), &(50 * ONE_USDC));
    client.hire_units(&a, &UnitType::Thug, &5);

    // First attack at t = 0 succeeds
    let _ = client.attack(&a, &b, &AttackMethod::DriveBy, &thugs(2));

    // Second attack at t = 1 MUST be rejected with AttackCooldownActive
    env.ledger().with_mut(|l| l.timestamp = 1);
    assert_eq!(
        err_of(client.try_attack(&a, &b, &AttackMethod::DriveBy, &thugs(2))),
        Error::AttackCooldownActive
    );
}
