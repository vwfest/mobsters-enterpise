import React from "react";
import { PROJECT_NAME } from "../engine/constants";
import type { PageKey } from "../engine/router";

interface TermsBannerProps {
  onAccept: () => void;
  onNavigate: (page: PageKey) => void;
}

export const TermsBanner: React.FC<TermsBannerProps> = ({ onAccept, onNavigate }) => {
  return (
    <aside className="terms-banner" role="region" aria-label="Terms and Risk Acknowledgment">
      <div className="terms-banner-copy">
        <strong>Experimental Non-Custodial Strategy Software.</strong>{" "}
        {PROJECT_NAME} runs locally in Sandbox mode and connects to Stellar Soroban without holding keys or personal data.
        By playing, you acknowledge the{" "}
        <button type="button" className="inline-link" onClick={() => onNavigate("terms")}>
          Terms of Service
        </button>
        ,{" "}
        <button type="button" className="inline-link" onClick={() => onNavigate("privacy")}>
          Privacy Policy
        </button>
        , and{" "}
        <button type="button" className="inline-link" onClick={() => onNavigate("risk")}>
          Risk Disclosure
        </button>
        .
      </div>
      <button type="button" className="btn btn-gold terms-accept-btn" onClick={onAccept}>
        I Understand &amp; Accept
      </button>
    </aside>
  );
};
