mod common;

use common::Harness;
use mobsters_enterpise::types::{
    AttackMethod, BountyReward, UnitForce, UnitType, DEFAULT_MIN_SCOUT_FEE, ONE_USDC,
    PROTECTION_DURATION_SECS,
};

/// Deterministic xorshift64* PRNG so fuzz runs are 100% reproducible in CI.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed | 1)
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn range(&mut self, upper: u64) -> u64 {
        if upper == 0 {
            0
        } else {
            self.next_u64() % upper
        }
    }
}

/// Executes 250 randomized multi-player scenarios covering every state transition:
/// deposits, locks, withdrawals, turn accrual, hiring, bounties, Bot Thief siphons/rebuilds/jackpots,
/// scouting (success & failure), all 3 attack methods, and full 72-hour round settlements.
///
/// Asserts strict 1:1 USDC conservation and safety invariants after every scenario and round end.
#[test]
fn fuzz_250_scenarios_strict_usdc_conservation_and_game_invariants() {
    for seed in 1..=250u64 {
        let mut rng = Rng::new(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let h = Harness::new();

        // Randomly fund bounty pool (0..100 USDC)
        let pool_seed = (rng.range(101) as i128) * ONE_USDC;
        if pool_seed > 0 {
            h.fund_bounty(pool_seed);
        }

        // Create 3..=6 players with varied initial USDC deposits
        let num_players = 3 + (rng.range(4) as usize);
        let mut players = Vec::with_capacity(num_players);
        for i in 0..num_players {
            let dep = (5 + rng.range(200) as i128) * ONE_USDC + (rng.range(1_000_000) as i128);
            players.push(h.create_player(&format!("Syndicate_{}_{}", seed, i), dep));
        }

        // Execute 18 randomized actions per scenario across the 72-hour round
        for step in 0..18u64 {
            // Advance time randomly (0..6 hours), occasionally crossing the 24h protection boundary
            let dt = if step == 4 {
                PROTECTION_DURATION_SECS / 2
            } else {
                rng.range(14_400)
            };
            h.advance_secs(dt);

            let cfg = h.client.get_config();
            if h.env.ledger().timestamp() >= cfg.round_end {
                break;
            }

            let actor = &players[rng.range(players.len() as u64) as usize];
            let action = rng.range(9);

            match action {
                0 => {
                    // Deposit random USDC
                    let amt = (1 + rng.range(25) as i128) * ONE_USDC;
                    h.mint_usdc(actor, amt);
                    let _ = h.client.try_deposit_cash(actor, &amt);
                }
                1 => {
                    // Lock random portion of unlocked cash
                    let ent = h.client.get_my_enterprise(actor);
                    let unlocked = ent.cash - ent.locked_cash;
                    if unlocked > 1 {
                        let amt = 1 + (rng.range(unlocked as u64) as i128);
                        let _ = h.client.try_lock_cash(actor, &amt);
                    }
                }
                2 => {
                    // Withdraw random portion of unlocked cash
                    let ent = h.client.get_my_enterprise(actor);
                    let unlocked = ent.cash - ent.locked_cash;
                    if unlocked > 1 {
                        let amt = 1 + (rng.range(unlocked as u64) as i128);
                        let _ = h.client.try_withdraw_cash(actor, &amt);
                    }
                }
                3 | 4 => {
                    // Hire random unit type & quantity
                    let unit = match rng.range(3) {
                        0 => UnitType::Hitman,
                        1 => UnitType::Thug,
                        _ => UnitType::Bodyguard,
                    };
                    let qty = 1 + (rng.range(15) as u32);
                    let _ = h.client.try_hire_units(actor, &unit, &qty);
                }
                5 => {
                    // Claim random bounty
                    let reward = if rng.range(2) == 0 {
                        BountyReward::BonusTurns
                    } else {
                        BountyReward::AttackBoost
                    };
                    let _ = h.client.try_claim_bounty(actor, &reward);
                }
                6 => {
                    // Scout either another human player or the disguised Bot Thief
                    let target = if rng.range(4) == 0 {
                        h.bot_thief.clone()
                    } else {
                        players[rng.range(players.len() as u64) as usize].clone()
                    };
                    let fee = DEFAULT_MIN_SCOUT_FEE + (rng.range(50_000_000) as i128);
                    let _ = h.client.try_scout_enterprise(actor, &target, &fee);
                }
                7 => {
                    // Attack another human player or the Bot Thief with a valid method force
                    let target = if rng.range(3) == 0 {
                        h.bot_thief.clone()
                    } else {
                        players[rng.range(players.len() as u64) as usize].clone()
                    };
                    let ent = h.client.get_my_enterprise(actor);
                    let (method, force) = match rng.range(3) {
                        0 => (
                            AttackMethod::Hack,
                            UnitForce {
                                hitmen: 0,
                                thugs: 0,
                                bodyguards: ent.bodyguards,
                            },
                        ),
                        1 => (
                            AttackMethod::DriveBy,
                            UnitForce {
                                hitmen: 0,
                                thugs: ent.thugs,
                                bodyguards: 0,
                            },
                        ),
                        _ => (
                            AttackMethod::InvadeHq,
                            UnitForce {
                                hitmen: ent.hitmen,
                                thugs: ent.thugs,
                                bodyguards: ent.bodyguards,
                            },
                        ),
                    };
                    let _ = h.client.try_attack(actor, &target, &method, &force);
                }
                _ => {
                    // Permissionless Bot Thief maintenance tick
                    let _ = h.client.try_maintain_bot_thief();
                }
            }
        }

        // Verify Syndicate Rank & anti-smurf peak_power invariants for every player + Bot Thief
        for p in &players {
            let ent = h.client.get_my_enterprise(p);
            let cur_pow = mobsters_enterpise::combat::compute_power_rating(&ent).unwrap();
            assert!(ent.peak_power >= cur_pow, "seed {} peak_power < current_power", seed);
            let pub_ent = h.client.get_public_enterprise(p);
            assert!((1..=5).contains(&pub_ent.rank_tier), "seed {} invalid rank_tier", seed);
        }
        let bot_pub = h.client.get_public_enterprise(&h.bot_thief);
        assert!((1..=5).contains(&bot_pub.rank_tier), "seed {} invalid bot rank_tier", seed);

        // Verify strict solvency mid-round
        h.assert_strict_solvency();

        // Advance past 72-hour round end and settle every enterprise including Bot Thief
        let cfg = h.client.get_config();
        let now = h.env.ledger().timestamp();
        if now < cfg.round_end {
            h.advance_secs(cfg.round_end - now);
        }

        for p in &players {
            h.client.settle_player(p);
        }
        h.client.settle_player(&h.bot_thief);

        // Post-settlement invariants: 0 player cash left, 0 active enterprises, 100% exact solvency
        let end_cfg = h.client.get_config();
        assert_eq!(end_cfg.total_player_cash, 0, "seed {} leaked player cash", seed);
        assert_eq!(end_cfg.active_enterprises, 0, "seed {} left active enterprises", seed);
        h.assert_strict_solvency();
    }
}

/// Fuzzes the scout success probability formula across 1,000 fee values to guarantee
/// monotonic non-decreasing behavior and strict [3500, 8500] bps bounds.
#[test]
fn fuzz_scout_chance_formula_monotonic_and_bounded() {
    let h = Harness::new();
    let mut prev = 0u32;
    for step in 0..1_000i128 {
        let fee = DEFAULT_MIN_SCOUT_FEE + step * 100_000; // 0.50 USDC up to 10.49 USDC
        let bps = h.client.calculate_scout_chance_bps(&fee);
        assert!((3_500..=8_500).contains(&bps), "out of bounds: {}", bps);
        assert!(bps >= prev, "chance decreased from {} to {}", prev, bps);
        prev = bps;
    }
    assert_eq!(prev, 8_500);
}
