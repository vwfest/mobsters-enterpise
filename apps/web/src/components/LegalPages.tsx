import React from "react";
import { PROJECT_NAME } from "../engine/constants";
import type { LegalPageKey, PageKey } from "../engine/router";

interface LegalPagesProps {
  page: LegalPageKey;
  onNavigate: (page: PageKey) => void;
}

export const LegalPages: React.FC<LegalPagesProps> = ({ page, onNavigate }) => {
  return (
    <div className="panel-grid">
      <section className="card gold-border span-12 legal-doc">
        <div className="card-header">
          <div>
            <div className="guide-kicker">Legal &amp; Protections</div>
            <h2 className="card-title" style={{ fontSize: "1.3rem", marginTop: 4 }}>
              {page === "terms"
                ? "Terms of Service"
                : page === "privacy"
                ? "Privacy Policy"
                : "Risk Disclosure"}
            </h2>
            <div className="card-sub">Effective Date: December 29, 2026 · {PROJECT_NAME}</div>
          </div>

          <div className="preset-row" role="tablist" aria-label="Legal documents">
            <button
              type="button"
              className={`preset-btn ${page === "terms" ? "selected" : ""}`}
              onClick={() => onNavigate("terms")}
            >
              Terms of Service
            </button>
            <button
              type="button"
              className={`preset-btn ${page === "privacy" ? "selected" : ""}`}
              onClick={() => onNavigate("privacy")}
            >
              Privacy Policy
            </button>
            <button
              type="button"
              className={`preset-btn ${page === "risk" ? "selected" : ""}`}
              onClick={() => onNavigate("risk")}
            >
              Risk Disclosure
            </button>
          </div>
        </div>

        {page === "terms" && (
          <div className="legal-sections">
            <article className="legal-section">
              <h3>1. Acceptance of Terms &amp; Eligibility</h3>
              <p>
                By accessing or using the {PROJECT_NAME} web interface or interacting with its smart contracts, you
                agree to be bound by these Terms of Service. You represent that you are at least the age of legal
                majority in your jurisdiction and that your access and use of blockchain strategy software is lawful
                where you reside. You are solely responsible for complying with all applicable local, state, national,
                and international laws and regulations.
              </p>
            </article>

            <article className="legal-section">
              <h3>2. Experimental Open-Source Software — Provided &ldquo;AS IS&rdquo;</h3>
              <p>
                {PROJECT_NAME} is experimental, open-source blockchain strategy software provided strictly on an
                <strong> &ldquo;AS IS&rdquo;</strong> and <strong>&ldquo;AS AVAILABLE&rdquo;</strong> basis without
                warranties of any kind, whether express, implied, or statutory, including without limitation implied
                warranties of merchantability, fitness for a particular purpose, title, security, accuracy, uptime, or
                non-infringement.
              </p>
            </article>

            <article className="legal-section">
              <h3>3. Non-Custodial Interface &amp; Wallet Responsibility</h3>
              <p>
                {PROJECT_NAME} is a purely non-custodial interface. Neither this site nor its contributors ever hold,
                custody, access, or recover your private keys, seed phrases, or digital assets. When you connect a
                compatible Stellar wallet (such as Freighter), all on-chain transactions are signed directly by you and
                executed between your wallet and the Stellar Soroban smart contract. Blockchain transactions are final
                and irreversible once confirmed.
              </p>
            </article>

            <article className="legal-section">
              <h3>4. No Financial, Investment, Tax, or Legal Advice</h3>
              <p>
                {PROJECT_NAME} is an interactive strategy game provided solely for entertainment and technical
                demonstration. Nothing on this site constitutes financial, investment, trading, tax, or legal advice,
                nor any promise or expectation of profit, return, or value. You are solely responsible for determining
                and reporting any tax obligations arising from your digital-asset activity.
              </p>
            </article>

            <article className="legal-section">
              <h3>5. Risk of Loss</h3>
              <p>
                Participating in on-chain gameplay involves substantial risk of losing deposited USDC. Losses may occur
                through normal game mechanics (including raids by other players and failed scout attempts that transfer
                your fee to the target), smart contract defects or unforeseen edge cases, Stellar network congestion or
                downtime, wallet compromise, phishing, user error, or stablecoin de-pegging. Never deposit more than
                you can afford to lose completely.
              </p>
            </article>

            <article className="legal-section">
              <h3>6. Fair Play &amp; Prohibited Conduct</h3>
              <p>
                You agree not to use {PROJECT_NAME} to violate any applicable law, circumvent sanctions or restricted
                jurisdiction rules, conduct denial-of-service or infrastructure attacks, exploit software vulnerabilities
                maliciously, interfere with other users, or deploy abusive automated scraping or flooding against the
                hosted interface.
              </p>
            </article>

            <article className="legal-section">
              <h3>7. Limitation of Liability &amp; Indemnification</h3>
              <p>
                To the maximum extent permitted by applicable law, the {PROJECT_NAME} project, its contributors,
                maintainers, and hosting operators shall not be liable for any direct, indirect, incidental, special,
                exemplary, consequential, or punitive damages, or any loss of digital assets, USDC, profits, data, or
                goodwill, arising out of or related to your use of or inability to use the interface or smart contracts.
                You agree to indemnify, defend, and hold harmless the project, its contributors, and site operators from
                any claims, liabilities, damages, losses, or expenses arising from your violation of these Terms or
                misuse of the software.
              </p>
            </article>

            <article className="legal-section">
              <h3>8. Changes &amp; Availability</h3>
              <p>
                The {PROJECT_NAME} web interface and these Terms may be updated, modified, suspended, or discontinued
                at any time without prior notice. Continued use of the interface after changes are posted constitutes
                acceptance of the revised Terms.
              </p>
            </article>
          </div>
        )}

        {page === "privacy" && (
          <div className="legal-sections">
            <article className="legal-section">
              <h3>1. Zero Personal Data Collection</h3>
              <p>
                {PROJECT_NAME} does not require accounts, usernames, email addresses, phone numbers, passwords, or
                identity registration. We do not collect, store, sell, or share personal information on any application
                server.
              </p>
            </article>

            <article className="legal-section">
              <h3>2. No Advertising Trackers or Analytics Cookies</h3>
              <p>
                This site does not embed third-party advertising networks, behavioral profiling scripts, or cross-site
                tracking cookies.
              </p>
            </article>

            <article className="legal-section">
              <h3>3. Local Browser Storage Only</h3>
              <p>
                Your interactive sandbox profiles, game state, guide preferences, and Terms acknowledgment are saved
                strictly inside your own browser&apos;s <code>localStorage</code>. This data never leaves your device
                and can be cleared at any time using your browser settings or the Reset button inside the Demo &amp;
                Proof drawer.
              </p>
            </article>

            <article className="legal-section">
              <h3>4. Public Blockchain &amp; Network Requests</h3>
              <p>
                When you verify transactions or interact with the Stellar network, your browser communicates directly
                with public Stellar Horizon/Soroban endpoints (such as <code>horizon-testnet.stellar.org</code>). Any
                wallet address or transaction submitted to Stellar Testnet or Mainnet is permanently public on the
                blockchain ledger and cannot be edited or erased by {PROJECT_NAME}.
              </p>
            </article>
          </div>
        )}

        {page === "risk" && (
          <div className="legal-sections">
            <article className="legal-section">
              <h3>1. Sandbox Mode vs. Testnet vs. Mainnet USDC</h3>
              <p>
                By default, the web interface runs an instant local <strong>Sandbox</strong> simulation that mirrors
                the Soroban contract math using browser storage — no real funds move in Sandbox mode. The verified
                deployment linked in the Demo &amp; Proof drawer runs on <strong>Stellar Testnet</strong> using test
                USDC. If you ever interact with a Mainnet deployment using real USDC, real monetary value is at stake.
              </p>
            </article>

            <article className="legal-section">
              <h3>2. Gameplay Loss Mechanics</h3>
              <p>
                In {PROJECT_NAME}, losing USDC is a core part of strategy gameplay:
              </p>
              <ul className="guide-list">
                <li>
                  <strong>Raids:</strong> Winning attackers take 6% (Drive-by), 8% (Hack), or 15% (Invade HQ) of the
                  defender&apos;s vault balance, and both sides suffer unit casualties.
                </li>
                <li>
                  <strong>Failed Scouts:</strong> If a scout attempt fails, <strong>100% of your scout fee</strong> is
                  transferred immediately to the target syndicate&apos;s vault with no intel returned.
                </li>
                <li>
                  <strong>Shield Drop:</strong> Attacking any rival immediately ends your 24-hour new-player shield,
                  leaving your vault open to retaliation.
                </li>
                <li>
                  <strong>3% City Siphon:</strong> 3% of USDC spent on hiring units or running bounties flows to the
                  disguised Bot Thief vault.
                </li>
              </ul>
            </article>

            <article className="legal-section">
              <h3>3. Irreversible Smart Contract Actions</h3>
              <p>
                On-chain deposits, hires, bounties, scouts, raids, and withdrawals executed on Stellar Soroban cannot
                be reversed, refunded, or canceled by any administrator or operator.
              </p>
            </article>

            <article className="legal-section">
              <h3>4. Non-Custodial Wallet Security Best Practices</h3>
              <ul className="guide-list">
                <li>Verify the exact site URL and smart contract address before signing any wallet prompt.</li>
                <li>Never share your wallet recovery phrase or private key with anyone.</li>
                <li>Keep only the USDC you intend to use for gameplay in an active hot wallet.</li>
              </ul>
            </article>
          </div>
        )}

        <div style={{ marginTop: 18, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <button type="button" className="btn btn-gold" onClick={() => onNavigate("hq")}>
            ← Back to HQ
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("guide")}>
            Read How to Play
          </button>
        </div>
      </section>
    </div>
  );
};
