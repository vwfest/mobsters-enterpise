# mobsters-enterprise — Technical Architecture & Security Design

This document details the Soroban smart-contract architecture, storage model, security invariants, and Stellar-specific engineering decisions behind **mobsters-enterprise**.

---

## 1. Module Layout

```text
src/
├── lib.rs       # Contract entrypoints, turn accrual, Bot Thief siphon/rebuild, Scout roll
├── types.rs     # Constants, enums, Enterprise, PublicEnterprise, ScoutIntel, GameConfig, SolvencyReport
├── errors.rs    # Explicit #[contracterror] Error enum (28 typed error codes)
├── storage.rs   # DataKey partitioning, TTL management, fixed-size StoredIntel, reentrancy lock
├── combat.rs    # Deterministic attack/defense power, loot %, casualty %, Bot Thief wipeout jackpot
└── events.rs    # Structured #[contractevent] definitions (fog-of-war safe)
```

---

## 2. How mobsters-enterprise Uses Stellar & Soroban Features

- **Native SEP-41 / Stellar Asset Contract (SAC) USDC**: Integrates directly with `soroban_sdk::token::Client`. On Stellar Mainnet this plugs straight into Circle's native USDC SAC (`7` decimals); on Testnet our deployment script wraps a real classic `USDC` asset into its native SAC.
- **Deterministic Ledger-Timestamp State Machine**: Turn regeneration (25 turns / 600s, capped at 1,500 turns), 12-hour new-player shield windows (off in the final 24 hours of a round), and exact 72-hour rounds all run lazily off `env.ledger().timestamp()` with zero off-chain keepers or cron bots required.
- **Soroban Authorization Framework**: Every state-mutating player or admin action enforces `require_auth()` at the host level, making account-abstraction wallets, multisigs, and hardware signers work seamlessly.
- **Sub-Cent Fees & 5-Second Finality**: Stellar's fast, low-cost execution makes Testnet USDC micro-skirmishes, scouting probes, and sub-dollar bounty fees economically viable on-chain.
- **SHA-256 Host Crypto**: Replay-resistant scout rolls use Soroban's native `env.crypto().sha256` host function over `(ledger_sequence, ledger_timestamp, scout_nonce, fee_usdc)`.

---

## 3. Storage Architecture & Soroban Footprint Symmetry

| Storage Tier | Keys | Purpose & TTL Policy |
| :--- | :--- | :--- |
| **Instance** | `DataKey::Config` | Global `GameConfig` (admin, USDC SAC, Bot Thief config, round bounds, accounting totals). Auto-extended to ~30 days when below ~7 days. |
| **Persistent** | `DataKey::Enterprise(round_id, owner)` | Per-round player & Bot Thief enterprises. Partitioned by `round_id` so historical round data stays auditable. Auto-extended to ~30 days. |
| **Persistent** | `DataKey::EnterpriseList(round_id)` | Ordered directory of round participants for `list_enterprises()` and Bot Thief average-defense scaling. |
| **Persistent** | `DataKey::Intel(round_id, viewer, target)` | Fixed-size `StoredIntel { revealed: bool, intel: ScoutIntel }` fog-of-war cache. |
| **Temporary** | `DataKey::ReentrancyLock` | Ephemeral single-invocation reentrancy mutex guarding all external SEP-41 token transfers. |

### Engineering Highlight: Symmetric Footprint & Write-Bytes for `scout_enterprise`
Because Soroban preflight simulation estimates exact storage footprints and `write_bytes` one ledger before execution, a naive branching write in `scout_enterprise` (writing `Intel` only on success and `target` only on failure) can fail on live networks if the ledger sequence advances between simulation and inclusion and flips the roll outcome.

`mobsters-enterprise` eliminates this class of live-network failure completely:
1. Both success and failure branches write the exact same set of storage keys (`Config`, `Enterprise(caller)`, `Enterprise(target)`, and `Intel(caller, target)`).
2. `DataKey::Intel` stores a fixed-size `StoredIntel { revealed: bool, intel: ScoutIntel }` struct so the serialized XDR byte length is **identical down to the single byte** whether `revealed` is `true` or `false`.

This was caught and verified directly against live Stellar Testnet!

---

## 4. Security & Solvency Invariants

1. **Strict 1:1 USDC Conservation Invariant**:
   ```text
   usdc_token.balance(&contract) == config.total_player_cash
                                  + config.bounty_pool
                                  + config.bot_thief_rebuild_budget
   ```
   - Verified on-chain at any time via `get_solvency()`.
   - Verified after every step in our 250-scenario randomized fuzz suite.
   - Player deposits are strictly isolated from `bounty_pool` and are **never** used to pay bounties (bounties pay perks, not USDC).

2. **Checks-Effects-Interactions (CEI) + Reentrancy Guard**:
   - Every token-transferring entrypoint (`create_enterprise`, `deposit_cash`, `withdraw_cash`, `fund_bounty_pool`, `settle_player`) acquires `DataKey::ReentrancyLock`, validates all preconditions, updates all internal accounting & storage, executes the external `token::Client::transfer`, and releases the lock.

3. **Checked Arithmetic Everywhere**:
   - All cash, turn, unit, percentage, and timestamp calculations use `checked_add`, `checked_sub`, `checked_mul`, or bounded saturating conversions. Zero `unwrap()` on user-controlled arithmetic.

4. **Syndicate Rank Anti-Smurf & Fog-of-War Invariant**:
   - `Enterprise.peak_power` is monotonically non-decreasing within a round (`peak_power >= compute_power_rating(enterprise)`), enforcing `effective_power = max(current_power, peak_power / 2)`.
   - `PublicEnterprise` exposes only `rank_tier: u32` (`1..=5`), preserving strict Fog of War (zero exact defense power, unit mix, or USDC balance leaked).
   - `attack()` enforces `can_attack_by_rank()` before protection forfeiture so rejected rank-gap calls never mutate state.

5. **Permissionless Round Settlement**:
   - After `round_end`, anyone can trigger `settle_player(player)` and funds always transfer strictly to `enterprise.owner`. Even if the admin disappears, 100% of player USDC is recoverable with zero bottleneck.

---

## 5. Honest Fog-of-War Scope & v2 Roadmap

`mobsters-enterprise` enforces fog-of-war strictly at the **smart-contract API and event layer**:
- `list_enterprises()` and `get_public_enterprise()` never return `cash`, unit counts, or `defense_power`, and never flag which syndicate is the Bot Thief.
- `get_my_enterprise(owner)` and `get_intel(viewer, target)` require `require_auth()`.
- Public events (`AttackResolvedEvent`, `ScoutAttemptedEvent`, `EnterpriseCreatedEvent`) never emit hidden balances or unrevealed defense power.
- Failed attacks return `revealed_defense_power: None` and `revealed_defender_cash: None`.

**Transparency note for judges**: Like any transparent L1 ledger (Ethereum, Solana, Stellar), raw persistent ledger entries can still be inspected off-chain by an archive node operator. For a v2 Mainnet roadmap, hidden unit commitments and defense power can be upgraded to a commit-reveal / Groth16 ZK-proof scheme using Soroban's native BN254/BLS12-381 host functions while preserving the exact same game rules and client UX.

## Gameplay action limits

Gameplay writes through /api/custodial, /api/attacks, and /api/deposit-cap use a token bucket per signed-in player: the Google subject or the verified wallet address. Each player can make a burst of 3 actions, and the bucket refills 3 actions per second. A separate ceiling of 120 accepted actions per rolling minute for each player on each endpoint protects against abuse. Status reads do not consume action tokens. Anonymous requests remain limited by IP.

These limits are stored in memory per Vercel serverless instance. Instances do not share this state, and a cold start resets it. This is acceptable for the Testnet beta.

In the UI, only the control that started an action is disabled while that action is pending. Different custodial actions can be clicked while another is pending; the browser sends them in order because transactions from the same Stellar account require consecutive sequence numbers.


---

## v2 Storage, Pagination & Leaderboard Architecture

- **Active v2 Contract:** `CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH` (WASM hash `4a001d0fe5ec6ec41e782499998859dc5ce9325a1c046d8b0214777511a5bed4`).
- **Retired v1 Contract:** `CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA` (read-only / `withdraw_cash` legacy vault support only).
- **O(1) Sybil & Paginated Storage:** `GameConfig` tracks `qualified_human_count` and `qualified_total_defense` in O(1) without scanning all enterprises. Public listing supports bounded pagination via `list_enterprises_page`.
- **Claim-Based Round Settlement:** `finalize_round_jackpot` snapshots per-tier winners and reserves `unclaimed_jackpot_reserve` so players and `dev_fee_address` claim payouts in O(1) (`claim_jackpot` / `claim_dev_fee`) with zero unbounded payout loops.
- **Public Leaderboard API:** `GET /api/leaderboard` simulates read-only `get_config` and `get_tier_leaderboard` against Soroban Testnet RPC, caches per contract ID for 45s, rate-limits per IP, and strips all wallet addresses and HTML before returning public tier prizes and Strategy Scores.
- **Contract-ID Namespacing:** Browser localStorage keys (`mobsters_enterpise_*_<contract_ns>`), HMAC rival keys, leaderboard cache, and custodial request hashes are all namespaced by contract ID so v1 state never leaks into v2.
