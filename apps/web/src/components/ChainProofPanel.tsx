import React, { useState } from "react";
import {
  detectFreighter,
  TESTNET_MANIFEST,
  verifyTestnetTxOnHorizon,
} from "../engine/testnet";
import { shortenAddress, walletModeLabel, type WalletSession } from "../engine/wallet";

interface ChainProofPanelProps {
  wallet: WalletSession;
  onOpenWallet: () => void;
}

export const ChainProofPanel: React.FC<ChainProofPanelProps> = ({ wallet, onOpenWallet }) => {
  const [verifying, setVerifying] = useState(false);
  const [txResults, setTxResults] = useState<Record<string, { ok: boolean; ledger?: number; error?: string }>>({});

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
            <button type="button" className="btn btn-gold" onClick={onOpenWallet}
              data-testid="proof-wallet-btn"
              title={wallet.connected ? walletModeLabel(wallet) : "Connect your Stellar wallet"}>
              {wallet.connected && wallet.publicKey
                ? `${wallet.mode === "freighter" ? "Freighter" : "Wallet"}: ${shortenAddress(wallet.publicKey)}`
                : detectFreighter()
                ? "Connect Freighter"
                : "Connect Wallet"}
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
