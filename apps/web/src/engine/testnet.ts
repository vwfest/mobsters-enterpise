export interface TestnetTx {
  step: string;
  description: string;
  hash: string;
}

export const TESTNET_MANIFEST = {
  project: "mobsters-enterpise",
  network: "Stellar Testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  deployedAtUtc: "2026-12-30T08:33:10Z",
  contractId: "CDSEANISRTBJ4A7U56CC4Z4UMZS2QR3F6NGPWIK5ODHCHROGY6TAFCPP",
  usdcSacId: "CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE",
  transactions: [
    {
      step: "initialize",
      description: "Initialize Round 1 (72h) + spawn Velvet Syndicate Bot Thief",
      hash: "eff6e105820a536eab1be00999d5c129db0a099695b28877310e16913b95a6b4",
    },
    {
      step: "fund_bounty_pool",
      description: "Fund segregated USDC bounty pool with 50 USDC",
      hash: "10f138725c4e4ab4b09ccf77c6bd0b72a2bcaf35c0c6ec5bf95df323b8eddd54",
    },
    {
      step: "create_enterprise_a",
      description: "Player A creates Crimson Cartel with 100 USDC deposit",
      hash: "d35816690ded49d6d448f0003cdc6a02b667badc8bb712f82b8e33fbc36e6746",
    },
    {
      step: "create_enterprise_b",
      description: "Player B creates Harbor Syndicate with 100 USDC deposit",
      hash: "a921145a2c8812e99a83136f5498c7a2d986c7787ec6b408902aae8b9fec01fa",
    },
    {
      step: "hire_units_a",
      description: "Player A hires 5 Hitmen (3% USDC siphon to Bot Thief, 97% to bounty pool)",
      hash: "d215c32f292a92723b645ef86d7f969cebaa1f9d3d54f8abffbb4011269d2107",
    },
    {
      step: "hire_units_b",
      description: "Player B hires 6 Bodyguards (3% USDC siphon to Bot Thief, 97% to bounty pool)",
      hash: "7a12a938b20567033a3f7888c79db8979fe51d02ab19505b68c1b3d230f63dc4",
    },
    {
      step: "claim_bounty_turns",
      description: "Player A claims BonusTurns bounty (+100 turns next cycle)",
      hash: "b1ddb0a5788181f25a3c52a422f27c1f653fc9921771780fb3a7cca99eebeb93",
    },
    {
      step: "claim_bounty_usdc",
      description: "Player B claims AttackBoost bounty (+15% attack power for 5 min)",
      hash: "11ceb9145b306472bb5d1a16daffaadc1ea6bab9ba8fbfc46abbb1798e709977",
    },
    {
      step: "scout_enterprise",
      description: "Player A pays 2 USDC to scout Player B (fog-of-war intel)",
      hash: "4c587b6fc80f5811486c07f53a62de0133bee413b41ba91ba1a79387dbe53311",
    },
    {
      step: "withdraw_cash",
      description: "Player A withdraws 10 unlocked real USDC back to wallet",
      hash: "59322cd9140d778888d45893a3c0e2548dc71461ce5adbdbf61b0137070d75ec",
    },
  ] as TestnetTx[],
};

export interface FreighterStatus {
  detected: boolean;
  connected: boolean;
  publicKey: string | null;
  network: string | null;
  error: string | null;
}

interface WindowWithFreighter extends Window {
  freighterApi?: {
    isConnected?: () => Promise<boolean | { isConnected: boolean }>;
    requestAccess?: () => Promise<string | { address?: string; error?: string }>;
    getPublicKey?: () => Promise<string>;
    getNetwork?: () => Promise<string | { network?: string }>;
  };
}

export function detectFreighter(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean((window as WindowWithFreighter).freighterApi);
}

export async function connectFreighter(): Promise<FreighterStatus> {
  if (typeof window === "undefined") {
    return { detected: false, connected: false, publicKey: null, network: null, error: null };
  }
  const api = (window as WindowWithFreighter).freighterApi;
  if (!api) {
    return {
      detected: false,
      connected: false,
      publicKey: null,
      network: null,
      error: "Freighter wallet extension not detected. Sandbox Mode is fully playable right now.",
    };
  }
  try {
    let publicKey: string | null = null;
    if (api.requestAccess) {
      const res = await api.requestAccess();
      publicKey = typeof res === "string" ? res : res.address ?? null;
    } else if (api.getPublicKey) {
      publicKey = await api.getPublicKey();
    }
    let network: string | null = "TESTNET";
    if (api.getNetwork) {
      const net = await api.getNetwork();
      network = typeof net === "string" ? net : net.network ?? "TESTNET";
    }
    return {
      detected: true,
      connected: Boolean(publicKey),
      publicKey,
      network,
      error: publicKey ? null : "Wallet connection was cancelled.",
    };
  } catch (err) {
    return {
      detected: true,
      connected: false,
      publicKey: null,
      network: null,
      error: err instanceof Error ? err.message : "Failed to connect Freighter.",
    };
  }
}

export async function verifyTestnetTxOnHorizon(
  hash: string
): Promise<{ ok: boolean; ledger?: number; error?: string }> {
  try {
    const res = await fetch(`${TESTNET_MANIFEST.horizonUrl}/transactions/${hash}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { successful?: boolean; ledger?: number };
    return { ok: data.successful === true, ledger: data.ledger };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}
