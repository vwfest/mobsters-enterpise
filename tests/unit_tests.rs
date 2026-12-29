mod common;

use common::Harness;
use mobsters_enterpise::types::{
    AttackMethod, BountyReward, IntelSource, UnitForce, UnitType, BOT_THIEF_MIN_BODYGUARDS,
    BOT_THIEF_MIN_THUGS, DEFAULT_BOUNTY_USDC_COST, DEFAULT_HIRE_USDC_COST, DEFAULT_MIN_SCOUT_FEE,
    MAX_TURNS, ONE_USDC, PROTECTION_DURATION_SECS, ROUND_DURATION_SECS, STARTING_TURNS,
    TURNS_PER_CYCLE, TURN_CYCLE_SECS,
};
use soroban_sdk::String;

#[test]
fn test_initialize_round_and_disguised_bot_thief() {
    let h = Harness::new();
    let cfg = h.client.get_config();

    assert_eq!(cfg.round_id, 1);
    assert_eq!(cfg.round_end - cfg.round_start, ROUND_DURATION_SECS);
    assert_eq!(cfg.active_enterprises, 1); // Bot Thief spawned automatically
    assert_eq!(cfg.bounty_pool, 0);

    // Bot Thief appears in normal enterprise listings disguised as a regular syndicate
    let list = h.client.list_enterprises();
    assert_eq!(list.len(), 1);
    let pub_bot = list.get(0).unwrap();
    assert_eq!(pub_bot.owner, h.bot_thief);
    assert_eq!(pub_bot.name, String::from_str(&h.env, "Velvet Syndicate"));

    // Bot Thief starts with minimum floor garrison: 8 Bodyguards + 6 Thugs (110 defense)
    let bot_full = h.client.get_my_enterprise(&h.bot_thief);
    assert_eq!(bot_full.bodyguards, BOT_THIEF_MIN_BODYGUARDS);
    assert_eq!(bot_full.thugs, BOT_THIEF_MIN_THUGS);
    assert_eq!(bot_full.hitmen, 0);
    assert_eq!(bot_full.cash, 0);

    h.assert_strict_solvency();
}

#[test]
fn test_deposit_lock_and_withdraw_real_usdc() {
    let h = Harness::new();
    let alice = h.create_player("Crimson Cartel", 100 * ONE_USDC);

    // Deposit additional 50 USDC
    h.mint_usdc(&alice, 50 * ONE_USDC);
    let new_cash = h.client.deposit_cash(&alice, &(50 * ONE_USDC));
    assert_eq!(new_cash, 150 * ONE_USDC);

    // Lock 60 USDC until round settlement
    let locked = h.client.lock_cash(&alice, &(60 * ONE_USDC));
    assert_eq!(locked, 60 * ONE_USDC);

    // Withdraw full unlocked 90 USDC immediately
    let rem = h.client.withdraw_cash(&alice, &(90 * ONE_USDC));
    assert_eq!(rem, 60 * ONE_USDC);
    assert_eq!(h.token().balance(&alice), 90 * ONE_USDC);

    h.assert_strict_solvency();
}

#[test]
fn test_turn_regeneration_25_per_10_min_and_10_hour_cap() {
    let h = Harness::new();
    let alice = h.create_player("Clockwork Mob", 50 * ONE_USDC);

    // Starts with 25 turns (1 cycle)
    assert_eq!(h.client.preview_turns(&alice), STARTING_TURNS);

    // 599 seconds: no new cycle yet
    h.advance_secs(TURN_CYCLE_SECS - 1);
    assert_eq!(h.client.preview_turns(&alice), 25);

    // +1 second (exact 600s): +25 turns = 50 turns
    h.advance_secs(1);
    assert_eq!(h.client.preview_turns(&alice), 25 + TURNS_PER_CYCLE);

    // Advance 9 minutes 30 seconds (570s), hire 1 Thug (1 turn) -> triggers accrual with remainder preserved
    h.advance_secs(570);
    let ent = h.hire(&alice, UnitType::Thug, 1);
    assert_eq!(ent.turns, 49);

    // Advance 30 more seconds (total 600s since last cycle) -> +25 turns = 74 turns
    h.advance_secs(30);
    assert_eq!(h.client.preview_turns(&alice), 74);

    // Advance 10 full hours (36,000s = 60 cycles = +1,500 turns) -> capped at MAX_TURNS (1,500)
    h.advance_secs(36_000);
    assert_eq!(h.client.preview_turns(&alice), MAX_TURNS);

    // Advance another 10 hours (20 hours total) -> stays strictly capped at 1,500
    h.advance_secs(36_000);
    assert_eq!(h.client.preview_turns(&alice), MAX_TURNS);

    h.assert_strict_solvency();
}

#[test]
fn test_hiring_all_unit_types_and_3pct_bot_thief_siphon() {
    let h = Harness::new();
    let alice = h.create_player("Iron Syndicate", 100 * ONE_USDC);

    // Alice has 25 turns: hire 5 Hitmen (10t), 5 Thugs (5t), 5 Bodyguards (10t) = 25t total
    h.hire(&alice, UnitType::Hitman, 5);
    h.hire(&alice, UnitType::Thug, 5);
    let ent = h.hire(&alice, UnitType::Bodyguard, 5);

    assert_eq!(ent.hitmen, 5);
    assert_eq!(ent.thugs, 5);
    assert_eq!(ent.bodyguards, 5);
    assert_eq!(ent.turns, 0);

    // Total spend = 15 units * 0.10 USDC = 1.50 USDC (15_000_000 stroops)
    let total_spend = 15 * DEFAULT_HIRE_USDC_COST;
    let expected_siphon = total_spend * 3 / 100; // 3% = 450_000 stroops
    let expected_pool = total_spend - expected_siphon; // 97% = 14_550_000 stroops

    assert_eq!(ent.cash, 100 * ONE_USDC - total_spend);
    let bot = h.client.get_my_enterprise(&h.bot_thief);
    assert_eq!(bot.cash, expected_siphon);
    assert_eq!(h.client.get_bounty_pool(), expected_pool);

    h.assert_strict_solvency();
}

#[test]
fn test_bounties_bonus_turns_and_usdc_rewards() {
    let h = Harness::new();
    h.fund_bounty(20 * ONE_USDC);
    let alice = h.create_player("Bounty Crew", 50 * ONE_USDC);

    // Claim BonusTurns bounty (costs 2 turns + 0.20 USDC -> queues +3 turns for next cycle)
    let ent1 = h.bounty(&alice, BountyReward::BonusTurns);
    assert_eq!(ent1.turns, 23);
    assert_eq!(ent1.pending_bonus_turns, 3);

    // Advance 10 minutes: receives 25 base + 3 bonus = 28 turns -> total 51
    h.advance_secs(TURN_CYCLE_SECS);
    assert_eq!(h.client.preview_turns(&alice), 51);

    // Claim USDC bounty (costs 2 turns + 0.20 USDC -> +2.00 USDC credited immediately)
    let ent2 = h.bounty(&alice, BountyReward::Usdc);
    assert_eq!(ent2.turns, 49);
    assert_eq!(ent2.pending_bonus_turns, 0);
    assert_eq!(
        ent2.cash,
        50 * ONE_USDC - 2 * DEFAULT_BOUNTY_USDC_COST + 2 * ONE_USDC
    );

    // Bot Thief received 3% of both bounty spends
    let bot = h.client.get_my_enterprise(&h.bot_thief);
    let expected_siphon = 2 * (DEFAULT_BOUNTY_USDC_COST * 3 / 100);
    assert_eq!(bot.cash, expected_siphon);

    h.assert_strict_solvency();
}

#[test]
fn test_three_attack_methods_loot_and_casualties() {
    let h = Harness::new();
    let alice = h.create_player("Vipers", 200 * ONE_USDC);
    let bob = h.create_player("Ravens", 200 * ONE_USDC);

    // Give both enterprises time to build turns and expire 24h protection
    h.advance_secs(PROTECTION_DURATION_SECS + 3600);

    // Alice hires 20 Bodyguards, 20 Thugs, 20 Hitmen
    h.hire(&alice, UnitType::Bodyguard, 20);
    h.hire(&alice, UnitType::Thug, 20);
    h.hire(&alice, UnitType::Hitman, 20);

    // Bob hires 10 Thugs (defense = 50)
    h.hire(&bob, UnitType::Thug, 10);
    let bob_before = h.client.get_my_enterprise(&bob);

    // 1) Drive-by (Thugs only): 20 Thugs (ATK 100) vs 10 Thugs (DEF 50) -> 6% loot, 10% atk loss, 5% def loss
    let out_db = h.client.attack(
        &alice,
        &bob,
        &AttackMethod::DriveBy,
        &UnitForce {
            hitmen: 0,
            thugs: 20,
            bodyguards: 0,
        },
    );
    assert!(out_db.attacker_won);
    assert_eq!(out_db.attack_power, 100);
    assert_eq!(out_db.cash_stolen, bob_before.cash * 6 / 100);
    assert_eq!(out_db.attacker_losses.thugs, 2); // 10% of 20
    assert_eq!(out_db.defender_losses.thugs, 1); // ceil(10 * 5 / 100) = 1

    // 2) Hack (Bodyguards only): 20 Bodyguards (ATK 40) vs 9 Thugs (DEF 45) -> Defender holds!
    let out_hack_lose = h.client.attack(
        &alice,
        &bob,
        &AttackMethod::Hack,
        &UnitForce {
            hitmen: 0,
            thugs: 0,
            bodyguards: 20,
        },
    );
    assert!(!out_hack_lose.attacker_won);
    assert_eq!(out_hack_lose.cash_stolen, 0);
    assert_eq!(out_hack_lose.attacker_losses.bodyguards, 4); // 20% of 20
    assert_eq!(out_hack_lose.defender_losses.thugs, 1); // ceil(9 * 10 / 100) = 1
    // Fog-of-war: failed attack does NOT reveal defender state
    assert!(out_hack_lose.revealed_defense_power.is_none());
    assert!(out_hack_lose.revealed_defender_cash.is_none());

    // Hire 10 more Bodyguards so Alice has 26 Bodyguards (ATK 52) vs Bob's 8 Thugs (DEF 40) -> Hack wins!
    h.hire(&alice, UnitType::Bodyguard, 10);
    let bob_pre_hack = h.client.get_my_enterprise(&bob);
    let out_hack_win = h.client.attack(
        &alice,
        &bob,
        &AttackMethod::Hack,
        &UnitForce {
            hitmen: 0,
            thugs: 0,
            bodyguards: 25,
        },
    );
    assert!(out_hack_win.attacker_won);
    assert_eq!(out_hack_win.cash_stolen, bob_pre_hack.cash * 8 / 100);
    assert_eq!(out_hack_win.attacker_losses.bodyguards, 5); // 20% of 25

    // 3) Invade HQ (any mix): 20 Hitmen + 10 Thugs (ATK 250) vs Bob -> 15% loot, 35% atk loss, 25% def loss
    let bob_pre_inv = h.client.get_my_enterprise(&bob);
    let out_inv = h.client.attack(
        &alice,
        &bob,
        &AttackMethod::InvadeHq,
        &UnitForce {
            hitmen: 20,
            thugs: 10,
            bodyguards: 0,
        },
    );
    assert!(out_inv.attacker_won);
    assert_eq!(out_inv.cash_stolen, bob_pre_inv.cash * 15 / 100);
    assert_eq!(out_inv.attacker_losses.hitmen, 7); // 35% of 20
    assert_eq!(out_inv.attacker_losses.thugs, 4); // ceil(10 * 35 / 100) = 4
    assert!(out_inv.revealed_defense_power.is_some());
    assert!(out_inv.revealed_defender_cash.is_some());

    h.assert_strict_solvency();
}

#[test]
fn test_protection_forfeit_when_attacker_strikes_early() {
    let h = Harness::new();
    let bob = h.create_player("Old Guard", 100 * ONE_USDC);

    // Expire Bob's 24h protection
    h.advance_secs(PROTECTION_DURATION_SECS + 60);

    // Alice joins fresh (has 24h protection) and immediately attacks Bob
    let alice = h.create_player("Rookie Shark", 100 * ONE_USDC);
    h.hire(&alice, UnitType::Hitman, 5);

    let alice_before = h.client.get_my_enterprise(&alice);
    assert!(alice_before.protection_until > h.env.ledger().timestamp());

    let out = h.client.attack(
        &alice,
        &bob,
        &AttackMethod::InvadeHq,
        &UnitForce {
            hitmen: 5,
            thugs: 0,
            bodyguards: 0,
        },
    );
    assert!(out.protection_forfeited);

    let alice_after = h.client.get_my_enterprise(&alice);
    assert_eq!(alice_after.protection_until, 0);

    // Bob can now immediately counter-attack Alice!
    h.hire(&bob, UnitType::Hitman, 5);
    let counter = h.client.attack(
        &bob,
        &alice,
        &AttackMethod::InvadeHq,
        &UnitForce {
            hitmen: 5,
            thugs: 0,
            bodyguards: 0,
        },
    );
    assert!(counter.attacker_won);

    h.assert_strict_solvency();
}

#[test]
fn test_bot_thief_scaling_gradual_rebuild_and_wipeout_jackpot() {
    let h = Harness::new();
    let whale = h.create_player("Whale Boss", 5_000 * ONE_USDC);
    let hunter = h.create_player("Jackpot Hunter", 5_000 * ONE_USDC);

    // Advance past 24h protection and accrue full 1,500 turns
    h.advance_secs(PROTECTION_DURATION_SECS + 36_000);

    // Whale builds huge defense: 100 Bodyguards (1,000 defense power)
    // Average active human player defense = (1000 + 0) / 2 = 500 -> 40% target = 200 defense (> 110 floor!)
    h.hire(&whale, UnitType::Bodyguard, 100);
    // Hunter hires 200 Hitmen (2,000 attack power) to crush the Bot Thief
    h.hire(&hunter, UnitType::Hitman, 200);

    // Both hires siphoned 3% into Bot Thief; check Bot Thief grew cash & started scaling defense
    let bot_mid = h.client.get_my_enterprise(&h.bot_thief);
    assert!(bot_mid.cash > 0, "Bot Thief must accumulate 3% siphon cash");
    assert!(
        bot_mid.bodyguards >= BOT_THIEF_MIN_BODYGUARDS,
        "Bot Thief must maintain at least floor garrison"
    );

    // First attack on Bot Thief: partial loss (units remain > 0) -> normal 15% loot ONLY, NO jackpot
    let out1 = h.client.attack(
        &hunter,
        &h.bot_thief,
        &AttackMethod::InvadeHq,
        &UnitForce {
            hitmen: 40,
            thugs: 0,
            bodyguards: 0,
        },
    );
    assert!(out1.attacker_won);
    assert!(out1.cash_stolen > 0);
    assert_eq!(out1.jackpot_payout, 0, "partial loss must NOT trigger jackpot");

    let bot_after_1 = h.client.get_my_enterprise(&h.bot_thief);
    assert!(bot_after_1.total_units() > 0);
    assert!(bot_after_1.cash > 0);

    // Repeatedly Invade HQ until Bot Thief defending units hit exactly 0 -> triggers full jackpot!
    let mut jackpot_won: i128 = 0;

    for _ in 0..30 {
        let b = h.client.get_my_enterprise(&h.bot_thief);
        if b.total_units() == 0 {
            break;
        }
        let h_ent = h.client.get_my_enterprise(&hunter);
        if h_ent.hitmen < 30 {
            h.advance_secs(3600);
            h.hire(&hunter, UnitType::Hitman, 50);
        }
        let hunter_before_final = h.client.get_my_enterprise(&hunter).cash;
        let bot_cash_before_final = h.client.get_my_enterprise(&h.bot_thief).cash;

        let out = h.client.attack(
            &hunter,
            &h.bot_thief,
            &AttackMethod::InvadeHq,
            &UnitForce {
                hitmen: 25,
                thugs: 0,
                bodyguards: 0,
            },
        );
        if out.jackpot_payout > 0 {
            jackpot_won = out.jackpot_payout;
            assert_eq!(
                out.cash_stolen + out.jackpot_payout,
                bot_cash_before_final,
                "normal loot + bonus jackpot must equal 100% of Bot Thief cash"
            );
            assert_eq!(
                h.client.get_my_enterprise(&hunter).cash,
                hunter_before_final + bot_cash_before_final
            );
            break;
        }
    }

    assert!(jackpot_won > 0, "must have triggered Bot Thief wipeout jackpot");
    let bot_wiped = h.client.get_my_enterprise(&h.bot_thief);
    assert_eq!(bot_wiped.total_units(), 0);
    assert_eq!(bot_wiped.cash, 0, "Bot Thief cash must reset to 0 after jackpot");

    // New player spend feeds 3% siphon -> Bot Thief gradually rebuilds defense (max 2 units/tick)
    h.advance_secs(3600);
    h.hire(&whale, UnitType::Thug, 20);
    let bot_rebuilding = h.client.get_my_enterprise(&h.bot_thief);
    assert!(
        bot_rebuilding.total_units() > 0 && bot_rebuilding.total_units() <= 2,
        "Bot Thief must rebuild gradually (1..=2 units per tick), got {}",
        bot_rebuilding.total_units()
    );
    assert!(bot_rebuilding.cash > 0, "Bot Thief pot begins refilling");

    h.assert_strict_solvency();
}

#[test]
fn test_scout_fog_of_war_success_failure_and_chance_scaling() {
    let h = Harness::new();
    let alice = h.create_player("Shadow Eyes", 500 * ONE_USDC);
    let bob = h.create_player("Hidden Vault", 300 * ONE_USDC);

    // 1) Hidden by default: public views do not expose cash or defense; get_intel returns None
    let pub_bob = h.client.get_public_enterprise(&bob);
    assert_eq!(pub_bob.owner, bob);
    assert!(h.client.get_intel(&alice, &bob).is_none());

    // 2) Fee-scaled success chance formula: 35% at 0.50 USDC -> linear -> 85% cap at 5.00+ USDC
    assert_eq!(
        h.client.calculate_scout_chance_bps(&DEFAULT_MIN_SCOUT_FEE),
        3_500
    );
    assert_eq!(
        h.client.calculate_scout_chance_bps(&(5 * ONE_USDC)),
        8_500
    );
    assert_eq!(
        h.client.calculate_scout_chance_bps(&(50 * ONE_USDC)),
        8_500
    );
    let mid_chance = h.client.calculate_scout_chance_bps(&(2 * ONE_USDC));
    assert!(mid_chance > 3_500 && mid_chance < 8_500);

    // Bob hires 4 Bodyguards (40 defense) while BOTH Alice and Bob are still under 24h protection
    h.hire(&bob, UnitType::Bodyguard, 4);

    // 3) Run scouts across different nonces until we verify BOTH success AND failure paths!
    let mut saw_success = false;
    let mut saw_failure = false;

    for _ in 0..40 {
        if saw_success && saw_failure {
            break;
        }
        let alice_before = h.client.get_my_enterprise(&alice);
        let bob_before = h.client.get_my_enterprise(&bob);
        let pool_before = h.client.get_bounty_pool();

        let fee = ONE_USDC; // 1.00 USDC -> ~40.55% success chance (mix of successes and failures)
        let res = h.client.scout_enterprise(&alice, &bob, &fee);

        let alice_after = h.client.get_my_enterprise(&alice);
        let bob_after = h.client.get_my_enterprise(&bob);
        let pool_after = h.client.get_bounty_pool();

        // Scouting NEVER consumes turns and NEVER lifts 24h protection!
        assert_eq!(alice_after.turns, alice_before.turns);
        assert_eq!(alice_after.protection_until, alice_before.protection_until);
        assert!(alice_after.protection_until > h.env.ledger().timestamp());
        assert_eq!(alice_after.cash, alice_before.cash - fee);

        if res.success {
            saw_success = true;
            assert_eq!(res.revealed_defense_power, Some(40));
            assert_eq!(res.revealed_cash, Some(bob_before.cash));
            assert_eq!(bob_after.cash, bob_before.cash);
            assert_eq!(pool_after, pool_before + fee);

            let intel = h.client.get_intel(&alice, &bob).unwrap();
            assert_eq!(intel.defense_power, 40);
            assert_eq!(intel.cash, bob_before.cash);
            assert_eq!(intel.source, IntelSource::Scout);
        } else {
            saw_failure = true;
            assert!(res.revealed_defense_power.is_none());
            assert!(res.revealed_cash.is_none());
            // Failure transfers 100% of scout fee directly to target!
            assert_eq!(bob_after.cash, bob_before.cash + fee);
            assert_eq!(pool_after, pool_before);
        }

        h.assert_strict_solvency();
    }

    assert!(saw_success, "expected at least one successful scout");
    assert!(saw_failure, "expected at least one failed scout");
}

#[test]
fn test_72h_round_settlement_and_new_round_lifecycle() {
    let h = Harness::new();
    let alice = h.create_player("North Boss", 100 * ONE_USDC);
    let bob = h.create_player("South Boss", 150 * ONE_USDC);

    // Alice locks 40 USDC until round end
    h.client.lock_cash(&alice, &(40 * ONE_USDC));

    // Advance exactly 72 hours -> round ends
    h.advance_secs(ROUND_DURATION_SECS);

    // Settle all enterprises (Alice, Bob, and Bot Thief)
    let alice_payout = h.client.settle_player(&alice);
    let bob_payout = h.client.settle_player(&bob);
    let _bot_payout = h.client.settle_player(&h.bot_thief);

    assert_eq!(alice_payout, 100 * ONE_USDC);
    assert_eq!(bob_payout, 150 * ONE_USDC);
    assert_eq!(h.token().balance(&alice), 100 * ONE_USDC);
    assert_eq!(h.token().balance(&bob), 150 * ONE_USDC);

    // Start Round 2
    let r2 = h.client.start_new_round();
    assert_eq!(r2.round_id, 2);
    assert_eq!(r2.round_end - r2.round_start, ROUND_DURATION_SECS);
    assert_eq!(r2.active_enterprises, 1); // Fresh Bot Thief spawned for Round 2

    // Alice can create a fresh enterprise in Round 2 with new 24h protection
    h.client
        .create_enterprise(&alice, &String::from_str(&h.env, "North Boss II"), &(50 * ONE_USDC));
    let alice_r2 = h.client.get_my_enterprise(&alice);
    assert_eq!(alice_r2.round_id, 2);
    assert_eq!(alice_r2.cash, 50 * ONE_USDC);

    h.assert_strict_solvency();
}
