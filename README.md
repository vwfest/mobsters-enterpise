# mobsters-enterpise

> **A real-USDC Soroban strategy game with fog-of-war scouting and a disguised autonomous Bot Thief jackpot — built for the Stellar Hacks: Full Orbit hackathon.**

[![Network](https://img.shields.io/badge/Stellar-Soroban%20Testnet%20Live-blue)](https://stellar.expert/explorer/testnet/contract/CCJVTHIPEATZ43QQRLL54K7LTC2LTZ5XMCQFEECJCENJV26KRQOKN2W6)
[![Tests](https://img.shields.io/badge/Tests-21%2F21%20Passing%20%2B%20250%20Fuzz%20Scenarios-brightgreen)](#security--testing-spotlight)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Overview

**mobsters-enterpise** brings classic territory-and-syndicate strategy games on-chain with **real 1:1 USDC stakes**, deterministic ledger-driven gameplay, and zero off-chain servers:

- **Real USDC at all times**: Deposit real SEP-41 / SAC USDC to launch your syndicate, raid rival enterprises for percentage cash loot, and withdraw unlocked USDC straight to your wallet at any time.
- **Tactical turn & unit economy**: Earn **25 turns every 10 minutes** (capped at **1,500 turns / 10 hours**) to hire **Hitmen**, **Thugs**, and **Bodyguards**, or run **2-turn bounties** for +3 bonus turns or 2 real USDC.
- **Three distinct attack methods**: Choose between surgical **Drive-by** raids (Thugs only, safest), **Hack** operations (Bodyguards only, medium risk), or all-out **Invade HQ** assaults (any mix, 15% loot / 35% risk).
- **Disguised Bot Thief jackpot**: An autonomous syndicate blends into public listings, siphons **3%** of all player USDC spent on hiring & bounties, maintains ~40% of average active player defense (minimum 8 Bodyguards + 6 Thugs), gradually rebuilds after losses, and pays out its **entire remaining USDC pot** as a bonus jackpot if reduced to **0 defending units**.
- **Scout fog-of-war**: Rivals' defense power and exact USDC balances are hidden by default. Pay a USDC scout fee (0 turns, does not lift 24h protection) to infiltrate and uncover intel — or lose 100% of the fee straight to your target if your scout is caught.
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

### Attack Methods (After Defender's 24h Protection Ends)
| Method | Allowed Units | Winner Cash Loot | Attacker Loss | Defender Loss | Risk / Reward |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Drive-by** | Thugs only | **6%** | 10% | 5% | Safest option |
| **Hack** | Bodyguards only | **8%** | 20% | 10% | Balanced defensive raid |
| **Invade HQ** | Any unit mix | **15%** | 35% | 25% | Maximum loot & casualties |

### Key Mechanics
- **Turn Regeneration**: **25 turns every 10 minutes (600s)**, starting with 25 turns and capping at **1,500 turns (10 hours)**.
- **24-Hour Protection**: New enterprises cannot be attacked for 24 hours. Attacking anyone during your own protection window forfeits your protection immediately.
- **Bounties**: Cost **2 turns** (+ `0.20 USDC` spend) → player chooses **+3 turns next cycle** OR **2 real USDC** from the segregated bounty pool.
- **Bot Thief**: Receives **3%** of all player USDC spend on hiring units and bounties (97% goes to the bounty pool); disguised in listings; maintains ~40% of average active player defense (min 8 Bodyguards + 6 Thugs); never attacks; slowly rebuilds from incoming funds; reducing its defending units to **0** pays the attacker its **entire remaining USDC balance** on top of normal attack loot, then resets its balance to `0`.
- **Scout**: Pay a USDC fee (min `0.50 USDC`, 0 turns, does not lift protection). Success chance scales linearly from **35%** (`0.50 USDC`) to **85%** (`5.00+ USDC`). Success reveals target defense power + exact USDC (fee → bounty pool); failure kills the scout and transfers **100% of the fee to the target**.

---

## Why the Design Is Fair & Stellar-Native

- **Fairness**: Percentage loot prevents instant player wipeouts; forfeit-on-attack prevents shielded bullying; ties favor defenders; failed scouts reward targets; and permissionless round settlement guarantees players can always reclaim 100% of their final USDC without admin intervention.
- **Stellar & Soroban Native**: Uses SEP-41 / SAC USDC directly (ready for Circle USDC on Stellar Mainnet), deterministic ledger timestamps for turns/protection/rounds, host-enforced `require_auth()`, SHA-256 host crypto, and Soroban's sub-cent fees and 5-second finality.

---

## Repository Structure

```text
mobsters-enterpise/
├── Cargo.toml                    # Soroban crate config (cdylib + rlib, release opt-level = "z")
├── rustfmt.toml                  # Formatting rules
├── LICENSE                       # MIT License (© 2026 mobsters-enterpise)
├── testnet-deployment.json       # Live Stellar Testnet deployment manifest & verified tx hashes
├── .github/workflows/ci.yml      # Automated CI: fmt, clippy, tests, WASM build
├── docs/
│   ├── RULES.md                  # Full game rules, tables, fairness & risk/reward guide
│   └── ARCHITECTURE.md           # Storage, footprint symmetry, CEI/reentrancy, solvency invariants
├── src/
│   ├── lib.rs                    # Main MobstersEnterpiseContract entrypoints
│   ├── types.rs                  # Game constants & contract structs/enums
│   ├── errors.rs                 # 26 explicit #[contracterror] variants
│   ├── storage.rs                # Instance/persistent/temporary storage & TTL helpers
│   ├── combat.rs                 # Deterministic combat, casualties & Bot Thief jackpot logic
│   └── events.rs                 # Fog-of-war safe #[contractevent] definitions
├── tests/
│   ├── common/mod.rs             # Shared test harness + strict 1:1 solvency assertions
│   ├── unit_tests.rs             # 10 unit tests covering every game rule, Bot Thief & Scout
│   ├── security_edge_tests.rs    # 9 adversarial exploit-regression, boundary & stress tests
│   └── fuzz_invariants.rs        # 250 randomized multi-player scenarios + 1,000-step formula fuzz
└── scripts/
    ├── test.sh                   # Format check + full unit/security/fuzz test run
    ├── build.sh                  # Optimized wasm32v1-none release build
    ├── deploy-testnet.sh         # Live Stellar Testnet SAC + contract deploy & 10-tx walkthrough
    └── verify-testnet.mjs        # Independent Horizon verification of every recorded tx hash
```

---

## Contract Interface (22 Exported Functions)

| Category | Function | Description |
| :--- | :--- | :--- |
| **Lifecycle** | `initialize(admin, usdc_token, bot_thief, bot_thief_name)` | Initializes Round 1 (72h) and spawns the disguised Bot Thief. |
| | `start_new_round()` | Admin starts next 72h round after all enterprises settle. |
| **Treasury** | `create_enterprise(owner, name, initial_deposit)` | Joins active round with real USDC deposit, 25 turns, 24h protection. |
| | `deposit_cash(owner, amount)` | Deposits additional real USDC into enterprise. |
| | `lock_cash(owner, amount)` | Voluntarily locks USDC until round settlement. |
| | `withdraw_cash(owner, amount)` | Immediately withdraws unlocked real USDC to player wallet. |
| | `fund_bounty_pool(funder, amount)` | Tops up the segregated USDC bounty pool. |
| | `settle_player(player)` | Permissionlessly settles final USDC balance after 72h round end. |
| **Gameplay** | `hire_units(owner, unit_type, amount)` | Spends turns + USDC (3% Bot Thief siphon, 97% bounty pool). |
| | `claim_bounty(owner, reward)` | Spends 2 turns + USDC for +3 next-cycle turns or 2 USDC. |
| | `attack(attacker, defender, method, sent_units)` | Executes Hack, Invade HQ, or Drive-by (incl. Bot Thief jackpot). |
| | `scout_enterprise(caller, target, fee_usdc)` | Pays USDC to infiltrate target (success: intel; fail: 100% fee to target). |
| | `maintain_bot_thief()` | Permissionless gradual Bot Thief defense rebuild tick (max 2 units). |
| **Views** | `get_config()` / `get_bounty_pool()` / `get_solvency()` | Inspect global state and live 1:1 USDC solvency. |
| | `list_enterprises()` / `get_public_enterprise(target)` | Fog-of-war safe public directory (hides cash & defense). |
| | `get_my_enterprise(owner)` / `preview_turns(owner)` | Owner-authenticated full enterprise state & accrued turns. |
| | `get_intel(viewer, target)` / `calculate_scout_chance_bps(fee)` | Read revealed fog-of-war intel and scout probability curve. |

---

## Security & Testing Spotlight

`mobsters-enterpise` was engineered and audited with Mainnet real-USDC safety as the top priority:

- **10 Unit Tests** (`tests/unit_tests.rs`): Initialization & disguised Bot Thief listing, USDC deposit/lock/withdraw, 25 turns/10 min + exact 1,500-turn (10h) cap, hiring + 3% siphon, BonusTurns & 2 USDC bounties, all 3 attack methods, protection forfeit-on-attack, Bot Thief 40% scaling + gradual rebuild + 0-unit wipeout jackpot, Scout fog-of-war (both success & failure paths + chance curve), and 72h round settlement + Round 2 lifecycle.
- **9 Adversarial Security, Boundary & Stress Tests** (`tests/security_edge_tests.rs`): Double-init rejection, missing-auth panic verification (without `mock_all_auths`), zero/negative & over-withdrawal rejection, bounty-pool insolvency isolation (proving player deposits are never touched), exact 24h (`86,399s` vs `86,400s`) and 72h (`259,199s` vs `259,200s`) boundaries, invalid unit mixes / self-attack / Bot Thief cannot attack, scout edge cases, 1-stroop dust & 100-year timestamp jump overflow safety, and a 15-player high-frequency round stress test.
- **2 Fuzz / Invariant Suites** (`tests/fuzz_invariants.rs`):
  - **250 randomized multi-player scenarios** executing arbitrary sequences of deposits, locks, withdrawals, hires, bounties, scouts, attacks (including Bot Thief wipeouts), and settlements — asserting **exact 1:1 USDC conservation down to the single stroop** at every checkpoint and after full round settlement.
  - **1,000-step monotonic probability fuzz test** on `calculate_scout_chance_bps`.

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
Expected output:
```text
running 2 tests   (tests/fuzz_invariants.rs)      -> 2 passed; 0 failed
running 9 tests   (tests/security_edge_tests.rs)  -> 9 passed; 0 failed
running 10 tests  (tests/unit_tests.rs)           -> 10 passed; 0 failed
=== [3/3] All mobsters-enterpise tests passed ===
```

### 2. Build the Optimized Soroban WASM
```bash
./scripts/build.sh
```
Expected output:
```text
Wasm File: target/wasm32v1-none/release/mobsters_enterpise.wasm (50694 bytes optimized)
Exported Functions: 22 found
✅ Build Complete
```

### 3. Verify the Live Stellar Testnet Deployment (Zero Setup Required)
```bash
node scripts/verify-testnet.mjs
```
Expected output:
```text
Verifying mobsters-enterpise on Stellar Testnet
Contract ID: CCJVTHIPEATZ43QQRLL54K7LTC2LTZ5XMCQFEECJCENJV26KRQOKN2W6
USDC SAC ID: CCYJHABQZGQP5GF5SRFH3KOU6OHM3JI2KYABD5YPEG4TMPYO4RIWYBJS
...
Verification Summary: 10/10 Testnet transactions verified live.
Recorded On-Chain Solvency: is_solvent=true | contract_usdc_balance=2400000000 | required_balance=2400000000
```

### 4. Deploy Your Own Fresh Testnet Instance (Optional)
```bash
./scripts/deploy-testnet.sh
```

---

## Live Stellar Testnet Deployment & Verified Transaction Hashes

- **Network**: Stellar Testnet (`https://soroban-testnet.stellar.org`)
- **mobsters-enterpise Contract ID**: [`CCJVTHIPEATZ43QQRLL54K7LTC2LTZ5XMCQFEECJCENJV26KRQOKN2W6`](https://stellar.expert/explorer/testnet/contract/CCJVTHIPEATZ43QQRLL54K7LTC2LTZ5XMCQFEECJCENJV26KRQOKN2W6)
- **Testnet USDC SAC Contract ID**: [`CCYJHABQZGQP5GF5SRFH3KOU6OHM3JI2KYABD5YPEG4TMPYO4RIWYBJS`](https://stellar.expert/explorer/testnet/contract/CCYJHABQZGQP5GF5SRFH3KOU6OHM3JI2KYABD5YPEG4TMPYO4RIWYBJS)
- **Live Solvency Check**: `is_solvent: true` (`contract_usdc_balance == required_balance == 240.0000000 USDC`)

| # | Action | Ledger | Verified Stellar Testnet Transaction |
| :-: | :--- | :---: | :--- |
| 1 | `initialize` (Round 1 + Velvet Syndicate Bot Thief) | `6508560` | [`db5df772…baa3`](https://stellar.expert/explorer/testnet/tx/db5df77243c087074b76e28ec112f4779471ec30e5352f574452de737cc2baa3) |
| 2 | `fund_bounty_pool` (50 USDC) | `6508561` | [`0a812aec…a5cd`](https://stellar.expert/explorer/testnet/tx/0a812aec955a2797fd341a4c82bba1aa4413790d55fd5a8c2c8d81d58937a5cd) |
| 3 | `create_enterprise` (Crimson Cartel, 100 USDC) | `6508562` | [`facbb499…244b`](https://stellar.expert/explorer/testnet/tx/facbb499d1517d8ff1516ec5c4d924ec4829185788eceb87da60620d5f0a244b) |
| 4 | `create_enterprise` (Harbor Syndicate, 100 USDC) | `6508563` | [`c2068e3b…7a1a`](https://stellar.expert/explorer/testnet/tx/c2068e3b6a8f4d8d16b71797859bb6c49c8128942b653e0b8ec7f1b9f6857a1a) |
| 5 | `hire_units` (5 Hitmen → 3% Bot Thief siphon) | `6508564` | [`82ebbf69…301c`](https://stellar.expert/explorer/testnet/tx/82ebbf698633f41711948180a04c85bd4d8aa576f703059af1cbd665aadd301c) |
| 6 | `hire_units` (6 Bodyguards → 3% Bot Thief siphon) | `6508565` | [`d5b34691…88d2`](https://stellar.expert/explorer/testnet/tx/d5b34691f3c5d680db6c2af2fb120ced068fa0f2af715020d407e80fa6f488d2) |
| 7 | `claim_bounty` (BonusTurns: +3 next cycle) | `6508566` | [`f8870038…4147`](https://stellar.expert/explorer/testnet/tx/f8870038b1719272bf06a3135eb44c18279735c146c451882377c16aaea34147) |
| 8 | `claim_bounty` (2 real USDC payout) | `6508567` | [`6afeae4e…d2bc`](https://stellar.expert/explorer/testnet/tx/6afeae4ede5fcd795ee705a5a26664bf3c1f931a577f773d4875dbd0fa9dd2bc) |
| 9 | `scout_enterprise` (2 USDC fog-of-war infiltration) | `6508568` | [`39f7fa63…cf30`](https://stellar.expert/explorer/testnet/tx/39f7fa63d3b370bb192cfcbac24620e6be8c8b82512fb07a86509e849efbcf30) |
| 10 | `withdraw_cash` (10 unlocked real USDC to wallet) | `6508569` | [`8f553f75…8a46`](https://stellar.expert/explorer/testnet/tx/8f553f7558554e6c8f9005a1ad9daf650c0829cbbd9274990ee0480b5f9a8a46) |

---

## License

MIT License — © 2026 mobsters-enterpise. See [LICENSE](LICENSE).
