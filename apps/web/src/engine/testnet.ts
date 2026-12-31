export interface TestnetTx {
  step: string;
  description: string;
  hash: string;
}

export const LEGACY_V1_CONTRACT_ID: string = "CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA";

export const TESTNET_MANIFEST = {
  project: "mobsters-enterprise",
  network: "Stellar Testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  deployedAtUtc: "2026-12-31T19:14:47Z",
  contractId: "CDAIM3LGCK6ZAPQCIS75UKEC74ZJ4SHBN3ZTPNJB3M5BRII3MSDW4MDH",
  usdcSacId: "CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE",
  transactions: [
    {
      step: "initialize",
      description: "Initialize v2 Round 1 (72h), dev fee address & Velvet Syndicate Bot Thief",
      hash: "f00e3f99796d71617d98faee65211a510b59b5aac47c66f7752affac6b8c96b1",
    },
    {
      step: "fund_bounty_pool",
      description: "Fund segregated Testnet USDC jackpot/bounty pool with 50 USDC",
      hash: "62f73f83902df23164fc4407609e99209bc02945f1e4298a84ae00a0338770a6",
    },
    {
      step: "create_enterprise_a",
      description: "QA_Test_1_0101 creates syndicate with 100 Testnet USDC deposit",
      hash: "f2d8d40ac93422b367b80e60643207c23650ffc841841f17b893dd3ef9115d83",
    },
    {
      step: "create_enterprise_b",
      description: "QA_Test_2_0101 creates syndicate with 100 Testnet USDC deposit",
      hash: "e529c3d84751cfd2c948b8a629317e89b4306414650162ac33dd2c029568ea41",
    },
    {
      step: "hire_units_a",
      description: "QA_Test_1_0101 hires 6 Hitmen (3% Bot Thief siphon, 97% jackpot pool)",
      hash: "9d9411d0e8adc042ef4df380bfd0e9308df73057e25a800f9339744c186dd55d",
    },
    {
      step: "hire_units_b",
      description: "QA_Test_2_0101 hires 8 Hitmen (3% Bot Thief siphon, 97% jackpot pool)",
      hash: "5d7542a4c270b07624fb0ebe08c29c93651a84206553bf4fcafb7bc8d70cd8bd",
    },
    {
      step: "claim_bounty_turns",
      description: "QA_Test_1_0101 claims BonusTurns bounty (+100 turns next cycle)",
      hash: "849ee4de3f81c210fe2b54041fcf78f80b633bf03e921471987df86752a78c72",
    },
    {
      step: "claim_bounty_usdc",
      description: "QA_Test_2_0101 claims AttackBoost bounty (+15% attack power for 5 min)",
      hash: "3e3576701de4c0a08ccf911a5fd71fbc19061371afae4fcc277d364ef3e27846",
    },
    {
      step: "scout_enterprise",
      description: "QA_Test_1_0101 scouts QA_Test_2_0101 for 2 Testnet USDC (6h intel expiry)",
      hash: "bbed6e13bf251270ce731175e57792513603dad6ba413b193336ba8674b3f08a",
    },
    {
      step: "withdraw_cash",
      description: "QA_Test_1_0101 withdraws 10 unlocked Testnet USDC",
      hash: "a950af6d4870ac9c7cc458a2f247a5cf06bbb083ea8ccdbefb44bcacbd047296",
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
