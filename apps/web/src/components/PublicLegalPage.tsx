import React from "react";
import { PROJECT_NAME } from "../engine/constants";
import { GuidePanel } from "./GuidePanel";
import "../styles/landing.css";

const ISSUES = "https://github.com/vwfest/mobsters-enterprise/issues";

export const PublicLegalContent: React.FC<{ page: "privacy" | "terms" }> = ({ page }) =>
  page === "privacy" ? (
    <div className="legal-sections public-legal-content">
      <article className="legal-section">
        <h2>What we store</h2>
        <ul>
          <li><strong>Username:</strong> shown publicly to other players.</li>
          <li><strong>Opaque player id:</strong> used to tell players apart in public lists without showing wallet addresses.</li>
          <li><strong>Wallet public address:</strong> stored and used by our server to connect your wallet to your account. Our public player lists do not show it.</li>
          <li><strong>Supabase user id:</strong> stored when you sign in with Google, to link that sign-in to your player account.</li>
          <li><strong>Game activity:</strong> enterprise name, rank, last-seen time, attacks, deposits, and transaction records, used for live play and to enforce game limits.</li>
        </ul>
        <p>Transactions on Stellar are public, and wallet addresses and transactions recorded on the blockchain cannot be removed by us.</p>
        <p>If you sign in with Google, your Google email address is held only by Supabase Auth. It is never shown in the game and never stored in our game tables.</p>
      </article>

      <article className="legal-section">
        <h2>Game-held Testnet accounts</h2>
        <p>Players who sign in with Google can use a Stellar account held by the game. The server stores its private key in encrypted form and uses it to sign game transactions for you. These accounts exist only on Stellar Testnet, and their tokens have no real value. If you connect your own wallet, you keep its private key.</p>
      </article>

      <article className="legal-section">
        <h2>Starter packs</h2>
        <p>Starter packs are test tokens with no real value. We record each claim so that every account receives only one pack and the daily limit is enforced.</p>
      </article>

      <article className="legal-section">
        <h2>Cookies and browser storage</h2>
        <p>We use essential cookies to keep you signed in. Your browser also saves sandbox game progress and preferences on your device.</p>
      </article>

      <article className="legal-section">
        <h2>Sharing, ads, and tracking</h2>
        <p>We do not sell your data. This site has no ads and no trackers. We use hosting and database providers (Vercel and Supabase), Google sign-in, and Stellar Testnet services to run the game; these services process the data needed to provide their service.</p>
      </article>

      <article className="legal-section">
        <h2>Contact</h2>
        <p>For privacy questions or to request deletion of your data, open an issue at <a href={ISSUES} target="_blank" rel="noopener noreferrer">GitHub issues</a>. GitHub issues are public, so do not post private information there.</p>
      </article>
    </div>
  ) : (
    <div className="legal-sections public-legal-content">
      <article className="legal-section">
        <h2>Beta game on Stellar Testnet</h2>
        <p>{PROJECT_NAME} is a beta test game that runs on Stellar Testnet. Test USDC, XLM, and starter packs in this game have no real value and cannot be exchanged for money. Features may change or stop working.</p>
      </article>

      <article className="legal-section">
        <h2>Accounts and resets</h2>
        <p>Accounts, game-held Testnet accounts, balances, and progress may be reset or removed at any time, including when Stellar Testnet resets. Game-held accounts are for Testnet only. Do not send real funds to them.</p>
      </article>

      <article className="legal-section">
        <h2>Fair play</h2>
        <p>Do not cheat, exploit bugs, or abuse the game with bots or other automation. This includes flooding the service, bypassing limits, creating multiple accounts to claim extra starter packs, and interfering with other players. We may restrict accounts that break these rules.</p>
      </article>

      <article className="legal-section">
        <h2>No warranty and license</h2>
        <p>The game is provided &ldquo;as is&rdquo;, without warranty of any kind.</p>
        <p>The source code is available under the <a href="https://github.com/vwfest/mobsters-enterprise/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a>.</p>
      </article>

      <article className="legal-section">
        <h2>Privacy and contact</h2>
        <p>See the <a href="/privacy">Privacy Policy</a> for how data is handled. Questions can be sent through <a href={ISSUES} target="_blank" rel="noopener noreferrer">GitHub issues</a>.</p>
      </article>
    </div>
  );

const PublicRiskContent: React.FC = () => (
  <div className="public-legal-content">
    <article className="legal-section">
      <h2>1. Live Testnet vs. Judges Sandbox vs. Mainnet USDC</h2>
      <p>
        <code>/play</code> requires sign-in and plays on the live <strong>Stellar Testnet</strong> contract using test
        USDC (which has no real value). <code>/judges</code> is a separate local <strong>Sandbox</strong> that mirrors
        the v2 contract rules in browser storage — no real funds move in Sandbox mode. If you ever interact with a
        Mainnet deployment using real USDC, real monetary value is at stake.
      </p>
    </article>
    <article className="legal-section">
      <h2>2. Gameplay Loss Mechanics</h2>
      <ul>
        <li><strong>Raids:</strong> Winning attackers take 6% (Drive-by), 8% (Hack), or 15% (Invade HQ) of the defender&apos;s vault balance, and both sides suffer unit casualties.</li>
        <li><strong>Failed Scouts:</strong> If a scout attempt fails, 100% of your scout fee goes to the target syndicate&apos;s vault with no intel returned.</li>
        <li><strong>Shield Drop:</strong> Attacking any rival immediately ends your 12-hour new-player shield.</li>
        <li><strong>3% City Siphon:</strong> 3% of USDC spent on hiring units or running bounties flows to the disguised Bot Thief vault.</li>
      </ul>
    </article>
    <article className="legal-section">
      <h2>3. Irreversible Smart Contract Actions</h2>
      <p>On-chain deposits, hires, bounties, scouts, raids, and withdrawals executed on Stellar Soroban cannot be reversed, refunded, or canceled.</p>
    </article>
  </div>
);

export const PublicLegalPage: React.FC<{ page: "privacy" | "terms" | "risk" | "guide" }> = ({ page }) => (
  <div className="landing public-legal">
    <header className="landing-top">
      <a href="/" className="landing-brand">
        <img src="/art/emblem.jpg" alt="" width={36} height={36} />
        <span>{PROJECT_NAME}</span>
      </a>
      <span className="landing-beta">Beta · Stellar Testnet · test USDC has no real value</span>
    </header>
    <main className="public-legal-main">
      <h1>
        {page === "privacy"
          ? "Privacy Policy"
          : page === "terms"
          ? "Terms of Service"
          : page === "risk"
          ? "Risk Disclosure"
          : "How to Play"}
      </h1>
      <p className="landing-demo-note">Updated December 31, 2026</p>
      {page === "guide" ? (
        <GuidePanel onNavigate={(dest) => { window.location.assign("/judges#" + dest); }} />
      ) : page === "risk" ? (
        <PublicRiskContent />
      ) : (
        <PublicLegalContent page={page} />
      )}
    </main>
    <footer className="landing-footer" aria-label="Footer">
      <nav aria-label="Footer">
        <a href="/">Home</a>
        <a href="/play">Play</a>
        <a href="/guide">How to Play</a>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/risk">Risk Disclosure</a>
      </nav>
      <span>© 2026 {PROJECT_NAME}</span>
    </footer>
  </div>
);
