export function parseUsdcBalance(value: string | null): bigint | null {
  if (value === null || !/^[0-9]+(\.[0-9]{1,7})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, "0"));
}

/** The contract adds to locked cash; the UI's Lock 50% sets a target. Locks last until settlement. */
export function additionalLockAmount(cash: bigint, locked: bigint): bigint {
  if (cash <= 0n || locked < 0n || locked > cash) return 0n;
  const target = cash / 2n;
  return target > locked ? target - locked : 0n;
}
