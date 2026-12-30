import React, { useEffect, useRef, useState } from "react";
import { detectFreighter } from "../engine/testnet";
import {
  checkPublicAddressInput,
  SECRET_KEY_WARNING,
  shortenAddress,
  walletModeLabel,
  type WalletSession,
} from "../engine/wallet";

interface WalletModalProps {
  open: boolean;
  wallet: WalletSession;
  syndicateName: string;
  freighterBusy: boolean;
  freighterError: string | null;
  onClose: () => void;
  onConnectFreighter: () => void;
  onLinkPublicAddress: (raw: string) => { ok: boolean; error?: string };
  onDisconnect: () => void;
  google?: {
    enabled: boolean;
    signedIn: boolean;
    username: string | null;
    linkedWallet: boolean;
    walletVerified: boolean;
    onSignIn: () => void;
    onSignOut: () => void;
    onLink: () => void;
    message: string | null;
  };
}

export const WalletModal: React.FC<WalletModalProps> = ({
  open,
  wallet,
  syndicateName,
  freighterBusy,
  freighterError,
  onClose,
  onConnectFreighter,
  onLinkPublicAddress,
  onDisconnect,
  google,
}) => {
  const [draft, setDraft] = useState("");
  const [linkError, setLinkError] = useState<{ secret: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setDraft("");
      setLinkError(null);
      setCopied(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const freighterDetected = detectFreighter();
  const liveCheck = draft.trim().length > 0 ? checkPublicAddressInput(draft) : null;
  const secretTyped = liveCheck !== null && !liveCheck.ok && liveCheck.reason === "secret";

  const handleDraftChange = (value: string) => {
    // Never keep a secret seed in component state.
    const check = checkPublicAddressInput(value);
    if (!check.ok && check.reason === "secret") {
      setDraft("");
      if (inputRef.current) inputRef.current.value = "";
      setLinkError({ secret: true, text: SECRET_KEY_WARNING });
      return;
    }
    setDraft(value);
    setLinkError(null);
  };

  const handleLink = (e: React.FormEvent) => {
    e.preventDefault();
    const result = onLinkPublicAddress(draft);
    if (!result.ok) {
      const secret = result.error === SECRET_KEY_WARNING;
      setLinkError({ secret, text: result.error ?? "Could not link that address." });
      if (secret) {
        setDraft("");
        if (inputRef.current) inputRef.current.value = "";
      }
      return;
    }
    setDraft("");
    setLinkError(null);
  };

  const handleCopy = async () => {
    if (!wallet.publicKey) return;
    try {
      await navigator.clipboard.writeText(wallet.publicKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  if (wallet.connected && wallet.publicKey) {
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Stellar Wallet" data-testid="wallet-modal">
        <div className="modal-sheet wallet-sheet">
        {google && (google.enabled || google.signedIn) && (
          <div className="google-signin-box" data-testid="google-signin-box">
            {google.signedIn ? (
              <>
                <div className="card-sub" data-testid="google-status">
                  Signed in with Google{google.username ? " as " + google.username : ""}.
                  {!google.linkedWallet && (google.walletVerified ? " Link it to your wallet username to keep it on every device." : " Connect Freighter to play live.")}
                </div>
                {google.walletVerified && !google.linkedWallet && (
                  <button type="button" className="btn" onClick={google.onLink} data-testid="google-link-btn">
                    Link Google to my wallet username
                  </button>
                )}
                <button type="button" className="btn" onClick={google.onSignOut} data-testid="google-signout-wallet-btn">Sign out of Google</button>
              </>
            ) : (
              <button type="button" className="btn" onClick={google.onSignIn} data-testid="google-signin-wallet-btn">
                Sign in with Google
              </button>
            )}
            {google.message && <div className="card-sub" role="status">{google.message}</div>}
          </div>
        )}
          <div className="card-header">
            <div>
              <h2 className="card-title">Stellar Wallet</h2>
              <div className="card-sub">Your public address links this syndicate to Live Sync.</div>
            </div>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>

          <div className="wallet-connected-pill" data-testid="wallet-modal-address-short">
            <span className="presence-dot online" aria-hidden="true" />
            <span className="mono">{shortenAddress(wallet.publicKey)}</span>
          </div>

          <dl className="wallet-details">
            <div className="wallet-detail">
              <dt>Public Address</dt>
              <dd className="mono wallet-full-address" data-testid="wallet-full-address">
                {wallet.publicKey}
              </dd>
              <button type="button" className="btn btn-ghost wallet-copy-btn" onClick={handleCopy} data-testid="wallet-copy">
                {copied ? "Copied ✓" : "Copy"}
              </button>
            </div>
            <div className="wallet-detail">
              <dt>Connection</dt>
              <dd data-testid="wallet-mode-label">{walletModeLabel(wallet)}</dd>
            </div>
            <div className="wallet-detail">
              <dt>Linked Syndicate</dt>
              <dd>{syndicateName}</dd>
            </div>
            <div className="wallet-detail">
              <dt>Explorer</dt>
              <dd>
                <a
                  href={`https://stellar.expert/explorer/testnet/account/${wallet.publicKey}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View on Stellar Expert ↗
                </a>
              </dd>
            </div>
          </dl>

          <div className="wallet-actions">
            <button type="button" className="btn btn-crimson" onClick={onDisconnect} data-testid="wallet-disconnect">
              Disconnect
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Connect Stellar Wallet" data-testid="wallet-modal">
      <div className="modal-sheet wallet-sheet">
        {google && (google.enabled || google.signedIn) && (
          <div className="google-signin-box" data-testid="google-signin-box">
            {google.signedIn ? (
              <>
                <div className="card-sub" data-testid="google-status">
                  Signed in with Google{google.username ? " as " + google.username : ""}.
                  {!google.linkedWallet && (google.walletVerified ? " Link it to your wallet username to keep it on every device." : " Connect Freighter to play live.")}
                </div>
                {google.walletVerified && !google.linkedWallet && (
                  <button type="button" className="btn" onClick={google.onLink} data-testid="google-link-btn">
                    Link Google to my wallet username
                  </button>
                )}
                <button type="button" className="btn" onClick={google.onSignOut} data-testid="google-signout-wallet-btn">Sign out of Google</button>
              </>
            ) : (
              <button type="button" className="btn" onClick={google.onSignIn} data-testid="google-signin-wallet-btn">
                Sign in with Google
              </button>
            )}
            {google.message && <div className="card-sub" role="status">{google.message}</div>}
          </div>
        )}
        <div className="card-header">
          <div>
            <h2 className="card-title">Connect Stellar Wallet</h2>
            <div className="card-sub">Link your Stellar identity to {syndicateName}.</div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>

        {freighterDetected ? (
          <button
            type="button"
            className="btn btn-gold wallet-primary-btn"
            onClick={onConnectFreighter}
            disabled={freighterBusy}
            data-testid="wallet-connect-freighter"
          >
            {freighterBusy ? "Waiting for Freighter…" : "Connect Freighter Wallet"}
          </button>
        ) : (
          <a
            className="btn btn-gold wallet-primary-btn"
            href="https://www.freighter.app/"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="wallet-connect-freighter"
          >
            Connect Freighter Wallet
          </a>
        )}
        {!freighterDetected && (
          <div className="card-sub wallet-hint">Freighter extension not detected. Install it, or link a public address below.</div>
        )}
        {freighterError && (
          <div className="wallet-error" role="alert">
            {freighterError}
          </div>
        )}

        <div className="wallet-divider" aria-hidden="true">
          <span>or</span>
        </div>

        <form onSubmit={handleLink} className="wallet-link-form" noValidate>
          <label className="wallet-label" htmlFor="wallet-public-address">
            Link Public Stellar Address (G…)
          </label>
          <div className="wallet-link-row">
            <input
              ref={inputRef}
              id="wallet-public-address"
              className="input-field mono"
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={120}
              placeholder="G…"
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              aria-invalid={Boolean(linkError) || secretTyped}
              data-testid="wallet-address-input"
            />
            <button
              type="submit"
              className="btn btn-emerald"
              disabled={draft.trim().length === 0 || secretTyped}
              data-testid="wallet-link-btn"
            >
              Link Address
            </button>
          </div>
          {liveCheck && !linkError && (
            <div
              className={`wallet-format ${liveCheck.ok ? "ok" : "bad"}`}
              data-testid="wallet-format-check"
            >
              {liveCheck.ok ? "✓ Valid public Stellar address" : liveCheck.error}
            </div>
          )}
          {linkError && (
            <div
              className={linkError.secret ? "wallet-secret-warning" : "wallet-error"}
              role="alert"
              data-testid={linkError.secret ? "wallet-secret-warning" : "wallet-link-error"}
            >
              {linkError.text}
            </div>
          )}
        </form>

        <p className="wallet-note">
          Your Stellar public address links your syndicate to Live Sync (Who&apos;s Online &amp; Past Attacks). Never
          share your secret key.
        </p>
      </div>
    </div>
  );
};
