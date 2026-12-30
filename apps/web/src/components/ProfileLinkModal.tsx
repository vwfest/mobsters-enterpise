import React from "react";

export type ProfileLinkMode = "merge" | "verify" | "retry";

export const ProfileLinkModal: React.FC<{
  mode: ProfileLinkMode;
  googleUsername: string | null;
  walletUsername: string | null;
  busy: boolean;
  error: string | null;
  onMerge: () => void;
  onVerify: () => void;
  onRetry: () => void;
  onLater: () => void;
  onGoogleOnly?: () => void;
}> = ({ mode, googleUsername, walletUsername, busy, error, onMerge, onVerify, onRetry, onLater, onGoogleOnly }) => (
  <div className="modal-backdrop username-gate" role="dialog" aria-modal="true" aria-labelledby="profile-link-title" data-testid="profile-link-modal">
    <div className="modal-sheet username-gate-card">
      <h2 id="profile-link-title" className="card-title">
        {mode === "merge" ? "Keep one player profile" : mode === "verify" ? "Verify your existing wallet" : "Link Google to your wallet"}
      </h2>
      {mode === "merge" ? (
        <>
          <p className="card-sub">
            {walletUsername
              ? <>You are signed in with Google as <strong>{googleUsername}</strong>. Merge it into your wallet profile and keep the username <strong>{walletUsername}</strong>.</>
              : <>Merge your Google sign-in into your existing wallet profile. Your wallet keeps this profile and the username <strong>{googleUsername}</strong>.</>}
          </p>
          <p className="card-sub">
            {walletUsername ? <>The extra username <strong>{googleUsername}</strong> will be retired. </> : null}
            Any game-held Testnet account stays dormant with its funds untouched. No funds will be moved.
          </p>
          <button type="button" className="btn btn-gold" disabled={busy} onClick={onMerge} data-testid="merge-profile-btn">
            {busy ? "Merging…" : "Merge into your wallet profile"}
          </button>
        </>
      ) : mode === "verify" ? (
        <>
          <p className="card-sub">
            This browser already has a wallet profile{walletUsername ? <> for <strong>{walletUsername}</strong></> : null}.
            Sign a free message with Freighter to {googleUsername ? "merge your Google account into it" : "link Google to the same profile"}.
          </p>
          <button type="button" className="btn btn-gold" disabled={busy} onClick={onVerify} data-testid="profile-link-verify-btn">
            {busy ? "Waiting for Freighter…" : "Connect Freighter and verify"}
          </button>
          {onGoogleOnly && (
            <button type="button" className="btn" disabled={busy} onClick={onGoogleOnly} data-testid="profile-google-only-btn">
              Play with Google only instead
            </button>
          )}
        </>
      ) : (
        <>
          <p className="card-sub">Google is signed in, but it is not linked to your wallet profile yet.</p>
          <button type="button" className="btn btn-gold" disabled={busy} onClick={onRetry} data-testid="profile-link-retry-btn">
            Link Google to my wallet username
          </button>
        </>
      )}
      {error && <div className="wallet-error" role="alert">{error}</div>}
      <button type="button" className="btn" disabled={busy} onClick={onLater} data-testid="profile-link-later-btn">
        {mode === "merge" ? "Not now" : "Sign out of Google and play locally"}
      </button>
    </div>
  </div>
);
