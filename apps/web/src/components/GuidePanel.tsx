import React from "react";
import { RANK_TIER_LIST } from "../engine/constants";
import { PROJECT_NAME } from "../engine/constants";
import type { PageKey } from "../engine/router";
import {
  BodyguardArt,
  ClockArt,
  HitmanArt,
  ScoutEyeArt,
  ShieldArt,
  ThugArt,
  VaultArt,
} from "./Icons";

interface GuidePanelProps {
  onNavigate: (page: PageKey) => void;
}

export const GuidePanel: React.FC<GuidePanelProps> = ({ onNavigate }) => {
  return (
    <div className="panel-grid">
      {/* Intro Banner */}
      <section className="card gold-border span-12">
        <div className="card-header">
          <div>
            <div className="guide-kicker">60-Second Visual Guide</div>
            <h2 className="card-title" style={{ fontSize: "1.35rem", marginTop: 4 }}>
              How to Play {PROJECT_NAME}
            </h2>
            <p className="card-sub" style={{ marginTop: 6, maxWidth: 740, lineHeight: 1.55 }}>
              Run a rival syndicate over a <strong>3-day (72-hour) round</strong> backed by Testnet USDC.
              Build your crew, spy through the fog of war, raid rivals for their cash, and hunt down the hidden
              <strong> Bot Thief</strong> before the clock hits zero.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-gold" onClick={() => onNavigate("crew")}>
              Start Hiring Crew →
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => onNavigate("hq")}>
              Jump to HQ
            </button>
          </div>
        </div>

        <div className="guide-pillars">
          <div className="guide-pillar">
            <div className="guide-pillar-head">
              <VaultArt size={20} />
              <strong>1. 72-Hour Rounds &amp; Testnet USDC</strong>
            </div>
            <p className="card-sub">
              Deposit USDC into your syndicate vault to play. Withdraw any unlocked USDC anytime, or settle and cash out when the 72-hour round ends.
            </p>
          </div>

          <div className="guide-pillar">
            <div className="guide-pillar-head">
              <ClockArt size={20} />
              <strong>2. Turn Economy</strong>
            </div>
            <p className="card-sub">
              You earn <strong>25 turns every 10 minutes</strong> automatically. Turns bank up to a <strong>1,500-turn cap</strong> (10 hours of full regeneration).
            </p>
          </div>

          <div className="guide-pillar">
            <div className="guide-pillar-head">
              <ShieldArt size={20} />
              <strong>3. 12-Hour New-Player Shield</strong>
            </div>
            <p className="card-sub">
              Every new syndicate gets <strong>12 hours of full raid protection</strong> while building up. It drops early <strong>only</strong> if you choose to attack someone. In the <strong>final 24 hours</strong> of each 72-hour round, every new-player shield goes down, so anyone can be raided, and syndicates that join during those final 24 hours get no shield. Syndicate Rank protection still applies.
            </p>
          </div>
        </div>
      </section>

      {/* Unit Comparison Table */}
      <section className="card span-6">
        <div className="card-header">
          <div>
            <h3 className="card-title">Your Crew (3 Unit Types)</h3>
            <div className="card-sub">Each unit costs $0.10 USDC plus turns to hire.</div>
          </div>
        </div>

        <div className="guide-table-wrap" role="region" aria-label="Crew table" tabIndex={0}>
          <table className="guide-table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Turns</th>
                <th>ATK</th>
                <th>DEF</th>
                <th>Best Role</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-label="Unit">
                  <span className="guide-unit-cell">
                    <ThugArt size={24} /> <strong>Thug</strong>
                  </span>
                </td>
                <td data-label="Turns" className="mono">1</td>
                <td data-label="ATK" className="mono crimson">5</td>
                <td data-label="DEF" className="mono emerald">5</td>
                <td data-label="Best Role">All-around muscle &amp; Drive-by raids</td>
              </tr>
              <tr>
                <td data-label="Unit">
                  <span className="guide-unit-cell">
                    <HitmanArt size={24} /> <strong>Hitman</strong>
                  </span>
                </td>
                <td data-label="Turns" className="mono">2</td>
                <td data-label="ATK" className="mono crimson">10</td>
                <td data-label="DEF" className="mono emerald">2</td>
                <td data-label="Best Role">Heavy firepower for Invade HQ</td>
              </tr>
              <tr>
                <td data-label="Unit">
                  <span className="guide-unit-cell">
                    <BodyguardArt size={24} /> <strong>Bodyguard</strong>
                  </span>
                </td>
                <td data-label="Turns" className="mono">2</td>
                <td data-label="ATK" className="mono crimson">2</td>
                <td data-label="DEF" className="mono emerald">10</td>
                <td data-label="Best Role">Vault defense &amp; Hack raids</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Fog of War & Scouting */}
      <section className="card span-6">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <ScoutEyeArt size={20} /> Fog of War &amp; Scouting
            </h3>
            <div className="card-sub">Other syndicates&apos; cash and defense are hidden by default.</div>
          </div>
        </div>

        <ul className="guide-list">
          <li>
            <strong>No turns spent &amp; keeps your shield:</strong> Scouting only costs a USDC fee ($0.50 to $5.00+). It never counts as an attack.
          </li>
          <li>
            <strong>Higher fee = better odds:</strong> Success chance scales smoothly from <strong>35%</strong> at $0.50 up to <strong>85%</strong> at $5.00 or more. Each target tier above Tier 1 lowers the chance by <strong>5%</strong> (never below <strong>15%</strong>). Scout intel expires after <strong>6 hours</strong>.
          </li>
          <li>
            <strong>On success:</strong> Your scout returns safely with the rival&apos;s exact <strong>Defense Power</strong> and <strong>Vault USDC</strong>.
          </li>
          <li>
            <strong>If caught:</strong> No intel is revealed and <strong>100% of your scout fee goes straight to that rival&apos;s vault</strong>.
          </li>
        </ul>
      </section>

      {/* Three Raid Methods */}
      <section className="card span-12">
        <div className="card-header">
          <div>
            <h3 className="card-title">Three Raid Methods (Pick Your Risk)</h3>
            <div className="card-sub">
              Winning a raid steals a percentage of the defender&apos;s vault and automatically reveals their exact stats.
            </div>
          </div>
        </div>

        <div className="guide-table-wrap" role="region" aria-label="Raid methods table" tabIndex={0}>
          <table className="guide-table">
            <thead>
              <tr>
                <th>Method</th>
                <th>Allowed Crew</th>
                <th>Winner Steals</th>
                <th>Attacker Losses</th>
                <th>Defender Losses</th>
                <th>Risk Profile</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td data-label="Method"><strong>Drive-by</strong></td>
                <td data-label="Allowed Crew">Thugs only</td>
                <td data-label="Winner Steals" className="mono emerald">6% USDC</td>
                <td data-label="Attacker Losses" className="mono">10% sent</td>
                <td data-label="Defender Losses" className="mono">5%</td>
                <td data-label="Risk Profile"><span className="tag emerald">Low Risk</span></td>
              </tr>
              <tr>
                <td data-label="Method"><strong>Hack</strong></td>
                <td data-label="Allowed Crew">Bodyguards only</td>
                <td data-label="Winner Steals" className="mono emerald">8% USDC</td>
                <td data-label="Attacker Losses" className="mono">20% sent</td>
                <td data-label="Defender Losses" className="mono">10%</td>
                <td data-label="Risk Profile"><span className="tag gold">Medium Risk</span></td>
              </tr>
              <tr>
                <td data-label="Method"><strong>Invade HQ</strong></td>
                <td data-label="Allowed Crew">Any mix</td>
                <td data-label="Winner Steals" className="mono emerald">15% USDC</td>
                <td data-label="Attacker Losses" className="mono crimson">35% sent</td>
                <td data-label="Defender Losses" className="mono">25%</td>
                <td data-label="Risk Profile"><span className="tag crimson">All-Out War</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Syndicate Rank & Fair Play */}
      <section className="card gold-border span-12">
        <div className="card-header">
          <div>
            <h3 className="card-title">Syndicate Rank &amp; Fair Play</h3>
            <div className="card-sub">
              Every syndicate earns a public Rank Tier from its total Offense + Defense power — keeping new players safe from whales without breaking Fog of War.
            </div>
          </div>
          <span className="tag emerald">±1 Tier Fair Play</span>
        </div>

        <div className="guide-table-wrap" role="region" aria-label="Rank tiers table" tabIndex={0} style={{ marginBottom: 14 }}>
          <table className="guide-table">
            <thead>
              <tr>
                <th>Rank Tier</th>
                <th>Effective Power (ATK + DEF)</th>
                <th>Can Raid Down To</th>
                <th>Punching Up</th>
              </tr>
            </thead>
            <tbody>
              {RANK_TIER_LIST.map((r) => (
                <tr key={r.tier}>
                  <td data-label="Rank Tier">
                    <span className={`rank-badge t${r.tier}`}>
                      Tier {r.tier} · {r.name}
                    </span>
                  </td>
                  <td data-label="Effective Power (ATK + DEF)" className="mono">{r.rangeLabel}</td>
                  <td data-label="Can Raid Down To">{r.tier === 1 ? "Tier 1+" : `Tier ${r.tier - 1}+`}</td>
                  <td data-label="Punching Up" className="emerald">Any higher tier</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ul className="guide-list">
          <li>
            <strong>Power Rating:</strong> Total Attack + Defense across your crew (Hitman = 12, Thug = 10, Bodyguard = 12). Only your public Rank Tier badge is shown to rivals — never your exact defense or USDC vault.
          </li>
          <li>
            <strong>±1 Tier Downward Protection:</strong> Big syndicates cannot raid players more than 1 Rank Tier below them (a Tier 5 Don can only hit Tier 4–5, never Tier 1–3).
          </li>
          <li>
            <strong>Punching Up Is Always Allowed:</strong> Smaller crews can always raid higher-tier rivals if they choose to take the risk.
          </li>
          <li>
            <strong>Anti-Smurfing Floor:</strong> Your rank uses <code>max(current power, 50% of round peak power)</code>, so whales cannot dump units to drop into Tier 1 and farm beginners.
          </li>
          <li>
            <strong>Open Scouting &amp; Bot Thief:</strong> Scouting works across all tiers, and the disguised Bot Thief stays open to every tier so the whole city can hunt the jackpot.
          </li>
        </ul>
      </section>

      {/* Bounties + Bot Thief Jackpot */}
      <section className="card span-5">
        <div className="card-header">
          <div>
            <h3 className="card-title">Bounties (Fast Fuel)</h3>
            <div className="card-sub">Spend 2 turns + $0.50 mission fee for one of three perks. Limits: 1 Daily pick (Turns or Attack) per 24 hours, plus 1 Defense boost per 24 hours. Active boosts make your syndicate name glow for everyone.</div>
          </div>
        </div>
        <ul className="guide-list">
          <li>
            <strong>+100 Bonus Turns:</strong> Credits automatically on your next 10-minute cycle so you can hire faster.
          </li>
          <li>
            <strong>+15% Attack for 5 min:</strong> Your raids hit 15% harder for 5 minutes after the claim.
          </li>
          <li>
            <strong>+15% Defense for 5 min:</strong> Your defenses are 15% stronger for 5 minutes after the claim.
          </li>
          <li>
            Bounty perks never change your Syndicate Rank, and bounties never pay out USDC.
          </li>
        </ul>
      </section>

      <section className="card gold-border span-7">
        <div className="card-header">
          <div>
            <h3 className="card-title">The Hidden Bot Thief Jackpot</h3>
            <div className="card-sub">One rival on the list is secretly skimming the whole city.</div>
          </div>
          <span className="tag gold">3% City Siphon</span>
        </div>
        <ul className="guide-list">
          <li>
            <strong>Disguised rival:</strong> Looks like a normal syndicate in the Rivals list, holds guards and Testnet USDC, and <strong>never initiates attacks</strong>.
          </li>
          <li>
            <strong>Growing vault:</strong> Collects <strong>3% of all USDC</strong> spent by players on hiring and bounties, while keeping moderate defense (~40% of average active player defense, minimum 8 Bodyguards + 6 Thugs) and slowly rebuilding after hits.
          </li>
          <li>
            <strong>Winner-takes-all jackpot:</strong> If your raid reduces its defense units to <strong>exactly 0</strong>, you win its <strong>entire remaining USDC vault</strong> as a bonus payout on top of normal raid loot — then it resets to $0 and begins rebuilding.
          </li>
        </ul>
      </section>

      {/* Bottom CTA */}
      <section className="card span-12 guide-cta-bar">
        <div>
          <strong style={{ fontSize: "1.02rem" }}>Ready to run your syndicate?</strong>
          <div className="card-sub">Check your vault in HQ or hire your first Thugs, Hitmen, and Bodyguards.</div>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-gold" onClick={() => onNavigate("hq")}>
            Jump to HQ
          </button>
          <button type="button" className="btn btn-emerald" onClick={() => onNavigate("crew")}>
            Start Hiring
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("rivals")}>
            Scout Rivals
          </button>
        </div>
      </section>
      <section className="card gold-border span-12" data-testid="guide-v2-rules" style={{ marginTop: 12 }}>
        <h3 className="card-title">Jackpot &amp; Strategy Score (v2 Rules)</h3>
        <ul style={{ margin: "8px 0 0", paddingLeft: 18, lineHeight: 1.6, fontSize: "0.86rem" }}>
          <li><strong>5-Tier Jackpot Split:</strong> 10% developer fee, 90% player jackpot split by peak-power tier — Tier 5 (35%), Tier 4 (25%), Tier 3 (18%), Tier 2 (12%), Tier 1 (10%). Empty tiers &amp; rounding dust roll into next round.</li>
          <li><strong>Strategy Score:</strong> Net raid profit + power-weighted win &amp; defense bonuses. Spending earns 0 points; Bot Thief raids &amp; below-Sybil accounts earn 0 points.</li>
          <li><strong>Shields &amp; Cooldowns:</strong> 12h new-player shield (off for everyone in the final 24h); launching an attack ends your protection right away (scouting keeps it). Attacks cost 3 turns with a 1-hour per-target cooldown.</li>
          <li><strong>12-Hour Revenge &amp; 6-Hour Intel:</strong> Getting raided grants one 12-hour Revenge hit (bypasses rank gap, shield &amp; cooldown; no counter-revenge chains). Scout intel expires after 6 hours.</li>
        </ul>
      </section>
    </div>
  );
};
