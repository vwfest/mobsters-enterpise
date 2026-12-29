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
  deployedAtUtc: "2026-12-29T20:10:08Z",
  contractId: "CBOIWSBGZUPBQBY2TKNQWHMAZ2LX7PCZ67ZJWPKDSDN7MUUX57PQ3PVP",
  usdcSacId: "CAPLJ7DSFSH4KDUXUFXKFAG5624M4TTERMCRATYGU5PN3KUEDIFNSTDU",
  transactions: [
    {
      step: "initialize",
      description: "Initialize Round 1 (72h) + spawn Velvet Syndicate Bot Thief",
      hash: "26b20f51b7ad68988e128e831622427a1b184f003783885bdea7389089752ae1",
    },
    {
      step: "fund_bounty_pool",
      description: "Fund segregated USDC bounty pool with 50 USDC",
      hash: "1f31e8f5e7e16ff136b66a1fb35b53710883ebeb83c92c72853137e331971515",
    },
    {
      step: "create_enterprise_a",
      description: "Player A creates Crimson Cartel with 100 USDC deposit",
      hash: "cf39f84554dc34e4c9fb4962de649b678e39da374dee172e754a49c0efd1c4bd",
    },
    {
      step: "create_enterprise_b",
      description: "Player B creates Harbor Syndicate with 100 USDC deposit",
      hash: "2787c1bc5d681906b25cdce682abd9770b4a1421a9f167c5d69ab601d21d5be9",
    },
    {
      step: "hire_units_a",
      description: "Player A hires 5 Hitmen (3% Bot Thief siphon, 97% bounty pool)",
      hash: "620d9a7bfad80ed4d1260376e882f1307de386ae631c780a60d822e973da33eb",
    },
    {
      step: "hire_units_b",
      description: "Player B hires 6 Bodyguards (3% Bot Thief siphon, 97% bounty pool)",
      hash: "9424de617cd9e7262a40e7f12cedac5f22d4279550eca558d77a0a6e2dcd8e2c",
    },
    {
      step: "claim_bounty_turns",
      description: "Player A claims BonusTurns bounty (+3 turns next cycle)",
      hash: "efd626e6a4fb0beba8d5b9b369e2d6f126428bff786bf4cd110c5b29de375e5a",
    },
    {
      step: "claim_bounty_usdc",
      description: "Player B claims 2 USDC bounty from segregated bounty pool",
      hash: "56938331312370285d57347781a08e5884bff96c508c15fceb0291dd91e10bf0",
    },
    {
      step: "scout_enterprise",
      description: "Player A pays 2 USDC to scout Player B (fog-of-war intel)",
      hash: "af5d05d51d4d0863ccfe13047977f1452b5249a5c9804323946bd36266c88c09",
    },
    {
      step: "withdraw_cash",
      description: "Player A withdraws 10 unlocked real USDC back to wallet",
      hash: "9969433c45ba9b12e6b84df45f8cdf2b996329357b3897eee819cc53aa949688",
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
