# mobsters-enterprise — Game Rules & Balance Guide

Welcome to **mobsters-enterprise**, a Testnet USDC on-chain strategy game built on **Stellar Soroban**. Every dollar inside an enterprise is backed 1:1 by Testnet USDC held in the smart contract, and every rule is enforced deterministically on-chain.

---

## 1. Testnet USDC Cash, Locks, and Withdrawals

- **Testnet USDC at all times**: Players join a round by calling `create_enterprise(owner, name, initial_deposit)` with Testnet USDC (7 decimals: `1 USDC = 10,000,000 stroops`). Players can top up anytime during an active round via `deposit_cash`.
- **Withdraw when unlocked**: Any unlocked balance (`cash - locked_cash`) can be withdrawn back to the player's wallet immediately via `withdraw_cash` — no admin approval required.
- **Optional commitment lock**: Players may voluntarily lock part of their bankroll until round settlement using `lock_cash`. Locked cash is automatically released when the 72-hour round ends and `settle_player` pays out 100% of the player's final balance.
- **Zero-custody guarantee**: All player balances, the USDC bounty pool, and the Bot Thief's rebuild reserve are strictly segregated and verified 1:1 against the contract's live USDC balance via `get_solvency()`.

---

## 2. Turn Economy

- **Regeneration**: Every **10 minutes (600 seconds)**, each active enterprise receives **25 turns**.
- **Starting turns**: New enterprises begin with **25 turns** (one full cycle) so players can act immediately upon joining.
- **10-hour cap**: Turns max out at **1,500 turns** (`10 hours = 60 cycles × 25 turns/cycle`). Players who stay active spend turns efficiently rather than hoarding indefinitely.
- **Fractional time preserved**: Turn accrual tracks exact 600-second cycle boundaries so partial minutes are never lost when you hire units or run bounties.

---

## 3. Hiring Units

Players spend **turns** plus a small per-unit USDC fee (default `0.10 USDC / unit`) to hire three distinct unit classes:

| Unit Type | Turn Cost | Attack Power | Defense Power | Strategic Role |
| :--- | :---: | :---: | :---: | :--- |
| **Hitman** | 2 turns | **10** | 2 | High-impact offensive specialist (Invade HQ) |
| **Thug** | 1 turn | **5** | **5** | Cost-efficient all-rounder; **required for Drive-by** |
| **Bodyguard** | 2 turns | 2 | **10** | Premier defensive wall; **required for Hack** |

> **Where does the USDC spend go?**
> **3%** of every USDC amount spent on hiring units or bounties is siphoned to the disguised **Bot Thief** enterprise. The remaining **97%** flows directly into the segregated **USDC Bounty Pool**, building a segregated reserve (bounties pay perks, never USDC).

---

## 4. 12-Hour New-Enterprise Protection

- Every newly created enterprise starts with **12 hours (43,200 seconds)** of attack protection.
- **No attacks allowed** against a protected enterprise (`Error::TargetProtected`).
- **Anti-griefing forfeit rule**: If a protected owner attacks *anyone* during their 12-hour window, their own protection **ends immediately** (`protection_until = now`). You cannot hide behind beginner protection while raiding other players.
- **Scouting exception**: Scouting does **not** count as an attack and does **not** lift your 12-hour protection.
- **Final 24 hours: shields down**: During the last 24 hours of each 72-hour round (`now >= round_end - 24h`), the new-enterprise shield no longer stops attacks, so any enterprise can be raided. Enterprises created during that window get no shield (`protection_until = now`). Syndicate Rank (±1 tier) protection still applies, and scouting is unaffected.

---

## 5. Combat & Attack Methods

Once a defender's 12-hour protection has expired, any rival enterprise may attack using one of three methods:

| Attack Method | Allowed Units | Winner Cash Loot | Attacker Unit Loss | Defender Unit Loss | Risk / Reward Profile |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Drive-by** | **Thugs only** | **6%** of defender cash | **10%** of sent units | **5%** of defending units | **Safest option** — lowest attrition, steady raids |
| **Hack** | **Bodyguards only** | **8%** of defender cash | **20%** of sent units | **10%** of defending units | **Medium risk** — turns defensive units into surgical raiders |
| **Invade HQ** | **Any mix of units** | **15%** of defender cash | **35%** of sent units | **25%** of defending units | **High risk / high reward** — maximum loot & garrison devastation |

### Combat Resolution Rules
1. **Power Calculation**:
   - `attack_power = sent_hitmen × 10 + sent_thugs × 5 + sent_bodyguards × 2`
   - `defense_power = def_hitmen × 2 + def_thugs × 5 + def_bodyguards × 10`
2. **Winner**: Attacker wins strictly when `attack_power > defense_power`. Ties hold for the defender.
3. **Percentage Cash Loot**: All cash transfers are exact integer percentages of the defender's **current** USDC balance (`defender.cash × pct / 100`). If the defender holds, `0 USDC` is stolen.
4. **Casualties**: Both sides suffer casualties according to the attack method's loss percentages regardless of winner, so reckless attacks against stronger garrisons are genuinely costly. Casualty math uses ceiling division (`ceil(units × loss_pct / 100)`) so exact multiples remain exact while small remaining stacks (1–3 units) can still be wiped out to 0.

---

## 6. Bounties

- **Cost**: **2 turns** (plus the configurable bounty USDC fee, default `0.50 USDC`, split 3% to Bot Thief / 97% to Bounty Pool).
- **Daily limits**: `BonusTurns` and `AttackBoost` share one **Daily pick** cooldown of 24 hours; `DefenseBoost` has its **own separate** 24-hour cooldown. A second claim inside the window fails with `Error::BountyCooldownActive` and changes nothing. The cooldown is stored on the enterprise record for the current round, so it starts fresh in a new round.
- **Player Choice of Perk** (bounties never pay USDC):
  - **`BonusTurns`**: Credits **+100 bonus turns** on your very next 10-minute turn cycle.
  - **`AttackBoost`**: **+15% attack power** for 5 minutes from the claim.
  - **`DefenseBoost`**: **+15% defense power** for 5 minutes from the claim.
- **Boost math**: `power * 11_500 / 10_000`, rounded down. A boost is set to claim time + 5 min and never stacks above +15%. Boosts do not affect Syndicate Rank or `peak_power`, which always use base power. Boost expiry times are intentionally public in `PublicEnterprise` so the name glow is verifiable on-chain; scouting or a winning attack reveals the defender's effective (boosted) defense power.

---

## 7. The Bot Thief (Disguised Syndicate & Jackpot)

The **Bot Thief** is an autonomous on-chain syndicate that adds a dynamic PvPvE jackpot layer to every round:

- **Disguised as a normal player**: Appears in `list_enterprises()` under a normal syndicate name (e.g., *"Velvet Syndicate"*) with its own address, units, protection timer, and Testnet USDC balance.
- **3% Siphon**: Receives **3%** of every USDC amount spent by players on hiring units or bounties.
- **Defense Maintenance**:
  - Maintains a target defense equal to **~40% of the average active human player's defense power**, with a **minimum floor of 8 Bodyguards + 6 Thugs** (`110` defense power).
  - **Never initiates attacks** (`Error::BotThiefCannotAttack`).
  - When damaged below its target defense, allocates **25%** of incoming 3% siphon funds into a rebuild budget to **slowly rebuild** (at most **2 units per tick**) so players have a real window to coordinate or finish a wipeout.
- **Full Wipeout Jackpot**:
  - Attacking the Bot Thief normally awards the standard percentage loot (6% / 8% / 15%).
  - If an attacker reduces the Bot Thief's total defending units (`hitmen + thugs + bodyguards`) to **exactly 0**, that attacker wins the **entire remaining Bot Thief USDC balance** as a bonus jackpot **in addition to** the normal attack reward!
  - Immediately after payout, the Bot Thief's USDC balance resets to `0` and it begins gradually rebuilding defense as new siphon funds arrive.

---

## 8. Scouting & Fog-of-War Intel

Information is a weapon in `mobsters-enterprise`:

- **Hidden by default**: Public listings (`list_enterprises`, `get_public_enterprise`) expose only public syndicate metadata (address, name, protection status, win/loss record). Another player's **defense power** and **exact USDC balance** are hidden until you uncover them.
- **How intel is revealed**:
  1. **Successful Scout** (`scout_enterprise(caller, target, fee_usdc)`), OR
  2. **Winning an Attack** (`attack` when `attacker_won == true` automatically records the defender's post-combat defense power & exact USDC balance). Losing an attack reveals **nothing**.
- **Scout Mechanics**:
  - Costs **0 turns**, does **not** count as an attack, and does **not** lift your 12-hour protection.
  - **Success**: Scout survives, you learn the target's exact `defense_power` and `cash` (saved in `get_intel(you, target)`), and the scout fee routes to the USDC bounty pool.
  - **Failure**: Scout is caught and killed, **100% of the scout fee is transferred directly to the target's USDC balance**, and no intel is revealed.

### Scout Success Chance Formula

Base success probability scales linearly with the USDC fee you commit, from **35%** at the minimum fee (`0.50 USDC`) up to a hard cap of **85%** at `5.00+ USDC`. In v2, each target Syndicate Rank tier above Tier 1 reduces the chance by **5%** (500 bps), floored at **15%** (1,500 bps). Scout intel expires after **6 hours** (21,600 seconds):

```text
base_bps   = 3500 + ((clamped_fee - min_fee) × 5000) / (9 × min_fee)
chance_bps = clamp(base_bps - (target_rank_tier - 1) × 500, 1500, 8500)
```

| Scout Fee (USDC) | Success Chance | Risk / Reward |
| :---: | :---: | :--- |
| `0.50 USDC` (min) | **35.00%** | Cheap probe, high chance of paying the target |
| `1.50 USDC` | **46.11%** | Moderate intel investment |
| `2.75 USDC` | **60.00%** | Balanced infiltration |
| `5.00+ USDC` (cap) | **85.00%** | Maximum reliability — still carries a 15% ambush risk |

---

## 8b. Syndicate Rank Tiers & Fair-Play Protection

To prevent large high-defense accounts from farming new or smaller players while keeping **Fog of War** completely intact, every enterprise has a public **Syndicate Rank Tier (`1..=5`)** derived from its total Offense + Defense power:

- **Power Rating** = `total_attack_power + total_defense_power` (Hitman = 12, Thug = 10, Bodyguard = 12).
- **Anti-Smurfing Floor**: `effective_power = max(current_power, peak_power / 2)` where `peak_power` tracks the highest power reached in the current round. Whales cannot intentionally shed units to drop into Tier 1 and prey on beginners.

| Tier | Title | Effective Power (ATK + DEF) | Downward Raid Limit | Punching Up |
| :---: | :--- | :---: | :---: | :--- |
| **1** | Street Runner | `0 – 199` | Tier 1+ | Allowed (any tier) |
| **2** | Enforcer | `200 – 599` | Tier 1+ | Allowed (any tier) |
| **3** | Capo | `600 – 1,499` | Tier 2+ | Allowed (any tier) |
| **4** | Underboss | `1,500 – 3,499` | Tier 3+ | Allowed (any tier) |
| **5** | Don | `3,500+` | Tier 4+ | Allowed (any tier) |

- **Downward protection (±1 tier)**: Attacking a human rival more than 1 Rank Tier below you is rejected on-chain with `Error::RankGapTooLarge` (without forfeiting your 12h protection).
- **Punching UP allowed**: Lower-tier syndicates can always raid higher-tier rivals if they choose to take the risk.
- **Bot Thief & Scouting**: The disguised Bot Thief displays a normal public `rank_tier` matching its live garrison and remains attackable by all tiers so the entire city can compete for the jackpot. Scouting is unrestricted across all tiers.

---

## 9. 72-Hour Rounds & Final Settlement

- Every round lasts **exactly 3 days (72 hours = 259,200 seconds)**.
- Once `now >= round_end`, all gameplay actions close (`Error::RoundEnded`).
- **Permissionless settlement**: Anyone can call `settle_player(player)` after `round_end`. For human players, 100% of their final USDC balance (including any previously locked cash) is transferred straight to their wallet. For the Bot Thief, any un-won remaining cash rolls into the bounty pool for future rounds.
- Once every enterprise in the round is settled, the admin can call `start_new_round()` to launch the next 72-hour round with a fresh Bot Thief syndicate.

---

## 10. Why the Design Is Fair & Balanced

1. **No instant wipeouts**: Loot is always a percentage of current balance (6% / 8% / 15%), so a single raid can never zero out a human player's entire deposit.
2. **No beginner-shield bullying**: New enterprises get 12 hours to build safely, but striking early forfeits protection immediately.
3. **Genuine risk/reward across all three attacks**: Drive-by is safest (6% loot, 10% loss), Hack lets defensive Bodyguard builds raid for 8%, and Invade HQ offers 15% loot at a steep 35% casualty rate.
4. **Fog-of-war + paid scouting**: Blindly invading a fortified rival risks 35% casualties; scouting lets you verify targets first, while failed scouts reward defenders with 100% of the scout fee.
5. **Organic PvPvE jackpot**: The disguised Bot Thief accumulates 3% of player spend into a Testnet USDC pot, rewarding players who identify it via scouting and coordinate a 0-unit wipeout.


---

## v2 Jackpot, Strategy Score & Combat Rules

- **Jackpot Distribution (10% Dev / 90% Tier Winners):** At round end, 10% of `bounty_pool` is reserved for `dev_fee_address` upkeep and 90% is split across the 5 peak-power tiers: **Tier 5 (35%)**, **Tier 4 (25%)**, **Tier 3 (18%)**, **Tier 2 (12%)**, **Tier 1 (10%)**. Ties split evenly; dust and empty-tier shares roll over into the next round.
- **Strategy Score:** Net raid USDC (won minus lost) + power-weighted win bonus + defense-hold bonus. Spending/hiring/depositing earns 0 points. Raiding the Bot Thief awards 0 Strategy Score and never grants Revenge.
- **Peak-Power Tiers:** `peak_tier` is monotonic within a round so strong syndicates cannot dump units to win an easier tier.
- **Shields:** New enterprises receive a **12-hour shield**, disabled during the **final 24 hours** of each 72-hour round. Attacking any target while shielded immediately ends your own shield.
- **Attack Cost & Cooldown:** Each attack costs **3 turns** and triggers a **1-hour per-target cooldown** (3,600s).
- **12-Hour Revenge:** Human raids grant the defender a single 12-hour Revenge hit at any tier, bypassing the 1-hour cooldown once for full Strategy Score. Revenge hits do not trigger further revenge.
- **Scouting:** Target-tier-adjusted success probability capped at **85%** (never 100%) using Soroban host PRNG; intel expires after **6 hours** (21,600s).
- **Sybil Resistance:** Below-threshold accounts cannot farm Strategy Score or distort Bot Thief defense scaling.
