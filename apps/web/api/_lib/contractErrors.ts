import { b64ToBytes, decodeContractId, TEST_USDC_SAC } from "./txGuard.js";

/** Must match src/errors.rs exactly. */
export const CONTRACT_ERROR_TABLE: Record<number, { name: string; message: string }> = {
  1: { name: "AlreadyInitialized", message: "The game is already initialized." },
  2: { name: "NotInitialized", message: "The game is not initialized yet." },
  3: { name: "Unauthorized", message: "You are not authorized to do that." },
  4: { name: "Reentrancy", message: "The game rejected a repeated nested call." },
  5: { name: "InvalidAmount", message: "Enter an amount greater than zero." },
  6: { name: "ArithmeticOverflow", message: "That amount is outside the supported range." },
  7: { name: "EnterpriseAlreadyExists", message: "Your syndicate already exists on this contract." },
  8: { name: "EnterpriseNotFound", message: "No enterprise on this contract yet. Create your syndicate first (needs Test USDC: claim the starter pack first)." },
  9: { name: "InsufficientTurns", message: "Not enough turns." },
  10: { name: "InsufficientUnlockedCash", message: "Not enough unlocked cash in your syndicate vault. Funds locked in the vault cannot be spent or withdrawn." },
  11: { name: "InsufficientBountyPool", message: "The bounty pool does not have enough Test USDC." },
  12: { name: "SelfAttackNotAllowed", message: "You cannot attack your own syndicate." },
  13: { name: "TargetProtected", message: "That target is protected by its new-enterprise shield." },
  14: { name: "NoUnitsSent", message: "Send at least one unit to attack." },
  15: { name: "InvalidUnitMix", message: "That combination of units is not allowed for this attack." },
  16: { name: "InsufficientUnits", message: "Not enough units for this action." },
  17: { name: "RoundEnded", message: "This round has ended." },
  18: { name: "RoundStillActive", message: "This round is still active." },
  19: { name: "AlreadySettled", message: "This syndicate has already settled this round." },
  20: { name: "UnsettledEnterprisesRemain", message: "Some syndicates have not settled this round yet." },
  21: { name: "BonusTurnCapExceeded", message: "You have reached the bonus turn limit." },
  22: { name: "InvalidName", message: "Enter a valid syndicate name." },
  23: { name: "BotThiefCannotAttack", message: "This syndicate cannot attack." },
  24: { name: "SelfScoutNotAllowed", message: "You cannot scout your own syndicate." },
  25: { name: "ScoutFeeTooLow", message: "The scout fee is too low." },
  26: { name: "InvalidBotThiefAddress", message: "Invalid address for this game role." },
  27: { name: "RankGapTooLarge", message: "Syndicate Rank gap is too large for that attack." },
  28: { name: "BountyCooldownActive", message: "This bounty is on cooldown. Try again later." },
  29: { name: "AttackCooldownActive", message: "You already raided this target within the last hour." },
  30: { name: "DepositBelowMinimum", message: "Initial deposit must be at least 1.00 Testnet USDC." },
  31: { name: "JackpotNotFinalized", message: "This round's jackpot has not been finalized yet." },
  32: { name: "NotJackpotWinner", message: "You are not a jackpot winner for this round." },
  33: { name: "JackpotAlreadyClaimed", message: "You already claimed your jackpot payout for this round." },
  34: { name: "DevFeeAlreadyClaimed", message: "The developer fee for this round has already been claimed." },
  35: { name: "InvalidRoundDuration", message: "Round duration is below the minimum allowed." },
};

export const CONTRACT_ERRORS: Record<number, string> = Object.fromEntries(
  Object.entries(CONTRACT_ERROR_TABLE).map(([code, entry]) => [Number(code), entry.message])
);

export const WALLET_FUNDS_ERROR = "Not enough Test USDC in your Testnet account wallet. This action needs additional Test USDC there; nothing was deposited.";

function contains(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  outer: for (let i = start; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/** Soroban returns diagnostic events separately from the short simulation error. */
export function classifyTokenError(events: unknown): "wallet_balance" | "missing_trustline" | null {
  if (!Array.isArray(events)) return null;
  const sac = decodeContractId(TEST_USDC_SAC);
  if (!sac) return null;
  const te = new TextEncoder();
  for (const e of events.slice(0, 200)) {
    if (typeof e !== "string" || e.length > 20000) continue;
    const b = b64ToBytes(e);
    // DiagnosticEvent: bool + event extension (4) + contract id optional flag (4).
    if (!b || b.length < 45) continue;
    const isSac = b[8] === 0 && b[9] === 0 && b[10] === 0 && b[11] === 1 &&
      sac.every((v, i) => b[12 + i] === v);
    if (!isSac) continue;
    if (contains(b, te.encode("trustline entry is missing")) >= 0) return "missing_trustline";
    if (contains(b, te.encode("resulting balance is not within the allowed range")) >= 0 ||
        contains(b, te.encode("balance is not sufficient")) >= 0) return "wallet_balance";
  }
  return null;
}

export function contractErrorText(simError: string, events?: unknown, action?: string): string {
  const m = /Error\(Contract, #(\d+)\)/.exec(simError);
  const code = m ? Number(m[1]) : null;
  const token = classifyTokenError(events);
  if (token === "missing_trustline" || /trustline entry is missing/i.test(simError))
    return "Your Testnet account has no Test USDC trustline yet. Claim the starter pack first.";
  if (token === "wallet_balance" || /balance is not sufficient|insufficient balance|resulting balance is not within the allowed range/i.test(simError))
    return WALLET_FUNDS_ERROR;
  // deposit_cash and create_enterprise never return the game's #10; a #10 here comes from the token transfer.
  if (code === 10 && (action === "deposit_cash" || action === "create_enterprise")) return WALLET_FUNDS_ERROR;
  if (code !== null && CONTRACT_ERRORS[code]) return CONTRACT_ERRORS[code];
  return code !== null ? "The game rejected this action (contract error #" + code + ")." : "The game rejected this action.";
}
