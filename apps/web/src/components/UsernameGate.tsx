import React, { useEffect, useState } from "react";
import { checkUsernameAvailable, claimUsername, quickUsernameCheck } from "../engine/account";

export interface UsernameGateProps {
  open: boolean;
  walletConnected: boolean;
  freighterMode: boolean;
  canSign: boolean;
  authenticated: boolean;
  busy: boolean;
  error: string | null;
  onSignIn: () => void;
  onClaimed: (username: string, playerId: string | null) => void;
  onDisconnect: () => void;
  /** Google sign-in (optional). */
  googleEnabled?: boolean;
  googleSignedIn?: boolean;
  googleOnly?: boolean;
  onGoogleSignIn?: () => void;
  onGoogleSignOut?: () => void;
  googleUsernameExpected?: boolean;
}

export const UsernameGate: React.FC<UsernameGateProps> = ({
  open, walletConnected, freighterMode, canSign, authenticated, busy, error, onSignIn, onClaimed, onDisconnect, googleEnabled, googleSignedIn, googleOnly, onGoogleSignIn, onGoogleSignOut, googleUsernameExpected,
}) => {
  const [value, setValue] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    const problem = quickUsernameCheck(value);
    if (!value) { setHint(null); return; }
    if (problem) { setHint(problem); return; }
    let cancelled = false;
    const t = window.setTimeout(() => {
      void checkUsernameAvailable(value.trim()).then((r) => {
        if (!cancelled) setHint(r.available ? "Available" : r.reason ?? "Not available");
      });
    }, 350);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [value, authenticated]);

  if (!open || (!walletConnected && !googleSignedIn)) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = quickUsernameCheck(value);
    if (problem) { setLocalError(problem); return; }
    setSaving(true);
    setLocalError(null);
    const res = await claimUsername(value.trim(), undefined, Boolean(googleUsernameExpected));
    setSaving(false);
    if (res.ok && res.username) onClaimed(res.username, res.playerId ?? null);
    else setLocalError(res.error ?? "Could not save username.");
  };

  return (
    <div className="modal-backdrop username-gate" role="dialog" aria-modal="true" aria-labelledby="username-gate-title" data-testid="username-gate">
      <div className="modal-sheet username-gate-card">
        <h2 id="username-gate-title" className="card-title">Choose your player name</h2>
        <p className="card-sub">
          Every player needs a unique username before playing live. Other players only ever see this name, never your wallet address.
        </p>
        {googleOnly ? (
          <div className="username-gate-step" data-testid="google-username-step">
            <p className="card-sub">Signed in with Google. Pick your username. It follows you across devices.</p>
            <form onSubmit={submit} className="username-gate-step">
              <label className="wallet-label" htmlFor="username-input">Username (3-20 letters, numbers, underscores)</label>
              <input
                id="username-input"
                className="input-field mono"
                data-testid="username-input"
                value={value}
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => { setValue(e.target.value); setLocalError(null); }}
                placeholder="e.g. Night_Owl_7"
              />
              {hint && <div className="card-sub" data-testid="username-hint">{hint}</div>}
              <button type="submit" className="btn btn-gold" disabled={saving || Boolean(quickUsernameCheck(value))} data-testid="username-claim-btn">
                {saving ? "Saving…" : "Claim username"}
              </button>
            </form>
            <p className="card-sub" data-testid="google-freighter-note">Your Google sign-in plays live on Testnet with a Testnet account held by the game.</p>
          </div>
        ) : !authenticated ? (
          <div className="username-gate-step">
            {freighterMode && canSign ? (
              <>
                <p className="card-sub">Sign a free message in Freighter to prove you own this wallet. It is not a transaction and costs nothing.</p>
                <button type="button" className="btn btn-gold" onClick={onSignIn} disabled={busy} data-testid="username-signin-btn">
                  {busy ? "Waiting for signature…" : "Verify wallet ownership"}
                </button>
              </>
            ) : (
              <p className="card-sub" data-testid="username-needs-freighter">
                Live play needs the Freighter extension so you can sign and prove you own your wallet. A pasted public address cannot prove ownership.
              </p>
            )}
            {googleEnabled && !googleSignedIn && onGoogleSignIn && (
              <button type="button" className="btn" onClick={onGoogleSignIn} data-testid="google-signin-btn">
                Sign in with Google
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={submit} className="username-gate-step">
            <label className="wallet-label" htmlFor="username-input">Username (3-20 letters, numbers, underscores)</label>
            <input
              id="username-input"
              className="input-field mono"
              data-testid="username-input"
              value={value}
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => { setValue(e.target.value); setLocalError(null); }}
              placeholder="e.g. Night_Owl_7"
            />
            {hint && <div className="card-sub" data-testid="username-hint">{hint}</div>}
            <button type="submit" className="btn btn-gold" disabled={saving || Boolean(quickUsernameCheck(value))} data-testid="username-claim-btn">
              {saving ? "Saving…" : "Claim username"}
            </button>
          </form>
        )}
        {(error || localError) && <div className="wallet-error" role="alert" data-testid="username-error">{localError ?? error}</div>}
        {googleOnly ? (
          <button type="button" className="btn" onClick={onGoogleSignOut} data-testid="google-signout-btn">
            Sign out of Google and play locally
          </button>
        ) : (
          <button type="button" className="btn" onClick={onDisconnect} data-testid="username-disconnect-btn">
            Disconnect wallet and play locally
          </button>
        )}
      </div>
    </div>
  );
};
