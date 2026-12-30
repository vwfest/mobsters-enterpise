import { useCallback, useEffect, useState } from "react";
import { isJudgesPath } from "../engine/judgesDemo";

export const STARTER_PACK_LABEL = "Beta · Test USDC, no real value";
type PackState = "hidden" | "available" | "claiming" | "claimed" | "pending" | "daily_limit" | "already_claimed";

const HASH_RE = /^[0-9a-f]{64}$/;

export function StarterPackClaim({ enabled, onChanged }: { enabled: boolean; onChanged?: () => void }) {
  const [state, setState] = useState<PackState>("hidden");
  const [tx, setTx] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled || isJudgesPath()) return setState("hidden");
    try {
      const r = await fetch("/api/starter-pack", { credentials: "same-origin" });
      if (r.status === 401 || r.status === 503 || !r.ok) return setState("hidden");
      const d = (await r.json()) as Record<string, unknown>;
      if (d.claimed === true) {
        setTx(typeof d.tx_hash === "string" && HASH_RE.test(d.tx_hash) ? d.tx_hash : null);
        setState(d.status === "reserved" ? "pending" : "claimed");
      } else if (d.eligible === true) setState("available");
      else setState("hidden");
    } catch {
      setState("hidden");
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (state === "claimed" || state === "already_claimed") onChanged?.();
  }, [state, onChanged]);

  const claim = async () => {
    setState("claiming");
    setMsg(null);
    try {
      const r = await fetch("/api/starter-pack", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      if (r.ok) {
        setTx(typeof d.tx_hash === "string" && HASH_RE.test(d.tx_hash) ? d.tx_hash : null);
        setState(r.status === 202 || d.status === "pending" ? "pending" : "claimed");
        return;
      }
      if (r.status === 429) return setState("daily_limit");
      if (r.status === 409 && typeof d.error === "string" && /already/i.test(d.error)) {
        await refresh();
        setState((s) => (s === "claimed" || s === "pending" ? s : "already_claimed"));
        return;
      }
      setMsg(typeof d.error === "string" ? d.error : "Could not claim the starter pack.");
      setState("available");
    } catch {
      setMsg("Network error. Please try again.");
      setState("available");
    }
  };

  if (state === "hidden" || isJudgesPath()) return null;
  return (
    <div className="starter-pack" data-testid="starter-pack" data-state={state}>
      <span className="starter-pack-label" data-testid="starter-pack-label">{STARTER_PACK_LABEL}</span>
      {state === "available" && (
        <button type="button" className="btn" onClick={() => void claim()} data-testid="starter-pack-claim-btn">
          Claim Beta starter pack (100 test USDC)
        </button>
      )}
      {state === "claiming" && <span data-testid="starter-pack-claiming">Claiming your starter pack…</span>}
      {(state === "claimed" || state === "pending") && (
        <span data-testid="starter-pack-claimed">
          {state === "pending" ? "Starter pack submitted. Confirming on Testnet…" : "Starter pack claimed: 100 test USDC."}{" "}
          {tx && (
            <a href={"https://stellar.expert/explorer/testnet/tx/" + tx} target="_blank" rel="noopener noreferrer" data-testid="starter-pack-tx-link">
              View on Testnet explorer
            </a>
          )}
        </span>
      )}
      {state === "daily_limit" && <span data-testid="starter-pack-daily">Daily limit reached. Today's starter packs are all claimed. Try again tomorrow.</span>}
      {state === "already_claimed" && <span data-testid="starter-pack-already">Already claimed. Each Google account gets one starter pack.</span>}
      {msg && <span className="wallet-error" role="alert">{msg}</span>}
    </div>
  );
}
