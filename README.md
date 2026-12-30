# mobsters-enterpise

> **A real-USDC Soroban strategy game with fog-of-war scouting and a disguised autonomous Bot Thief jackpot — built for the Stellar Hacks: Full Orbit hackathon.**

[![Network](https://img.shields.io/badge/Stellar-Soroban%20Testnet%20Live-blue)](https://stellar.expert/explorer/testnet/contract/CDSEANISRTBJ4A7U56CC4Z4UMZS2QR3F6NGPWIK5ODHCHROGY6TAFCPP)
[![Tests](https://img.shields.io/badge/Tests-25%20Rust%20%2B%2056%20Web%20Passing%20%2B%20Fuzz-brightgreen)](#security--testing-spotlight)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Overview

**mobsters-enterpise** brings classic territory-and-syndicate strategy games on-chain with **real 1:1 USDC stakes**, deterministic ledger-driven gameplay, and zero off-chain servers:

- **Real USDC at all times**: Deposit real SEP-41 / SAC USDC to launch your syndicate, raid rival enterprises for percentage cash loot, and withdraw unlocked USDC straight to your wallet at any time.
- **Tactical turn & unit economy**: Earn **25 turns every 10 minutes** (capped at **1,500 turns / 10 hours**) to hire **Hitmen**, **Thugs**, and **Bodyguards**, or run **bounties** (2 turns + 0.50 USDC, once per 24 hours) for a perk: +100 bonus turns, +15% attack for 5 min, or +15% defense for 5 min.
- **Three distinct attack methods**: Choose between surgical **Drive-by** raids (Thugs only, safest), **Hack** operations (Bodyguards only, medium risk), or all-out **Invade HQ** assaults (any mix, 15% loot / 35% risk).
- **Disguised Bot Thief jackpot**: An autonomous syndicate blends into public listings, siphons **3%** of all player USDC spent on hiring & bounties, maintains ~40% of average active player defense (minimum 8 Bodyguards + 6 Thugs), gradually rebuilds after losses, and pays out its **entire remaining USDC pot** as a bonus jackpot if reduced to **0 defending units**.
- **Syndicate Rank fair-play tiers**: Every enterprise earns a public Rank Tier (1–5) from its Offense + Defense power rating with **±1 tier downward protection** (big accounts cannot farm smaller players), **punching up allowed**, an anti-smurfing `peak_power / 2` floor, and full Bot Thief + scouting openness.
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
- **Bounties**: Cost **2 turns** (+ `0.50 USDC` spend, split 3% Bot Thief / 97% bounty pool) → player chooses one perk: **+100 turns next cycle**, **+15% attack power for 5 min**, or **+15% defense power for 5 min**. **Limits: Bonus Turns and Attack Boost share 1 "Daily pick" claim per 24 hours; Defense Boost has its own separate 24-hour cooldown** (`Error::BountyCooldownActive`). Bounties never pay USDC out of the bounty pool. Boosts round down, never stack, and never affect Syndicate Rank (rank uses base power). The cooldown is stored per round, so it starts fresh in a new round.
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
├── ci/ci.yml                     # Automated CI: fmt, clippy, tests, WASM build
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
│   ├── unit_tests.rs             # 12 unit tests covering every game rule, Syndicate Rank, Bot Thief & Scout
│   ├── security_edge_tests.rs    # 11 adversarial exploit-regression, rank-gap, boundary & stress tests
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
| | `claim_bounty(owner, reward)` | Spends 2 turns + 0.50 USDC for one perk (+100 next-cycle turns, +15% attack 5 min, or +15% defense 5 min); 1 claim per 24h. |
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

- **12 Unit Tests** (`tests/unit_tests.rs`): Initialization & disguised Bot Thief listing, USDC deposit/lock/withdraw, 25 turns/10 min + exact 1,500-turn (10h) cap, hiring + 3% siphon, BonusTurns & AttackBoost bounties, all 3 attack methods, Syndicate Rank tier progression & punching up, protection forfeit-on-attack, Bot Thief 40% scaling + gradual rebuild + 0-unit wipeout jackpot, Scout fog-of-war (both success & failure paths + chance curve), and 72h round settlement + Round 2 lifecycle.
- **11 Adversarial Security, Boundary & Stress Tests** (`tests/security_edge_tests.rs`): Double-init rejection, missing-auth panic verification (without `mock_all_auths`), zero/negative & over-withdrawal rejection, bounty-pool insolvency isolation (proving player deposits are never touched), exact 24h (`86,399s` vs `86,400s`) and 72h (`259,199s` vs `259,200s`) boundaries, ±1 tier downward protection (`Error::RankGapTooLarge`) & anti-smurf `peak_power / 2` floor checks, invalid unit mixes / self-attack / Bot Thief cannot attack, scout edge cases, 1-stroop dust & 100-year timestamp jump overflow safety, and a 15-player high-frequency round stress test.
- **2 Fuzz / Invariant Suites** (`tests/fuzz_invariants.rs`):
  - **250 randomized multi-player scenarios** executing arbitrary sequences of deposits, locks, withdrawals, hires, bounties, scouts, attacks (including Bot Thief wipeouts), and settlements — asserting **exact 1:1 USDC conservation down to the single stroop** at every checkpoint and after full round settlement.
  - **1,000-step monotonic probability fuzz test** on `calculate_scout_chance_bps`.
- **56 Web Engine, UI & Live Backend Tests** (`apps/web/tests/`): Covers game engine parity + 250-scenario USDC stroop conservation fuzzing, Syndicate Rank tiers, live turn regen countdowns, Who's Online & Past Attacks, and adversarial API security tests (XSS rejection, self-attack blocking, oversized JSON > 2 KB rejection, per-IP rate limiting, Fog-of-War field stripping, offline graceful fallback, and 100 randomized API fuzz inputs).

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
running 11 tests  (tests/security_edge_tests.rs)  -> 11 passed; 0 failed
running 12 tests  (tests/unit_tests.rs)           -> 12 passed; 0 failed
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
Contract ID: CDSEANISRTBJ4A7U56CC4Z4UMZS2QR3F6NGPWIK5ODHCHROGY6TAFCPP
USDC SAC ID: CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE
...
Verification Summary: 10/10 Testnet transactions verified live.
Recorded On-Chain Solvency: is_solvent=true | contract_usdc_balance=2400000000 | required_balance=2400000000
```

### 4. Web UI & Live Backend Quick-Start
```bash
cd apps/web
npm install
npm test      # 56/56 Vitest unit, security, edge-case & fuzz tests
npm run dev   # Opens the playable web UI locally (graceful Local Sandbox fallback if Supabase env vars are unset)
```

#### Honest Architecture Note (On-Chain Proof + Sandbox + Live Sync)
- **Stellar Testnet Soroban Contract (`CDSEANISRTBJ4A7U56CC4Z4UMZS2QR3F6NGPWIK5ODHCHROGY6TAFCPP`)**: Authoritative on-chain game rules, 1:1 USDC solvency, Syndicate Rank enforcement, Fog-of-War scouting, and Bot Thief jackpot — verified live via `node scripts/verify-testnet.mjs`.
- **Playable Web UI (`apps/web`)**: Runs a deterministic local **Sandbox** mirroring the exact Soroban rules in browser storage so judges and players can test every loop immediately with zero wallet friction or real-money risk.
- **Cross-Device Live Presence & Past Attacks Backend (`apps/web/api/` + Supabase)**: Vercel Serverless API routes (`/api/presence` and `/api/attacks`) sync active player presence (`me_presence`) and battle logs (`me_attacks`) across devices via a dedicated Supabase Postgres database with forced Row-Level Security (server-only access via `SUPABASE_SERVICE_ROLE_KEY`, no public policies, zero Fog-of-War leakage). If Supabase env vars are omitted in local dev or offline testing, the API routes cleanly return `{ configured: false, mode: "local" }` and the UI falls back to local browser presence without errors.

### 5. Deploy Your Own Fresh Testnet Instance (Optional)
```bash
./scripts/deploy-testnet.sh
```

---

## Live Stellar Testnet Deployment & Verified Transaction Hashes

- **Network**: Stellar Testnet (`https://soroban-testnet.stellar.org`)
- **mobsters-enterpise Contract ID**: [`CDSEANISRTBJ4A7U56CC4Z4UMZS2QR3F6NGPWIK5ODHCHROGY6TAFCPP`](https://stellar.expert/explorer/testnet/contract/CDSEANISRTBJ4A7U56CC4Z4UMZS2QR3F6NGPWIK5ODHCHROGY6TAFCPP)
- **Testnet USDC SAC Contract ID**: [`CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE`](https://stellar.expert/explorer/testnet/contract/CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE)
- **Live Solvency Check**: `is_solvent: true` (`contract_usdc_balance == required_balance == 240.0000000 USDC`)

| # | Action | Ledger | Verified Stellar Testnet Transaction |
| :-: | :--- | :---: | :--- |
| 1 | `initialize` (Round 1 + Velvet Syndicate Bot Thief) | `6519176` | [`eff6e105…a6b4`](https://stellar.expert/explorer/testnet/tx/eff6e105820a536eab1be00999d5c129db0a099695b28877310e16913b95a6b4) |
| 2 | `fund_bounty_pool` (50 USDC) | `6519177` | [`10f13872…dd54`](https://stellar.expert/explorer/testnet/tx/10f138725c4e4ab4b09ccf77c6bd0b72a2bcaf35c0c6ec5bf95df323b8eddd54) |
| 3 | `create_enterprise` (Crimson Cartel, 100 USDC) | `6519178` | [`d3581669…6746`](https://stellar.expert/explorer/testnet/tx/d35816690ded49d6d448f0003cdc6a02b667badc8bb712f82b8e33fbc36e6746) |
| 4 | `create_enterprise` (Harbor Syndicate, 100 USDC) | `6519179` | [`a921145a…01fa`](https://stellar.expert/explorer/testnet/tx/a921145a2c8812e99a83136f5498c7a2d986c7787ec6b408902aae8b9fec01fa) |
| 5 | `hire_units` (5 Hitmen → 3% Bot Thief siphon) | `6519180` | [`d215c32f…2107`](https://stellar.expert/explorer/testnet/tx/d215c32f292a92723b645ef86d7f969cebaa1f9d3d54f8abffbb4011269d2107) |
| 6 | `hire_units` (6 Bodyguards → 3% Bot Thief siphon) | `6519181` | [`7a12a938…3dc4`](https://stellar.expert/explorer/testnet/tx/7a12a938b20567033a3f7888c79db8979fe51d02ab19505b68c1b3d230f63dc4) |
| 7 | `claim_bounty` (BonusTurns: +100 next cycle) | `6519182` | [`b1ddb0a5…eb93`](https://stellar.expert/explorer/testnet/tx/b1ddb0a5788181f25a3c52a422f27c1f653fc9921771780fb3a7cca99eebeb93) |
| 8 | `claim_bounty` (AttackBoost: +15% attack for 5 min) | `6519183` | [`11ceb914…9977`](https://stellar.expert/explorer/testnet/tx/11ceb9145b306472bb5d1a16daffaadc1ea6bab9ba8fbfc46abbb1798e709977) |
| 9 | `scout_enterprise` (2 USDC fog-of-war infiltration) | `6519184` | [`4c587b6f…3311`](https://stellar.expert/explorer/testnet/tx/4c587b6fc80f5811486c07f53a62de0133bee413b41ba91ba1a79387dbe53311) |
| 10 | `withdraw_cash` (10 unlocked real USDC to wallet) | `6519185` | [`59322cd9…75ec`](https://stellar.expert/explorer/testnet/tx/59322cd9140d778888d45893a3c0e2548dc71461ce5adbdbf61b0137070d75ec) |

---

## Player Accounts, Privacy & Beta Features

- **Required usernames**: Every player picks a unique username (3–20 characters, case-insensitive uniqueness) before joining Live Sync. Public lists show usernames, never wallet addresses.
- **Hidden wallets**: `/api/presence` and `/api/attacks` return opaque per-player ids (`p_…`) instead of Stellar `G…` addresses. The presence and attacks tables are server-only (Row-Level Security on, no public policies).
- **Signed wallet sessions**: Wallet sign-in uses a one-time nonce and a signed message that never approves a transaction. The server issues an HttpOnly, HMAC-signed session cookie (`ME_SESSION_SECRET`); writes to presence, attacks, usernames and the deposit log require a valid session and reject cross-site requests.
- **Google sign-in (coming online)**: Google sign-in through Supabase Auth (PKCE) is built in, with server-side verification of the Google identity token and one-to-one linking between a Google account and a wallet. The button stays hidden until the Supabase Google provider and public anon key are configured.
- **Game-held Testnet accounts**: Google-only players can get a Stellar **Testnet** account held by the game server. Keys are generated server-side and stored only as AES-256-GCM ciphertext (`ME_CUSTODY_KEY`), bound to the player. The server builds and signs only allowlisted Testnet contract calls, uses idempotency keys with lease recovery, and gives every transaction a short time bound so an unknown send cannot land later.
- **Starter packs**: A Google-signed-in player can claim one **Beta starter pack of 100 Test USDC** (no real value), sent from a server-held distributor account. Limit: one pack per Google account and 50 packs per UTC day, enforced atomically in Postgres. Unknown send results are recovered by checking the saved transaction hash on-chain, never by sending twice.
- **$1,000 round deposit cap**: The website limits deposits to **$1,000 of Test USDC per player per round**. Custodial deposits reserve their amount atomically (advisory lock per wallet and round) before sending, so concurrent deposits cannot exceed the cap.
- **Judges demo**: `/judges` stays a separate local sandbox with no sign-in and no backend API calls.
- **One-click Testnet redeploy script**: `scripts/redeploy-testnet.sh` rebuilds, deploys and initializes the contract, sets up the Test USDC asset, funds the bounty pool, runs the standard demo transactions, checks solvency, and rewrites the contract and SAC ids in `testnet-deployment.json`, this README and the web config. It is **dry-run by default** (add `--execute` to run), refuses any network other than Testnet, refers to Stellar CLI identities by name only, and records progress in a local state file so a re-run can resume safely.

```bash
./scripts/redeploy-testnet.sh --admin <identity> --issuer <identity> --bot <identity> --alice <identity> --bob <identity>            # dry run
./scripts/redeploy-testnet.sh --admin <identity> --issuer <identity> --bot <identity> --alice <identity> --bob <identity> --execute  # perform the reset
node --experimental-strip-types --test scripts/tests/redeployScript.test.ts   # config-rewrite tests
```

Server environment variables used by these features: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ME_SESSION_SECRET`, `ME_CUSTODY_KEY`, `ME_DISTRIBUTOR_SECRET`, `ME_DISTRIBUTOR_PUBLIC`, and (once Google sign-in is enabled) `SUPABASE_ANON_KEY`. Secrets are never committed.

---

## License

MIT License — © 2026 mobsters-enterpise. See [LICENSE](LICENSE).

## One profile for wallet and Google sign-in

When a verified wallet player signs in with Google in the same browser, Google is linked to the existing wallet profile. If the wallet session expired, the player verifies the wallet again before linking. Only Google-only players receive a game-held Testnet account.

Players who already have separate Google and wallet profiles can choose **Merge into your wallet profile**. The wallet username is kept (or the Google username, if the wallet never had one), and any extra Google username is retired. The previous game-held Testnet account remains dormant; no funds are moved.

Deployment requires the additive migration supabase/migrations/20261231_google_single_profile.sql before releasing this version.
