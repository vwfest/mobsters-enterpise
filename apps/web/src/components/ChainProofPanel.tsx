import React, { useState } from "react";
import {
  connectFreighter,
  detectFreighter,
  TESTNET_MANIFEST,
  verifyTestnetTxOnHorizon,
  type FreighterStatus,
} from "../engine/testnet";

export const ChainProofPanel: React.FC = () => {
  const [wallet, setWallet] = useState<FreighterStatus>({
    detected: detectFreighter(),
    connected: false,
    publicKey: null,
    network: null,
    error: null,
  });
  const [verifying, setVerifying] = useState(false);
  const [txResults, setTxResults] = useState<Record<string, { ok: boolean; ledger?: number; error?: string }>>({});

  const handleConnect = async () => {
    const status = await connectFreighter();
    setWallet(status);
  };

  const handleVerifyAll = async () => {
    setVerifying(true);
    const entries = await Promise.all(
      TESTNET_MANIFEST.transactions.map(async (tx) => [tx.hash, await verifyTestnetTxOnHorizon(tx.hash)] as const)
    );
    setTxResults(Object.fromEntries(entries));
    setVerifying(false);
  };

  const verifiedCount = Object.values(txResults).filter((r) => r.ok).length;

  return (
    <div className="panel-grid">
      <section className="card gold-border span-12">
        <div className="card-header">
          <div>
            <h2 className="card-title">Live Stellar Testnet Proof</h2>
            <div className="card-sub">
              Deployed Soroban smart contract for <strong>{TESTNET_MANIFEST.project}</strong> with 10/10 verified end-to-end transactions.
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="btn btn-gold" onClick={handleConnect}>
              {wallet.connected && wallet.publicKey
                ? `Freighter: ${wallet.publicKey.slice(0, 5)}…${wallet.publicKey.slice(-4)}`
                : wallet.detected
                ? "Connect Freighter"
                : "Freighter Wallet"}
            </button>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={verifying}
              onClick={handleVerifyAll}
            >
              {verifying
                ? "Querying Horizon..."
                : verifiedCount > 0
                ? `Verified ${verifiedCount}/10 Live`
                : "Verify 10 Txs on Horizon"}
            </button>
          </div>
        </div>

        {wallet.error && (
          <div className="card-sub" style={{ color: "var(--gold-bright)", marginBottom: 12 }}>
            {wallet.error}
          </div>
        )}

        <div className="stat-row" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginBottom: 14 }}>
          <div className="stat-box">
            <div className="stat-label">Soroban Contract ID</div>
            <div className="mono" style={{ marginTop: 4 }}>
              <a
                href={`https://stellar.expert/explorer/testnet/contract/${TESTNET_MANIFEST.contractId}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {TESTNET_MANIFEST.contractId}
              </a>
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Testnet USDC SAC</div>
            <div className="mono" style={{ marginTop: 4 }}>
              <a
                href={`https://stellar.expert/explorer/testnet/contract/${TESTNET_MANIFEST.usdcSacId}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {TESTNET_MANIFEST.usdcSacId}
              </a>
            </div>
          </div>
        </div>

        <div className="tx-list">
          {TESTNET_MANIFEST.transactions.map((tx) => {
            const check = txResults[tx.hash];
            return (
              <div key={tx.hash} className="tx-row">
                <div>
                  <div style={{ fontWeight: 700 }}>{tx.step}</div>
                  <div className="card-sub">{tx.description}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {check && (
                    <span className={`tag ${check.ok ? "emerald" : "crimson"}`}>
                      {check.ok ? `✓ Ledger ${check.ledger}` : `✗ ${check.error}`}
                    </span>
                  )}
                  <a
                    className="mono"
                    href={`https://stellar.expert/explorer/testnet/tx/${tx.hash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {tx.hash.slice(0, 10)}…{tx.hash.slice(-6)} ↗
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
