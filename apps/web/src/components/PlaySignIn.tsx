import { TierLeaderboardCard } from "./TierLeaderboardCard";
import React from "react";

/** Signed-out /play: only the two sign-in choices, plus the judges sandbox link. */
export const PlaySignIn: React.FC<{
  freighterBusy: boolean;
  freighterError: string | null;
  walletConnected: boolean;
  authBusy: boolean;
  authError: string | null;
  googleEnabled: boolean;
  googleMessage: string | null;
  onConnectFreighter: () => void;
  onVerifyWallet: () => void;
  onGoogleSignIn: () => void;
}> = ({ freighterBusy, freighterError, walletConnected, authBusy, authError, googleEnabled, googleMessage, onConnectFreighter, onVerifyWallet, onGoogleSignIn }) => (
  <main className="play-signin" data-testid="play-signin">
    <section className="play-signin-card" aria-labelledby="play-signin-title">
      <a href="/" className="landing-brand">MOBSTERS-ENTERPRISE</a>
      <h1 id="play-signin-title">Sign in to play</h1>
      <p className="card-sub">Choose one. A Freighter wallet and a Google account are separate player profiles.</p>
      <div className="play-signin-actions">
        {walletConnected ? (
          <button type="button" className="btn btn-gold" onClick={onVerifyWallet} disabled={authBusy} data-testid="signin-verify-wallet">
            {authBusy ? "Waiting for signature…" : "Connect Freighter wallet"}
          </button>
        ) : (
          <button type="button" className="btn btn-gold" onClick={onConnectFreighter} disabled={freighterBusy} data-testid="signin-freighter">
            {freighterBusy ? "Waiting for Freighter…" : "Connect Freighter wallet"}
          </button>
        )}
        <button type="button" className="btn btn-google" onClick={onGoogleSignIn} disabled={!googleEnabled} data-testid="signin-google">
          Sign in with Google
        </button>
      </div>
      {walletConnected && <p className="card-sub">Wallet connected. Sign the message in Freighter to finish signing in.</p>}
      {!googleEnabled && <p className="card-sub">Google sign-in is not available right now.</p>}
      {(freighterError || authError || googleMessage) && (
        <p className="wallet-error" role="alert">{freighterError ?? authError ?? googleMessage}</p>
      )}
      <a className="play-signin-judges" href="/judges" data-testid="signin-judges">Judges: try the sandbox</a>
    </section>
    <div style={{ width: "100%", maxWidth: 960, margin: "16px auto 0" }}>
      <TierLeaderboardCard mode="public" />
    </div>
  </main>
);
