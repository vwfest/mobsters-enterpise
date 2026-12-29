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
  deployedAtUtc: "2026-12-29T17:48:28Z",
  contractId: "CCJVTHIPEATZ43QQRLL54K7LTC2LTZ5XMCQFEECJCENJV26KRQOKN2W6",
  usdcSacId: "CCYJHABQZGQP5GF5SRFH3KOU6OHM3JI2KYABD5YPEG4TMPYO4RIWYBJS",
  transactions: [
    {
      step: "initialize",
      description: "Initialize Round 1 (72h) + spawn Velvet Syndicate Bot Thief",
      hash: "db5df77243c087074b76e28ec112f4779471ec30e5352f574452de737cc2baa3",
    },
    {
      step: "fund_bounty_pool",
      description: "Fund segregated USDC bounty pool with 50 USDC",
      hash: "0a812aec955a2797fd341a4c82bba1aa4413790d55fd5a8c2c8d81d58937a5cd",
    },
    {
      step: "create_enterprise_a",
      description: "Player A creates Crimson Cartel with 100 USDC deposit",
      hash: "facbb499d1517d8ff1516ec5c4d924ec4829185788eceb87da60620d5f0a244b",
    },
    {
      step: "create_enterprise_b",
      description: "Player B creates Harbor Syndicate with 100 USDC deposit",
      hash: "c2068e3b6a8f4d8d16b71797859bb6c49c8128942b653e0b8ec7f1b9f6857a1a",
    },
    {
      step: "hire_units_a",
      description: "Player A hires 5 Hitmen (3% Bot Thief siphon, 97% bounty pool)",
      hash: "82ebbf698633f41711948180a04c85bd4d8aa576f703059af1cbd665aadd301c",
    },
    {
      step: "hire_units_b",
      description: "Player B hires 6 Bodyguards (3% Bot Thief siphon, 97% bounty pool)",
      hash: "d5b34691f3c5d680db6c2af2fb120ced068fa0f2af715020d407e80fa6f488d2",
    },
    {
      step: "claim_bounty_turns",
      description: "Player A claims BonusTurns bounty (+3 turns next cycle)",
      hash: "f8870038b1719272bf06a3135eb44c18279735c146c451882377c16aaea34147",
    },
    {
      step: "claim_bounty_usdc",
      description: "Player B claims 2 USDC bounty from segregated bounty pool",
      hash: "6afeae4ede5fcd795ee705a5a26664bf3c1f931a577f773d4875dbd0fa9dd2bc",
    },
    {
      step: "scout_enterprise",
      description: "Player A pays 2 USDC to scout Player B (fog-of-war intel)",
      hash: "39f7fa63d3b370bb192cfcbac24620e6be8c8b82512fb07a86509e849efbcf30",
    },
    {
      step: "withdraw_cash",
      description: "Player A withdraws 10 unlocked real USDC back to wallet",
      hash: "8f553f7558554e6c8f9005a1ad9daf650c0829cbbd9274990ee0480b5f9a8a46",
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
