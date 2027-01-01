# mobsters-enterprise

> **A Stellar Testnet Soroban strategy game with fog-of-war scouting and a disguised autonomous Bot Thief jackpot — built for the Stellar Hacks: Full Orbit hackathon.**

[![Network](https://img.shields.io/badge/Stellar-Soroban%20Testnet%20Live-blue)](https://stellar.expert/explorer/testnet/contract/CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH)
[![Tests](https://img.shields.io/badge/Tests-73%20Rust%20%2B%20431%20Web%20Passing%20%2B%20Fuzz-brightgreen)](#security--testing-spotlight)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

**Live site:** [Landing page](https://mobsters-enterprise.vercel.app/) · [Play](https://mobsters-enterprise.vercel.app/play) · [Judges sandbox (no sign-in)](https://mobsters-enterprise.vercel.app/judges) · [Privacy](https://mobsters-enterprise.vercel.app/privacy) · [Terms](https://mobsters-enterprise.vercel.app/terms)

The live game runs on **Stellar Testnet**. Its Test USDC has no real value.

---

## Overview

**mobsters-enterprise** brings classic territory-and-syndicate strategy games on-chain with **1:1 Test USDC backing** and deterministic ledger-driven gameplay. The contract settles without a keeper; the hosted website uses Vercel APIs and Supabase for sign-in, usernames, presence, and game-held Testnet accounts.

- **Test USDC backing**: Deposit SEP-41 / SAC Test USDC to launch your syndicate, raid rival enterprises for percentage cash loot, and withdraw unlocked Test USDC to your wallet. Locked funds remain locked until the round is settled.
- **Tactical turn & unit economy**: Earn **25 turns every 10 minutes** (capped at **1,500 turns / 10 hours**) to hire **Hitmen**, **Thugs**, and **Bodyguards**, or run **bounties** (2 turns + 0.50 USDC, with separate 24-hour cooldowns) for a perk: +100 bonus turns, +15% attack for 5 min, or +15% defense for 5 min.
- **Three distinct attack methods**: Choose between surgical **Drive-by** raids (Thugs only, safest), **Hack** operations (Bodyguards only, medium risk), or all-out **Invade HQ** assaults (any mix, 15% loot / 35% risk).
- **Disguised Bot Thief jackpot**: An autonomous syndicate blends into public listings, siphons **3%** of all player USDC spent on hiring & bounties, maintains ~40% of average active player defense (minimum 8 Bodyguards + 6 Thugs), gradually rebuilds after losses, and pays out its **entire remaining USDC pot** as a bonus jackpot if reduced to **0 defending units**.
- **Syndicate Rank fair-play tiers**: Every enterprise earns a public Rank Tier (1–5) from its Offense + Defense power rating with **±1 tier downward protection** (big accounts cannot farm smaller players), **punching up allowed**, an anti-smurfing `peak_power / 2` floor, and full Bot Thief + scouting openness.
- **Scout fog-of-war**: Rivals' defense power and exact USDC balances are hidden by default. Pay a USDC scout fee (0 turns, does not lift 12h protection) to infiltrate and uncover intel — or lose 100% of the fee straight to your target if your scout is caught.
- **72-hour competitive rounds**: Every round lasts exactly 3 days, followed by permissionless on-chain USDC settlement.

For complete rule tables and worked examples, see **[docs/RULES.md](docs/RULES.md)**.  
For storage design, Soroban footprint symmetry, and security invariants, see **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## Game Rules Summary

### Units
| Unit | Turn Cost | Attack | Defense | Best Used For |
| :--- | :---: | :---: | :---: | :--- |
| **Hitman** | 2 | **10** | 2 | Heavy offense in Invade HQ |
| **Thug** | 1 | **5** | **5** | Balanced; **required for Drive-by** |
| **Bodyguard** | 2 | 2 | **10** | High defense; **required for Hack** |

### Attack Methods (After Defender's 12h Shield Ends)
| Method | Allowed Units | Winner Cash Loot | Attacker Loss | Defender Loss | Risk / Reward |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Drive-by** | Thugs only | **6%** | 10% | 5% | Safest option |
| **Hack** | Bodyguards only | **8%** | 20% | 10% | Balanced defensive raid |
| **Invade HQ** | Any unit mix | **15%** | 35% | 25% | Maximum loot & casualties |

### Key Mechanics
- **Turn Regeneration**: **25 turns every 10 minutes (600s)**, starting with 25 turns and capping at **1,500 turns (10 hours)**.
- **12-Hour Shield**: New enterprises cannot be attacked for 12 hours, except during the final 24 hours of a round or once the shield expires. Attacking anyone during your own protection window forfeits your shield immediately.
- **Final 24 Hours: Shields Down**: During the last 24 hours of each 72-hour round (`now >= round_end - 24h`), the 12-hour new-enterprise shield no longer stops attacks, so anyone can be raided, and enterprises created in that window get no shield (`protection_until = now`). Syndicate Rank (±1 tier) protection is unchanged, and scouting is unaffected.
- **Bounties**: Cost **2 turns** (+ `0.50 USDC` spend, split 3% Bot Thief / 97% bounty pool) → player chooses one perk: **+100 turns next cycle**, **+15% attack power for 5 min**, or **+15% defense power for 5 min**. **Limits: Bonus Turns and Attack Boost share 1 "Daily pick" claim per 24 hours; Defense Boost has its own separate 24-hour cooldown** (`Error::BountyCooldownActive`). Bounties never pay USDC out of the bounty pool. Boosts round down, never stack, and never affect Syndicate Rank (rank uses base power). The cooldown is stored per round, so it starts fresh in a new round.
- **Bot Thief**: Receives **3%** of all player USDC spend on hiring units and bounties (97% goes to the bounty pool); disguised in listings; maintains ~40% of average active player defense (min 8 Bodyguards + 6 Thugs); never attacks; slowly rebuilds from incoming funds; reducing its defending units to **0** pays the attacker its **entire remaining USDC balance** on top of normal attack loot, then resets its balance to `0`.
- **Scout**: Pay a USDC fee (min `0.50 USDC`, 0 turns, does not lift protection). Success chance scales linearly from **35%** (`0.50 USDC`) to **85%** (`5.00+ USDC`), lowered by **5%** per target tier above Tier 1 (floor **15%**). Success reveals target defense power + exact USDC for **6 hours** (fee → bounty pool); failure kills the scout and transfers **100% of the fee to the target**.

---

## Why the Design Is Fair & Stellar-Native

- **Fairness**: Percentage loot prevents instant player wipeouts; forfeit-on-attack prevents shielded bullying; ties favor defenders; failed scouts reward targets; and permissionless round settlement guarantees players can always reclaim 100% of their final USDC without admin intervention.
- **Stellar & Soroban Native**: Uses SEP-41 / SAC USDC directly (ready for Circle USDC on Stellar Mainnet), deterministic ledger timestamps for turns/protection/rounds, host-enforced `require_auth()`, SHA-256 host crypto, and Soroban's sub-cent fees and 5-second finality.

---

## Repository Structure

```text
mobsters-enterprise/
├── Cargo.toml                    # Soroban crate config (cdylib + rlib, release opt-level = "z")
├── rustfmt.toml                  # Formatting rules
├── LICENSE                       # MIT License (© 2026 mobsters-enterprise)
├── testnet-deployment.json       # Live Stellar Testnet deployment manifest & verified tx hashes
├── .github/workflows/ci.yml      # GitHub Actions CI workflow (clippy, Rust tests, WASM build, web tests & build)
├── docs/
│   ├── RULES.md                  # Full game rules, tables, fairness & risk/reward guide
│   └── ARCHITECTURE.md           # Storage, footprint symmetry, CEI/reentrancy, solvency invariants
├── src/
│   ├── lib.rs                    # Main MobstersEnterpiseContract entrypoints
│   ├── types.rs                  # Game constants & contract structs/enums
│   ├── errors.rs                 # 28 explicit #[contracterror] variants
│   ├── storage.rs                # Instance/persistent/temporary storage & TTL helpers
│   ├── combat.rs                 # Deterministic combat, casualties & Bot Thief jackpot logic
│   └── events.rs                 # Fog-of-war safe #[contractevent] definitions
├── tests/
│   ├── common/mod.rs             # Shared test harness + strict 1:1 solvency assertions
│   ├── unit_tests.rs             # 12 unit tests covering every game rule, Syndicate Rank, Bot Thief & Scout
│   ├── security_edge_tests.rs    # 11 adversarial exploit-regression, rank-gap, boundary & stress tests
│   └── fuzz_invariants.rs        # 250 randomized multi-player scenarios + 1,000-step formula fuzz
│   └── bounty_perks.rs           # 16 bounty perk and cooldown tests
│   └── final_24h_shields.rs      # 9 final-24-hour shield tests
│   └── gauntlet_stress.rs        # 2 stress tests
└── scripts/
    ├── test.sh                   # Format check + full unit/security/fuzz test run
    ├── build.sh                  # Optimized wasm32v1-none release build
    ├── deploy-testnet.sh         # Live Stellar Testnet SAC + contract deploy & 10-tx walkthrough
    ├── redeploy-testnet.sh       # One-click Testnet redeploy (dry run unless --execute)
    └── verify-testnet.mjs        # Independent Horizon verification of every recorded tx hash
```

---

## Contract Interface (23 Exported Functions)

| Category | Function | Description |
| :--- | :--- | :--- |
| **Lifecycle** | `initialize(admin, usdc_token, bot_thief, bot_thief_name)` | Initializes Round 1 (72h) and spawns the disguised Bot Thief. |
| | `start_new_round()` | Admin starts next 72h round after all enterprises settle. |
| **Treasury** | `create_enterprise(owner, name, initial_deposit)` | Joins active round with Test USDC deposit and 25 turns; 12h protection except in the final 24 hours of a round. |
| | `deposit_cash(owner, amount)` | Deposits additional Test USDC into enterprise. |
| | `lock_cash(owner, amount)` | Adds to the locked balance; locked until round settlement. |
| | `withdraw_cash(owner, amount)` | Immediately withdraws unlocked Test USDC to player wallet. |
| | `fund_bounty_pool(funder, amount)` | Tops up the segregated USDC bounty pool. |
| | `settle_player(player)` | Permissionlessly settles final USDC balance after 72h round end. |
| **Gameplay** | `hire_units(owner, unit_type, amount)` | Spends turns + USDC (3% Bot Thief siphon, 97% bounty pool). |
| | `claim_bounty(owner, reward)` | Spends 2 turns + 0.50 USDC for one perk (+100 next-cycle turns, +15% attack 5 min, or +15% defense 5 min); Bonus Turns and Attack Boost share one 24h cooldown; Defense Boost has a separate 24h cooldown. |
| | `attack(attacker_addr, defender_addr, method, sent_units)` | Executes Hack, Invade HQ, or Drive-by (incl. Bot Thief jackpot). |
| | `scout_enterprise(caller, target, fee_usdc)` | Pays USDC to infiltrate target (success: intel; fail: 100% fee to target). |
| | `maintain_bot_thief()` | Permissionless gradual Bot Thief defense rebuild tick (max 2 units). |
| **Views** | `get_config()` / `get_bounty_pool()` / `get_solvency()` | Inspect global state and live 1:1 USDC solvency. |
| | `list_enterprises()` / `get_public_enterprise(target)` | Fog-of-war safe public directory (hides cash & defense). |
| | `get_my_enterprise(owner)` / `preview_turns(owner)` | Owner-authenticated full enterprise state & accrued turns. |
| | `get_intel(viewer, target)` / `calculate_scout_chance_bps(fee)` | Read revealed fog-of-war intel and scout probability curve. |
| | `get_rank_tier(owner)` | Returns an enterprise's Syndicate Rank tier. |

---

## Security & Testing Spotlight

`mobsters-enterprise` includes automated security, boundary, stress, and invariant tests:

- **12 Unit Tests** (`tests/unit_tests.rs`): Initialization & disguised Bot Thief listing, USDC deposit/lock/withdraw, 25 turns/10 min + exact 1,500-turn (10h) cap, hiring + 3% siphon, BonusTurns & AttackBoost bounties, all 3 attack methods, Syndicate Rank tier progression & punching up, protection forfeit-on-attack, Bot Thief 40% scaling + gradual rebuild + 0-unit wipeout jackpot, Scout fog-of-war (both success & failure paths + chance curve), and 72h round settlement + Round 2 lifecycle.
- **11 Adversarial Security, Boundary & Stress Tests** (`tests/security_edge_tests.rs`): Double-init rejection, missing-auth panic verification (without `mock_all_auths`), zero/negative & over-withdrawal rejection, bounty-pool insolvency isolation (proving player deposits are never touched), exact 24h (`86,399s` vs `86,400s`) and 72h (`259,199s` vs `259,200s`) boundaries, ±1 tier downward protection (`Error::RankGapTooLarge`) & anti-smurf `peak_power / 2` floor checks, invalid unit mixes / self-attack / Bot Thief cannot attack, scout edge cases, 1-stroop dust & 100-year timestamp jump overflow safety, and a 15-player high-frequency round stress test.
- **2 Fuzz / Invariant Suites** (`tests/fuzz_invariants.rs`):
  - **250 randomized multi-player scenarios** executing arbitrary sequences of deposits, locks, withdrawals, hires, bounties, scouts, attacks (including Bot Thief wipeouts), and settlements — asserting **exact 1:1 USDC conservation down to the single stroop** at every checkpoint and after full round settlement.
  - **1,000-step monotonic probability fuzz test** on `calculate_scout_chance_bps`.
- **16 Bounty Tests** (`tests/bounty_perks.rs`), **9 Final-24-Hour Shield Tests** (`tests/final_24h_shields.rs`), and **2 Stress Tests** (`tests/gauntlet_stress.rs`). Together with the other Rust suites, that is **73 Rust tests**.
- **431 Web Engine, UI & Live Backend Tests** (`apps/web/tests/`): Covers game engine parity + 250-scenario USDC stroop conservation fuzzing, Syndicate Rank tiers, live turn regen countdowns, Who's Online & Past Attacks, and adversarial API security tests (XSS rejection, self-attack blocking, oversized JSON > 2 KB rejection, per-player gameplay rate limits (per serverless instance) and per-IP limits for anonymous or public requests, Fog-of-War field stripping, offline graceful fallback, and 100 randomized API fuzz inputs).

---

## Quickstart for Judges (Clone → Build → Test → Verify)

### Prerequisites
- Rust toolchain with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- Stellar CLI (`stellar --version`, tested with `30.1.0`)
- Node.js 18+ (for live Testnet Horizon verification)

### 1. Run the Full Test & Fuzz Suite
```bash
./scripts/test.sh
```
This script runs a non-blocking rustfmt check first, then executes the full `cargo test` suite.

Expected output:
```text
running 16 tests  (tests/bounty_perks.rs)          -> 16 passed; 0 failed
running 9 tests   (tests/final_24h_shields.rs)     -> 9 passed; 0 failed
running 2 tests   (tests/gauntlet_stress.rs)       -> 2 passed; 0 failed
running 2 tests   (tests/fuzz_invariants.rs)      -> 2 passed; 0 failed
running 11 tests  (tests/security_edge_tests.rs)  -> 11 passed; 0 failed
running 12 tests  (tests/unit_tests.rs)           -> 12 passed; 0 failed
running 21 tests  (tests/v2_jackpot_strategy_tests.rs) -> 21 passed; 0 failed
=== [3/3] All mobsters-enterprise tests passed ===
```

### 2. Build the Optimized Soroban WASM
```bash
./scripts/build.sh
```
Expected output:
```text
=== Build complete: target/wasm32v1-none/release/mobsters_enterpise.wasm ===
```

### 3. Verify the Live Stellar Testnet Deployment (Zero Setup Required)
```bash
node scripts/verify-testnet.mjs
```
Expected output:
```text
Verifying mobsters-enterprise on Stellar Testnet
Contract ID: CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH
USDC SAC ID: CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE
...
Verification Summary: 10/10 Testnet transactions verified live.
Recorded On-Chain Solvency: is_solvent=true | contract_usdc_balance=2400000000 | required_balance=2400000000
```

The verifier prints the solvency snapshot recorded in `testnet-deployment.json` at deployment; call the contract's `get_solvency` for the current balance.

### 4. Web UI & Live Backend Quick-Start
```bash
cd apps/web
npm install
npm test      # 431 Vitest unit, security, edge-case & fuzz tests
npm run dev   # Opens the web UI locally; /judges runs without Supabase
```

#### Honest Architecture Note (On-Chain Proof + Sandbox + Live Sync)
- **Stellar Testnet Soroban Contract v2 (`CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH`; v1 retired: `CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA`)**: Authoritative on-chain game rules, 1:1 USDC solvency, Syndicate Rank enforcement, Fog-of-War scouting, and Bot Thief jackpot — verified live via `node scripts/verify-testnet.mjs`.
- **Playable Web UI (`apps/web`)**: `/play` requires sign-in. Google players use a game-held Testnet account to claim a starter pack, create an enterprise, and send game actions on-chain. Signed-in Google and Freighter players see their on-chain enterprise on HQ, live rivals read from the contract's `list_enterprises`, purchased scout intel from `get_intel`, and an attack feed built from contract events. Freighter players sign their own scouts and raids in Freighter; the server builds and checks each transaction before it is submitted to Testnet. `/judges` is a separate local sandbox with no sign-in.
- **Cross-Device Live Presence & Past Attacks Backend (`apps/web/api/` + Supabase)**: Vercel Serverless API routes (`/api/presence` and `/api/attacks`) sync active player presence (`me_presence`) and battle logs (`me_attacks`) across devices via a dedicated Supabase Postgres database with forced Row-Level Security (server-only access via `SUPABASE_SERVICE_ROLE_KEY`, no public policies, zero Fog-of-War leakage). If Supabase env vars are omitted in local dev or offline testing, the API routes cleanly return `{ configured: false, mode: "local" }` and the UI falls back to local browser presence without errors.

### 5. Deploy Your Own Fresh Testnet Instance (Optional)
```bash
./scripts/deploy-testnet.sh
```

---

## Live Stellar Testnet Deployment & Verified Transaction Hashes

- **Network**: Stellar Testnet (`https://soroban-testnet.stellar.org`)
- **mobsters-enterprise v2 Contract ID (Live)**: [`CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH`](https://stellar.expert/explorer/testnet/contract/CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH)
- **v2 WASM Hash**: `4a001d0fe5ec6ec41e782499998859dc5ce9325a1c046d8b0214777511a5bed4`
- **mobsters-enterprise v1 (retired)**: [`CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA`](https://stellar.expert/explorer/testnet/contract/CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA) *(legacy withdraw still supported)*
- **Testnet USDC SAC Contract ID**: [`CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE`](https://stellar.expert/explorer/testnet/contract/CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE)
- **Recorded Solvency Check** (Dec 31, 2026): `is_solvent: true` (`contract_usdc_balance == required_balance == 365.0000000 USDC`; `240.0000000 USDC` at v2 deployment). The balance changes as players deposit and withdraw; call `get_solvency` for the current value.

| # | Action | Ledger | Verified Stellar Testnet Transaction |
| :-: | :--- | :---: | :--- |
| 1 | `initialize` (v2 Round 1 + Velvet Syndicate Bot Thief) | `6544165` | [`f00e3f99…96b1`](https://stellar.expert/explorer/testnet/tx/f00e3f99796d71617d98faee65211a510b59b5aac47c66f7752affac6b8c96b1) |
| 2 | `fund_bounty_pool` (50 USDC) | `6544179` | [`62f73f83…70a6`](https://stellar.expert/explorer/testnet/tx/62f73f83902df23164fc4407609e99209bc02945f1e4298a84ae00a0338770a6) |
| 3 | `create_enterprise` (QA_Test_1_0101, 100 USDC) | `6544180` | [`f2d8d40a…5d83`](https://stellar.expert/explorer/testnet/tx/f2d8d40ac93422b367b80e60643207c23650ffc841841f17b893dd3ef9115d83) |
| 4 | `create_enterprise` (QA_Test_2_0101, 100 USDC) | `6544181` | [`e529c3d8…ea41`](https://stellar.expert/explorer/testnet/tx/e529c3d84751cfd2c948b8a629317e89b4306414650162ac33dd2c029568ea41) |
| 5 | `hire_units` (QA_Test_1_0101: 6 Hitmen → 3% Bot Thief siphon) | `6544187` | [`9d9411d0…d55d`](https://stellar.expert/explorer/testnet/tx/9d9411d0e8adc042ef4df380bfd0e9308df73057e25a800f9339744c186dd55d) |
| 6 | `hire_units` (QA_Test_2_0101: 8 Hitmen → 3% Bot Thief siphon) | `6544188` | [`5d7542a4…d8bd`](https://stellar.expert/explorer/testnet/tx/5d7542a4c270b07624fb0ebe08c29c93651a84206553bf4fcafb7bc8d70cd8bd) |
| 7 | `claim_bounty` (QA_Test_1_0101: BonusTurns +100 next cycle) | `6544189` | [`849ee4de…8c72`](https://stellar.expert/explorer/testnet/tx/849ee4de3f81c210fe2b54041fcf78f80b633bf03e921471987df86752a78c72) |
| 8 | `claim_bounty` (QA_Test_2_0101: AttackBoost +15% for 5 min) | `6544210` | [`3e357670…7846`](https://stellar.expert/explorer/testnet/tx/3e3576701de4c0a08ccf911a5fd71fbc19061371afae4fcc277d364ef3e27846) |
| 9 | `scout_enterprise` (QA_Test_1_0101 scouts QA_Test_2_0101, 2 USDC) | `6544196` | [`bbed6e13…f08a`](https://stellar.expert/explorer/testnet/tx/bbed6e13bf251270ce731175e57792513603dad6ba413b193336ba8674b3f08a) |
| 10 | `withdraw_cash` (QA_Test_1_0101: 10 unlocked Test USDC) | `6544211` | [`a950af6d…7296`](https://stellar.expert/explorer/testnet/tx/a950af6d4870ac9c7cc458a2f247a5cf06bbb083ea8ccdbefb44bcacbd047296) |
| 11 | `attack` (QA_Test_1_0101 attacks Bot Thief Velvet Syndicate: lost, 0 Test USDC stolen, 0 Strategy Score) | `6553196` | [`a4bb379d…f7d8`](https://stellar.expert/explorer/testnet/tx/a4bb379d51645779c220b909119b89853849121f15b98715e19efb3425c0f7d8) |
| 12 | `attack` (QA_Test_2_0101 raids QA_Test_1_0101, Invade HQ: 13.035 Test USDC taken; 12-hour revenge granted) | `6553200` | [`e1b876eb…d0a1`](https://stellar.expert/explorer/testnet/tx/e1b876ebe349ccf1acb4029d5a29adf2527974abf509ddd4344cb88ef2f3d0a1) |
| 13 | `attack` (QA_Test_1_0101 takes revenge on QA_Test_2_0101: 17.51025 Test USDC taken; no counter-revenge granted) | `6553209` | [`cb61e1c7…a23c`](https://stellar.expert/explorer/testnet/tx/cb61e1c7e7c075e8c54ad6613b7bd053e2ee7e6d0e9ac69e8817b542e075a23c) |

### Live v2 Raid and Revenge Test

Recorded on Dec 31, 2026, 11:47–11:48 PM PT, on the live v2 Stellar Testnet contract `CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH`, using QA accounts and the Bot Thief only. All USDC in this test is Test USDC with no real value.

1. **Lost attack:** QA_Test_1_0101 attacked Bot Thief Velvet Syndicate and lost, stealing 0 Test USDC and earning 0 Strategy Score. The transaction itself was recorded successfully on-chain: [`a4bb379d…f7d8`](https://stellar.expert/explorer/testnet/tx/a4bb379d51645779c220b909119b89853849121f15b98715e19efb3425c0f7d8).
2. **Successful raid:** QA_Test_2_0101 raided QA_Test_1_0101 (Invade HQ) and took 13.035 Test USDC. QA_Test_1_0101 was granted a revenge window of 12 hours: [`e1b876eb…d0a1`](https://stellar.expert/explorer/testnet/tx/e1b876ebe349ccf1acb4029d5a29adf2527974abf509ddd4344cb88ef2f3d0a1).
3. **Cooldown enforced:** An immediate repeat raid by QA_Test_2_0101 on QA_Test_1_0101 was rejected during simulation with `AttackCooldownActive` (contract error #29, 1-hour cooldown). No transaction was submitted on-chain.
4. **Revenge:** QA_Test_1_0101 took revenge on QA_Test_2_0101 and took 17.51025 Test USDC. No counter-revenge was granted: [`cb61e1c7…a23c`](https://stellar.expert/explorer/testnet/tx/cb61e1c7e7c075e8c54ad6613b7bd053e2ee7e6d0e9ac69e8817b542e075a23c).
5. **Solvency afterward:** `get_solvency` returned `is_solvent: true`, with a contract balance of 515 Test USDC equal to the required 515 Test USDC. This is a snapshot from that time; the balance changes as players deposit and withdraw.

---

## Player Accounts, Privacy & Beta Features

- **Required usernames**: Every player picks a unique username (3–20 characters, case-insensitive uniqueness) before joining Live Sync. Public lists show usernames, never wallet addresses.
- **Hidden wallets**: `/api/presence` and `/api/attacks` return opaque per-player ids (`p_…`) instead of Stellar `G…` addresses. The presence and attacks tables are server-only (Row-Level Security on, no public policies).
- **Signed wallet sessions**: Wallet sign-in uses a one-time nonce and a signed message that never approves a transaction. The server issues an HttpOnly, HMAC-signed session cookie (`ME_SESSION_SECRET`); writes to presence, attacks, usernames and the deposit log require a valid session and reject cross-site requests.
- **Google sign-in**: Google sign-in through Supabase Auth (PKCE) is enabled on the live site, with server-side verification of the Google identity token. Google players play on Testnet by default. A Google account is its own player profile, separate from any wallet.
- **Game-held Testnet accounts**: Google-only players can get a Stellar **Testnet** account held by the game server. Keys are generated server-side and stored only as AES-256-GCM ciphertext (`ME_CUSTODY_KEY`), bound to the player. The server builds and signs only allowlisted Testnet contract calls, uses idempotency keys with lease recovery, and gives every transaction a short time bound so an unknown send cannot land later.
- **Starter packs**: A Google-signed-in player can claim one **Beta starter pack of 100 Test USDC** (no real value), sent from a server-held distributor account. Limit: one pack per Google account and 50 packs per UTC day, enforced atomically in Postgres. Unknown send results are recovered by checking the saved transaction hash on-chain, never by sending twice.
- **$1,000 round deposit cap**: The website limits deposits to **$1,000 of Test USDC per player per round**, including the initial deposit when creating a Google player's enterprise. Withdrawals do not free up deposit room. Custodial deposits reserve their amount atomically (advisory lock per wallet and round) before sending, so concurrent deposits cannot exceed the cap. `/api/deposit-cap` returns the total for the signed-in wallet or Google player's custodial account. This cap is enforced by the website; direct calls to the contract are not subject to it.

- **Gameplay rate limits**: Gameplay writes allow a burst of **3 actions per signed-in player**, refilling at **3 actions per second**, with a ceiling of **120 accepted actions per minute per player on each endpoint** as abuse protection. Limits use the Google subject or verified wallet address; anonymous requests remain limited by IP. These counters are **per serverless instance** (acceptable for Testnet). The UI disables only the button whose action is in progress. See [Architecture](docs/ARCHITECTURE.md#gameplay-action-limits).
- **Sign-in required to play**: signed-out visitors to `/play` see only a sign-in screen with **Connect Freighter wallet** and **Sign in with Google**, plus a small **Judges: try the sandbox** link. No game UI is shown until the visitor signs in. The server rejects game actions (presence and attack writes, custodial actions, starter packs, deposit caps, username claims) unless the request carries a valid wallet or Google session; forged cookies are rejected. Public read-only feeds stay readable. The landing page has one primary **Play** button, which leads to that sign-in screen, and a secondary **Judges sandbox** link.
- **Judges demo**: `/judges` stays a separate local sandbox with no sign-in and no backend API calls.
- **One-click Testnet redeploy script**: `scripts/redeploy-testnet.sh` rebuilds, deploys and initializes the contract, sets up the Test USDC asset, funds the bounty pool, runs the standard demo transactions, checks solvency, and rewrites the contract and SAC ids in `testnet-deployment.json`, this README and the web config. It is **dry-run by default** (add `--execute` to run), refuses any network other than Testnet, refers to Stellar CLI identities by name only, and records progress in a local state file so a re-run can resume safely.

```bash
./scripts/redeploy-testnet.sh --admin <identity> --issuer <identity> --bot <identity> --alice <identity> --bob <identity>            # dry run
./scripts/redeploy-testnet.sh --admin <identity> --issuer <identity> --bot <identity> --alice <identity> --bob <identity> --execute  # perform the reset
node --experimental-strip-types --test scripts/tests/redeployScript.test.ts   # config-rewrite tests
```

Server environment variables used by these features: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ME_SESSION_SECRET`, `ME_CUSTODY_KEY`, `ME_DISTRIBUTOR_SECRET`, `ME_DISTRIBUTOR_PUBLIC`, and `SUPABASE_ANON_KEY`. Secrets are never committed.

---

## License

MIT License — © 2026 mobsters-enterprise. See [LICENSE](LICENSE).

## Wallet or Google: separate player profiles

A player signs in with **either** a Freighter wallet **or** Google, never both at once. The two are fully separate player profiles with their own usernames.

- Signing in with a wallet ends any Google session, and signing in with Google ends any wallet session. The server clears the other session cookie, so switching never leaves both sessions active.
- There is no automatic linking. The link and merge endpoints answer `410`, and the "Keep one player profile" and "Merge into your wallet profile" prompts are no longer shown.
- A Google player's game-held Testnet account and starter pack always belong to the Google profile, even if that Google account was linked to a wallet in the past. The old link columns stay in the database but are no longer used.
- The top bar shows **Signed in with Google** or **Wallet G…xxxx**, with a **Sign out** button.

The earlier additive migration `supabase/migrations/20261231_google_single_profile.sql` stays applied; this version does not remove its columns.

### Starter pack trustline fix

A Google starter pack claim failed when the game-held Testnet account had been funded by friendbot but had no Test USDC trustline, because the SAC transfer cannot credit an account without that trustline. Before reserving a pack, the server now checks the account and, if needed, adds the Test USDC trustline with a transaction signed by that game-held account. If the trustline cannot be added, no pack is reserved and the player can retry. A failed earlier claim can be retried.

## v2 Jackpot, Strategy Score & Combat Rules (Live)
- **Round Jackpot Split:** At round end, `finalize_round_jackpot` allocates **10%** to the developer upkeep wallet (`dev_fee_address`) and **90%** to the Strategy Score winner in each of the 5 peak-power tiers: **Tier 5: 35%**, **Tier 4: 25%**, **Tier 3: 18%**, **Tier 2: 12%**, **Tier 1: 10%**. Empty tier shares roll forward into the next round.
- **Strategy Score (Skill > Spend):** Scored on net raid profit (Testnet USDC won minus lost) plus power-weighted attack win bonuses and defense-hold bonuses. Deposits, hiring, and bounties earn **0 Strategy Score**. Bot Thief raids transfer loot as designed but award **0 Strategy Score**.
- **Monotonic Peak-Power Tiers:** A syndicate's prize tier (`peak_tier`) locks to the highest power tier reached during the round, preventing late-round smurfing.
- **Combat Fairness:** Attacks cost **3 turns** (`ATTACK_COST_TURNS = 3`), enforce a **1-hour per-target cooldown** (`3,600s`), and immediately end the attacker's own **12-hour new-player shield** (all shields drop in the **final 24 hours** of each 72-hour round).
- **12-Hour Revenge:** Being raided by a human rival grants a 12-hour Revenge right (`43,200s`) that bypasses tier limits and the 1-hour cooldown once for full Strategy Score; revenge hits do not grant return revenge (preventing revenge chains).
- **Scouting & Anti-Cheat:** Scout chance is capped strictly below 100% (max 85% via Soroban host PRNG) with **6-hour intel expiry** (`21,600s`). O(1) Sybil tracking and paginated storage (`list_enterprises_page`) prevent spam accounts from freezing the contract.
- **Live Tier Leaderboards:** Public `/api/leaderboard` serves 45s-cached, rate-limited 5-tier scores and estimated Testnet USDC prizes with zero wallet addresses.

## On-Chain Visibility & Public Ledger Transparency (v2)
Stellar Soroban is a public blockchain. While contract view functions (`list_enterprises`, `get_public_enterprise`) and the web app enforce Fog of War so rival cash, unit counts, and the Bot Thief's identity are not exposed in normal gameplay UI, **all persistent contract storage on a public ledger can be inspected directly by anyone running a Soroban RPC/archive node**. In v2:
- Scout success probability is target-dependent (penalized by target rank tier), hard-capped strictly below 100% (max 85%), and rolled via Soroban's host PRNG (`env.prng()`) so `fee_usdc` cannot be ground to force success.
- Scout intel expires after 6 hours (`SCOUT_INTEL_TTL_SECS = 21_600`).
- Bot Thief raids transfer loot as designed, award 0 Strategy Score, and never grant Revenge.
