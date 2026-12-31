import React from "react";
import { PROJECT_NAME } from "../engine/constants";
import { PublicLegalContent } from "./PublicLegalPage";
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
            <div className="card-sub">Effective Date: December 31, 2026 · {PROJECT_NAME}</div>
          </div>

          <div className="preset-row" role="tablist" aria-label="Legal documents">
            <button
              type="button"
              role="tab"
              aria-selected={page === "terms"}
              className={`preset-btn ${page === "terms" ? "selected" : ""}`}
              onClick={() => onNavigate("terms")}
            >
              Terms of Service
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === "privacy"}
              className={`preset-btn ${page === "privacy" ? "selected" : ""}`}
              onClick={() => onNavigate("privacy")}
            >
              Privacy Policy
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === "risk"}
              className={`preset-btn ${page === "risk" ? "selected" : ""}`}
              onClick={() => onNavigate("risk")}
            >
              Risk Disclosure
            </button>
          </div>
        </div>

        {page === "terms" && <PublicLegalContent page="terms" />}

        {page === "privacy" && <PublicLegalContent page="privacy" />}

        {page === "risk" && (
          <div className="legal-sections">
            <article className="legal-section">
              <h3>1. Sandbox Mode vs. Testnet vs. Mainnet USDC</h3>
              <p>
                <code>/play</code> requires sign-in and plays on the live <strong>Stellar Testnet</strong> contract
                using test USDC (which has no real value). <code>/judges</code> is a separate local{" "}
                <strong>Sandbox</strong> that mirrors the v2 contract rules in browser storage — no real funds move in
                Sandbox mode. If you ever interact with a Mainnet deployment using real USDC, real monetary value is at
                stake.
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
                  <strong>Shield Drop:</strong> Attacking any rival immediately ends your 12-hour new-player shield,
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
