mod common;

use common::Harness;
use mobsters_enterpise::errors::Error;
use mobsters_enterpise::types::{
    AttackMethod, BountyReward, UnitForce, UnitType, DEFAULT_MIN_SCOUT_FEE, DEFAULT_BOUNTY_USDC_COST, ONE_USDC,
    PROTECTION_DURATION_SECS, ROUND_DURATION_SECS,
};
use mobsters_enterpise::{MobstersEnterpiseContract, MobstersEnterpiseContractClient};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Env, String};

#[test]
fn test_double_initialize_rejected() {
    let h = Harness::new();
    let err = h
        .client
        .try_initialize(
            &h.admin,
            &h.usdc_id,
            &h.bot_thief,
            &String::from_str(&h.env, "Dup"),
            &h.dev_fee,
            &None,
        )
        .unwrap_err()
        .unwrap();
    assert_eq!(err, Error::AlreadyInitialized);
}

#[test]
#[should_panic]
fn test_unauthorized_call_rejected_without_auth() {
    // Do NOT call mock_all_auths(): verify require_auth() actually enforces signatures!
    let env = Env::default();
    let admin = Address::generate(&env);
    let bot = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(token_admin).address();
    let cid = env.register(MobstersEnterpiseContract, ());
    let client = MobstersEnterpiseContractClient::new(&env, &cid);

    // Must panic with HostError(Auth, InvalidAction) because admin did not authorize
    let dev = Address::generate(&env);
    client.initialize(&admin, &usdc, &bot, &String::from_str(&env, "Syndicate"), &dev, &None);
}

#[test]
fn test_invalid_amounts_and_over_withdrawals_rejected() {
    let h = Harness::new();
    let alice = h.create_player("Strict Cash", 50 * ONE_USDC);

    // Zero and negative deposits/withdrawals/locks/hires rejected
    assert_eq!(
        h.client
            .try_deposit_cash(&alice, &0)
            .unwrap_err()
            .unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        h.client
            .try_deposit_cash(&alice, &-100)
            .unwrap_err()
            .unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        h.client
            .try_withdraw_cash(&alice, &0)
            .unwrap_err()
            .unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        h.client.try_lock_cash(&alice, &0).unwrap_err().unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        h.client
            .try_hire_units(&alice, &UnitType::Thug, &0)
            .unwrap_err()
            .unwrap(),
        Error::InvalidAmount
    );
    assert_eq!(
        h.client
            .try_fund_bounty_pool(&alice, &0)
            .unwrap_err()
            .unwrap(),
        Error::InvalidAmount
    );

    // Lock 30 USDC -> only 20 USDC unlocked; attempting to withdraw 21 USDC fails
    h.client.lock_cash(&alice, &(30 * ONE_USDC));
    assert_eq!(
        h.client
            .try_withdraw_cash(&alice, &(21 * ONE_USDC))
            .unwrap_err()
            .unwrap(),
        Error::InsufficientUnlockedCash
    );
    assert_eq!(
        h.client
            .try_lock_cash(&alice, &(21 * ONE_USDC))
            .unwrap_err()
            .unwrap(),
        Error::InsufficientUnlockedCash
    );

    h.assert_strict_solvency();
}

#[test]
fn test_bounty_pool_insolvency_never_drains_player_deposits() {
    let h = Harness::new();
    // Alice deposits 1,000 USDC, but bounty_pool starts at 0 USDC!
    let alice = h.create_player("Safe Deposits", 1_000 * ONE_USDC);

    // Bounties pay perks, never USDC: even with an empty pool the claim succeeds and
    // Alice only pays the 0.50 USDC mission fee (97% of which funds the pool).
    let ent = h.bounty(&alice, BountyReward::AttackBoost);
    assert_eq!(ent.cash, 1_000 * ONE_USDC - DEFAULT_BOUNTY_USDC_COST);
    assert_eq!(ent.turns, 23);
    assert_eq!(
        h.client.get_bounty_pool(),
        DEFAULT_BOUNTY_USDC_COST - DEFAULT_BOUNTY_USDC_COST * 3 / 100
    );

    h.assert_strict_solvency();
}

#[test]
fn test_exact_24h_protection_and_72h_round_boundaries() {
    let h = Harness::new();
    let alice = h.create_player("Attacker", 100 * ONE_USDC);
    let bob = h.create_player("Defender", 100 * ONE_USDC);
    h.hire(&alice, UnitType::Hitman, 5);

    // 1 second before 24h protection expires: attack MUST fail
    h.advance_secs(PROTECTION_DURATION_SECS - 1);
    let err = h
        .client
        .try_attack(
            &alice,
            &bob,
            &AttackMethod::InvadeHq,
            &UnitForce {
                hitmen: 5,
                thugs: 0,
                bodyguards: 0,
            },
        )
        .unwrap_err()
        .unwrap();
    assert_eq!(err, Error::TargetProtected);

    // Exact 24h mark: attack succeeds
    h.advance_secs(1);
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
    assert!(out.attacker_won);

    // Advance to 1 second before 72h round end -> still active; settlement must fail
    h.advance_secs(ROUND_DURATION_SECS - PROTECTION_DURATION_SECS - 1);
    assert_eq!(
        h.client.try_settle_player(&alice).unwrap_err().unwrap(),
        Error::RoundStillActive
    );

    // Advance 1 second -> exact 72h mark -> gameplay stops, settlement opens
    h.advance_secs(1);
    assert_eq!(
        h.client
            .try_hire_units(&alice, &UnitType::Thug, &1)
            .unwrap_err()
            .unwrap(),
        Error::RoundEnded
    );
    assert_eq!(
        h.client
            .try_scout_enterprise(&alice, &bob, &DEFAULT_MIN_SCOUT_FEE)
            .unwrap_err()
            .unwrap(),
        Error::RoundEnded
    );

    // Cannot start new round while unsettled enterprises remain
    assert_eq!(
        h.client.try_start_new_round().unwrap_err().unwrap(),
        Error::UnsettledEnterprisesRemain
    );

    // Double settlement rejected
    h.client.settle_player(&alice);
    assert_eq!(
        h.client.try_settle_player(&alice).unwrap_err().unwrap(),
        Error::AlreadySettled
    );

    h.assert_strict_solvency();
}

#[test]
fn test_attack_unit_mix_self_attack_and_bot_thief_cannot_attack() {
    let h = Harness::new();
    let alice = h.create_player("Mix Tester", 100 * ONE_USDC);
    let bob = h.create_player("Target", 100 * ONE_USDC);
    h.advance_secs(PROTECTION_DURATION_SECS + 3600);

    h.hire(&alice, UnitType::Hitman, 5);
    h.hire(&alice, UnitType::Thug, 5);
    h.hire(&alice, UnitType::Bodyguard, 5);

    // Self-attack rejected
    assert_eq!(
        h.client
            .try_attack(
                &alice,
                &alice,
                &AttackMethod::InvadeHq,
                &UnitForce {
                    hitmen: 1,
                    thugs: 0,
                    bodyguards: 0
                }
            )
            .unwrap_err()
            .unwrap(),
        Error::SelfAttackNotAllowed
    );

    // Bot Thief NEVER initiates attacks
    assert_eq!(
        h.client
            .try_attack(
                &h.bot_thief,
                &bob,
                &AttackMethod::InvadeHq,
                &UnitForce {
                    hitmen: 0,
                    thugs: 1,
                    bodyguards: 0
                }
            )
            .unwrap_err()
            .unwrap(),
        Error::BotThiefCannotAttack
    );

    // Zero units rejected
    assert_eq!(
        h.client
            .try_attack(
                &alice,
                &bob,
                &AttackMethod::InvadeHq,
                &UnitForce::default()
            )
            .unwrap_err()
            .unwrap(),
        Error::NoUnitsSent
    );

    // Hack requires Bodyguards ONLY (sending Thugs or Hitmen fails)
    assert_eq!(
        h.client
            .try_attack(
                &alice,
                &bob,
                &AttackMethod::Hack,
                &UnitForce {
                    hitmen: 1,
                    thugs: 0,
                    bodyguards: 2
                }
            )
            .unwrap_err()
            .unwrap(),
        Error::InvalidUnitMix
    );

    // Drive-by requires Thugs ONLY (sending Bodyguards or Hitmen fails)
    assert_eq!(
        h.client
            .try_attack(
                &alice,
                &bob,
                &AttackMethod::DriveBy,
                &UnitForce {
                    hitmen: 0,
                    thugs: 2,
                    bodyguards: 1
                }
            )
            .unwrap_err()
            .unwrap(),
        Error::InvalidUnitMix
    );

    // Sending more units than owned fails
    assert_eq!(
        h.client
            .try_attack(
                &alice,
                &bob,
                &AttackMethod::InvadeHq,
                &UnitForce {
                    hitmen: 99,
                    thugs: 0,
                    bodyguards: 0
                }
            )
            .unwrap_err()
            .unwrap(),
        Error::InsufficientUnits
    );

    h.assert_strict_solvency();
}

#[test]
fn test_scout_edge_cases_and_self_scout_rejected() {
    let h = Harness::new();
    let alice = h.create_player("Scout A", 10 * ONE_USDC);
    let bob = h.create_player("Scout B", 10 * ONE_USDC);

    // Self-scout rejected
    assert_eq!(
        h.client
            .try_scout_enterprise(&alice, &alice, &DEFAULT_MIN_SCOUT_FEE)
            .unwrap_err()
            .unwrap(),
        Error::SelfScoutNotAllowed
    );

    // Fee below minimum rejected
    assert_eq!(
        h.client
            .try_scout_enterprise(&alice, &bob, &(DEFAULT_MIN_SCOUT_FEE - 1))
            .unwrap_err()
            .unwrap(),
        Error::ScoutFeeTooLow
    );

    // Insufficient unlocked cash rejected
    h.client.lock_cash(&alice, &(10 * ONE_USDC));
    assert_eq!(
        h.client
            .try_scout_enterprise(&alice, &bob, &DEFAULT_MIN_SCOUT_FEE)
            .unwrap_err()
            .unwrap(),
        Error::InsufficientUnlockedCash
    );

    h.assert_strict_solvency();
}

#[test]
fn test_dust_1_stroop_balance_and_extreme_timestamp_jump() {
    let h = Harness::new();
    let alice = h.create_player("Dust Raider", 10 * ONE_USDC);
    // Bob deposits literally 1 stroop (0.0000001 USDC)
    let bob = h.create_player("One Stroop", ONE_USDC);
    h.client.withdraw_cash(&bob, &(ONE_USDC - 1));

    h.advance_secs(PROTECTION_DURATION_SECS + 10);
    h.hire(&alice, UnitType::Hitman, 2);

    // Attack 1-stroop defender: 15% of 1 = 0 stroops stolen, zero underflow, zero phantom USDC
    let out = h.client.attack(
        &alice,
        &bob,
        &AttackMethod::InvadeHq,
        &UnitForce {
            hitmen: 2,
            thugs: 0,
            bodyguards: 0,
        },
    );
    assert!(out.attacker_won);
    assert_eq!(out.cash_stolen, 0);
    assert_eq!(h.client.get_my_enterprise(&bob).cash, 1);

    // Extreme timestamp jump (100 years) -> settles cleanly without arithmetic overflow
    h.advance_secs(100 * 365 * 86_400);
    assert_eq!(h.client.settle_player(&bob), 1);
    assert_eq!(h.token().balance(&bob), ONE_USDC);

    h.assert_strict_solvency();
}

#[test]
fn test_stress_15_player_high_frequency_round_and_settlement() {
    let h = Harness::new();
    h.fund_bounty(200 * ONE_USDC);

    let mut players = Vec::new();
    for i in 0..15u32 {
        let name = format!("Crew {}", i);
        players.push(h.create_player(&name, 100 * ONE_USDC));
    }

    // Expire 24h protection
    h.advance_secs(PROTECTION_DURATION_SECS + 7_200);

    // Every player hires units, runs a bounty, scouts a neighbor, and attacks
    for (idx, p) in players.iter().enumerate() {
        h.hire(p, UnitType::Hitman, 5);
        h.hire(p, UnitType::Thug, 6);
        h.hire(p, UnitType::Bodyguard, 4);
        h.bounty(p, if idx % 2 == 0 { BountyReward::AttackBoost } else { BountyReward::BonusTurns });

        let target = &players[(idx + 1) % players.len()];
        let _ = h.client.scout_enterprise(p, target, &ONE_USDC);

        let _ = h.client.attack(
            p,
            target,
            &AttackMethod::InvadeHq,
            &UnitForce {
                hitmen: 2,
                thugs: 2,
                bodyguards: 1,
            },
        );
    }

    h.assert_strict_solvency();

    // End round and settle all 15 players + Bot Thief
    h.advance_secs(ROUND_DURATION_SECS);
    for p in &players {
        h.client.settle_player(p);
    }
    h.client.settle_player(&h.bot_thief);

    let cfg = h.client.get_config();
    assert_eq!(cfg.active_enterprises, 0);
    assert_eq!(cfg.total_player_cash, 0);
    h.assert_strict_solvency();
}


#[test]
fn test_anti_smurfing_peak_power_floor_blocks_tier_drop_farming() {
    let h = Harness::new();
    let whale = h.create_player("Whale Smurf", 1_000 * ONE_USDC);
    let wall = h.create_player("Fortress", 1_000 * ONE_USDC);
    let newbie = h.create_player("Newbie", 100 * ONE_USDC);

    h.advance_secs(PROTECTION_DURATION_SECS + 10 * 3600);

    // Whale climbs to Tier 5 (360 Thugs = 3,600 power, peak_power = 3,600 -> floor = 1,800 = Tier 4)
    h.hire(&whale, UnitType::Thug, 360);
    // Wall builds a massive Tier 5 fortress (400 Bodyguards = 4,800 power)
    h.hire(&wall, UnitType::Bodyguard, 400);
    // Newbie stays at Tier 1 (5 Thugs = 50 power)
    h.hire(&newbie, UnitType::Thug, 5);

    assert_eq!(h.client.get_rank_tier(&whale), 5);
    assert_eq!(h.client.get_rank_tier(&newbie), 1);

    // Whale repeatedly suicide-invades Wall (35% attacker casualties each time) to shed units below 200 power
    for _ in 0..8 {
        h.advance_secs(mobsters_enterpise::types::ATTACK_PAIR_COOLDOWN_SECS);
        let w = h.client.get_my_enterprise(&whale);
        if w.thugs <= 15 {
            break;
        }
        let _ = h.client.attack(
            &whale,
            &wall,
            &AttackMethod::InvadeHq,
            &UnitForce { hitmen: 0, thugs: w.thugs, bodyguards: 0 },
        );
    }

    let w_after = h.client.get_my_enterprise(&whale);
    assert!(w_after.thugs <= 20, "whale should have shed most units: {}", w_after.thugs);
    assert_eq!(w_after.peak_power, 3_600);
    // Anti-smurfing floor: max(current_power, 3600 / 2 = 1800) -> STILL Tier 4 (Underboss)!
    assert_eq!(h.client.get_rank_tier(&whale), 4);

    // Whale STILL cannot drop down to farm Tier 1 Newbie!
    assert_eq!(
        h.client
            .try_attack(
                &whale,
                &newbie,
                &AttackMethod::DriveBy,
                &UnitForce { hitmen: 0, thugs: w_after.thugs, bodyguards: 0 },
            )
            .unwrap_err()
            .unwrap(),
        Error::RankGapTooLarge
    );

    h.assert_strict_solvency();
}

#[test]
fn test_bot_thief_huntable_by_all_tiers_and_disguised_rank() {
    let h = Harness::new();
    let don = h.create_player("High Roller", 1_000 * ONE_USDC);
    // The victim joins at round start, so its shield has expired before the later rank check.
    let victim = h.create_player("Unshielded Runner", 100 * ONE_USDC);

    h.advance_secs(PROTECTION_DURATION_SECS + 10 * 3600);

    // Don climbs to Tier 5 (350 Thugs = 3,500 power)
    h.hire(&don, UnitType::Thug, 350);
    assert_eq!(h.client.get_rank_tier(&don), 5);

    // Bot Thief is disguised in list_enterprises with a normal rank_tier (Tier 1 at starting garrison: 6*10 + 8*12 = 156)
    let bot_pub = h.client.get_public_enterprise(&h.bot_thief);
    assert_eq!(bot_pub.rank_tier, 1);

    // Despite the 4-tier gap (Tier 5 vs Tier 1), Don CAN raid the Bot Thief so all tiers compete for the jackpot!
    let outcome = h.client.attack(
        &don,
        &h.bot_thief,
        &AttackMethod::DriveBy,
        &UnitForce { hitmen: 0, thugs: 100, bodyguards: 0 },
    );
    assert!(outcome.attacker_won);

    // Also verify a protected attacker blocked by RankGapTooLarge does NOT forfeit their 24h protection
    // The victim is created at round start, so its shield has expired by now (34h10m),
    // and the shielded capo is created before the final 24h window begins (48h).
    let shielded_capo = h.create_player("Shielded Capo", 500 * ONE_USDC);
    // Advance 6 hours (shielded_capo still has 18h protection left and accrues 900 turns)
    h.advance_secs(6 * 3600);
    h.hire(&shielded_capo, UnitType::Thug, 60); // 600 power = Tier 3 Capo vs Tier 1 Victim
    let before_prot = h.client.get_my_enterprise(&shielded_capo).protection_until;
    assert!(before_prot > h.env.ledger().timestamp());
    assert_eq!(
        h.client
            .try_attack(
                &shielded_capo,
                &victim,
                &AttackMethod::DriveBy,
                &UnitForce { hitmen: 0, thugs: 10, bodyguards: 0 },
            )
            .unwrap_err()
            .unwrap(),
        Error::RankGapTooLarge
    );
    assert_eq!(
        h.client.get_my_enterprise(&shielded_capo).protection_until,
        before_prot,
        "blocked rank attack must NOT forfeit attacker 24h protection"
    );

    h.assert_strict_solvency();
}
