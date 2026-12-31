export interface TestnetTx {
  step: string;
  description: string;
  hash: string;
}

export const LEGACY_V1_CONTRACT_ID = "CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA";

export const TESTNET_MANIFEST = {
  project: "mobsters-enterprise",
  network: "Stellar Testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  deployedAtUtc: "2026-12-30T18:56:08Z",
  contractId: "CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA",
  usdcSacId: "CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE",
  transactions: [
    {
      step: "initialize",
      description: "Initialize Round 1 (72h) + spawn Velvet Syndicate Bot Thief",
      hash: "208880d7de89f66fa6d71a02cd261a6490247d93f6750f522feda407a2a31527",
    },
    {
      step: "fund_bounty_pool",
      description: "Fund segregated USDC bounty pool with 50 USDC",
      hash: "c7b649a0b35c498b25bd39b93b7701c06c8a38c0e93b21acf4d6bbe887da405b",
    },
    {
      step: "create_enterprise_a",
      description: "Player A creates Crimson Cartel with 100 USDC deposit",
      hash: "cddf67075e40bc0733816c0b14e57b1497cf3cc7d150b593684e54bda015fbfc",
    },
    {
      step: "create_enterprise_b",
      description: "Player B creates Harbor Syndicate with 100 USDC deposit",
      hash: "8bb6d0a637b9da325d8890c4d8f8eb0283bf8b2d9a6cdefd0bfb8b5c2a266bb7",
    },
    {
      step: "hire_units_a",
      description: "Player A hires 5 Hitmen (3% USDC siphon to Bot Thief, 97% to bounty pool)",
      hash: "ed6c5c1b25f83ac65264cd695bfcb520ec9375e8442f70e7b45b03bddc923e4e",
    },
    {
      step: "hire_units_b",
      description: "Player B hires 6 Bodyguards (3% USDC siphon to Bot Thief, 97% to bounty pool)",
      hash: "715ba7fe9c9f4ddaf4fd85567c4d446dc6fb5858fcb3e3d34c30f349fbdf7f1b",
    },
    {
      step: "claim_bounty_turns",
      description: "Player A claims BonusTurns bounty (+100 turns next cycle)",
      hash: "c458819f68696c2e5be73b14f26523650aea3c24298f326a0da8aaf1a07a72a1",
    },
    {
      step: "claim_bounty_usdc",
      description: "Player B claims AttackBoost bounty (+15% attack power for 5 min)",
      hash: "a27058106acdac02519b794d0a6258aee1cdac4bb9060a13927434f3a7dfac1f",
    },
    {
      step: "scout_enterprise",
      description: "Player A pays 2 USDC to scout Player B (fog-of-war intel)",
      hash: "85ed75119998cea36a0165f76754414e1eb0b44965d79595bc63b9d8a7edfab1",
    },
    {
      step: "withdraw_cash",
      description: "Player A withdraws 10 unlocked Testnet USDC back to wallet",
      hash: "580729f8b9a7df525963d43db41d7039b1e20630a7e3c1af90662f5c59e54524",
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
