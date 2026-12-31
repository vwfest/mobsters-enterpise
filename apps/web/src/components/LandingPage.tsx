import React from "react";
import { PROJECT_NAME } from "../engine/constants";
import { ClockArt, ScoutEyeArt, ShieldArt, VaultArt } from "./Icons";
import { TierLeaderboardCard } from "./TierLeaderboardCard";
import "../styles/landing.css";

const FEATURES = [
  { icon: <VaultArt size={24} />, title: "USDC Raids", text: "Hire a crew, build your vault, and raid rival syndicates on Stellar." },
  { icon: <ScoutEyeArt size={24} />, title: "Fog of War", text: "Send scouts to uncover hidden defenses and cash — and hunt the disguised Bot Thief." },
  { icon: <ShieldArt size={24} />, title: "Syndicate Rank", text: "Climb five tiers under fair-play rules that protect smaller crews." },
  { icon: <ClockArt size={24} />, title: "72-Hour Rounds", text: "Race the clock, claim bounties, and settle your syndicate before time runs out." },
];

export const LandingPage: React.FC = () => (
  <div className="landing">
    <header className="landing-top">
      <a href="/" className="landing-brand">
        <img src="/art/emblem.jpg" alt="" width={36} height={36} />
        <span>{PROJECT_NAME}</span>
      </a>
      <span className="landing-beta">Beta · Stellar Testnet · test USDC has no real value</span>
    </header>

    <main>
      <section className="landing-hero" aria-labelledby="landing-title">
        <img className="landing-hero-img" src="/art/hero-banner.jpg" alt="" fetchPriority="high" />
        <div className="landing-hero-content">
          <p className="landing-kicker">Syndicate strategy on Stellar</p>
          <h1 id="landing-title">MOBSTERS-ENTERPRISE</h1>
          <p className="landing-pitch">
            Take the city in 72 hours. Hire your crew, launch USDC raids through the Fog of War,
            climb the Syndicate Ranks, and catch the Bot Thief before it gets away.
          </p>
          <div className="landing-actions">
            <a className="landing-btn landing-play" href="/play">
              Play <span aria-hidden="true">→</span>
            </a>
            <a className="landing-btn landing-judges" href="/judges">
              Judges sandbox
            </a>
          </div>
          <p className="landing-demo-note">The judges' demo is a separate sandbox, ready to play with no sign-in.</p>
        </div>
      </section>

      <section className="landing-features" aria-label="Game features">
        {FEATURES.map((f) => (
          <article className="landing-feature" key={f.title}>
            <div className="landing-feature-icon">{f.icon}</div>
            <div>
              <h2>{f.title}</h2>
              <p>{f.text}</p>
            </div>
          </article>
        ))}
      </section>
      <section style={{ maxWidth: 1080, margin: "0 auto 32px", padding: "0 16px" }} aria-label="Live Tier Leaderboard">
        <TierLeaderboardCard mode="public" />
      </section>
    </main>

    <footer className="landing-footer" aria-label="Game guide and legal">
      <nav aria-label="Footer">
        <a href="/play#guide">How to Play</a>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/play#risk">Risk Disclosure</a>
      </nav>
      <span>© 2026 {PROJECT_NAME}</span>
    </footer>
  </div>
);
