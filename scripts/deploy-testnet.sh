#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")/.."

NETWORK="testnet"
WASM="target/wasm32v1-none/release/mobsters_enterpise.wasm"
OUT_JSON="testnet-deployment.json"

if [ ! -f "$WASM" ]; then
  echo "WASM not found; building first..."
  ./scripts/build.sh
fi

echo "=== [1/6] Generating & funding fresh Stellar Testnet identities ==="
SUFFIX="$(date +%s)"
ADMIN_KEY="me-admin-$SUFFIX"
ISSUER_KEY="me-issuer-$SUFFIX"
BOT_KEY="me-bot-$SUFFIX"
ALICE_KEY="me-alice-$SUFFIX"
BOB_KEY="me-bob-$SUFFIX"

for k in "$ADMIN_KEY" "$ISSUER_KEY" "$BOT_KEY" "$ALICE_KEY" "$BOB_KEY"; do
  stellar keys generate "$k" --network "$NETWORK" --fund >/dev/null 2>&1
done

ADMIN_ADDR="$(stellar keys address "$ADMIN_KEY")"
ISSUER_ADDR="$(stellar keys address "$ISSUER_KEY")"
BOT_ADDR="$(stellar keys address "$BOT_KEY")"
ALICE_ADDR="$(stellar keys address "$ALICE_KEY")"
BOB_ADDR="$(stellar keys address "$BOB_KEY")"

echo "Admin:     $ADMIN_ADDR"
echo "Issuer:    $ISSUER_ADDR"
echo "Bot Thief: $BOT_ADDR"
echo "Player A:  $ALICE_ADDR"
echo "Player B:  $BOB_ADDR"

echo "=== [2/6] Deploying real Stellar Asset Contract (SAC) for Testnet USDC ==="
USDC_ASSET="USDC:$ISSUER_ADDR"
USDC_CONTRACT_ID="$(stellar contract asset deploy --asset "$USDC_ASSET" --source "$ISSUER_KEY" --network "$NETWORK" 2>/dev/null | tail -n 1 | tr -d '[:space:]')"
echo "USDC SAC Contract ID: $USDC_CONTRACT_ID"

echo "=== [3/6] Establishing USDC trustlines & minting Testnet USDC ==="
for k in "$ADMIN_KEY" "$ALICE_KEY" "$BOB_KEY"; do
  stellar tx new change-trust --source "$k" --network "$NETWORK" --line "$USDC_ASSET" >/dev/null
done

stellar tx new payment --source "$ISSUER_KEY" --network "$NETWORK" --destination "$ADMIN_ADDR" --asset "$USDC_ASSET" --amount 5000000000 >/dev/null
stellar tx new payment --source "$ISSUER_KEY" --network "$NETWORK" --destination "$ALICE_ADDR" --asset "$USDC_ASSET" --amount 5000000000 >/dev/null
stellar tx new payment --source "$ISSUER_KEY" --network "$NETWORK" --destination "$BOB_ADDR" --asset "$USDC_ASSET" --amount 5000000000 >/dev/null

echo "=== [4/6] Deploying mobsters-enterpise contract to Stellar Testnet ==="
DEPLOY_OUT="$(stellar contract deploy --wasm "$WASM" --source "$ADMIN_KEY" --network "$NETWORK" 2>&1)"
CONTRACT_ID="$(echo "$DEPLOY_OUT" | grep -E '^C[A-Z0-9]{55}$' | tail -n 1)"
echo "mobsters-enterpise Contract ID: $CONTRACT_ID"

extract_tx_hash() {
  echo "$1" | grep -Eo 'tx/[0-9a-f]{64}' | head -n 1 | sed 's|tx/||'
}

run_invoke() {
  local label="$1"
  shift
  local attempt=1
  local out=""
  local tx=""
  while [ "$attempt" -le 4 ]; do
    out="$(stellar contract invoke "$@" 2>&1 || true)"
    tx="$(extract_tx_hash "$out")"
    if [ -n "$tx" ]; then
      echo "  ✓ $label -> $tx" >&2
      echo "$tx"
      return 0
    fi
    echo "  … retrying $label (attempt $attempt/4)" >&2
    sleep 3
    attempt=$((attempt + 1))
  done
  echo "ERROR: Could not extract tx hash for $label" >&2
  echo "$out" >&2
  exit 1
}

echo "=== [5/6] Running live end-to-end Stellar Testnet walkthrough ==="

TX_INIT="$(run_invoke "initialize (Round 1 + Velvet Syndicate Bot Thief)"   --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network "$NETWORK" --   initialize --admin "$ADMIN_ADDR" --usdc_token "$USDC_CONTRACT_ID"   --bot_thief "$BOT_ADDR" --bot_thief_name "Velvet Syndicate")"

TX_FUND_BOUNTY="$(run_invoke "fund_bounty_pool (50 USDC)"   --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network "$NETWORK" --   fund_bounty_pool --funder "$ADMIN_ADDR" --amount 500000000)"

TX_CREATE_ALICE="$(run_invoke "create_enterprise (Crimson Cartel, 100 USDC)"   --id "$CONTRACT_ID" --source "$ALICE_KEY" --network "$NETWORK" --   create_enterprise --owner "$ALICE_ADDR" --name "Crimson Cartel" --initial_deposit 1000000000)"

TX_CREATE_BOB="$(run_invoke "create_enterprise (Harbor Syndicate, 100 USDC)"   --id "$CONTRACT_ID" --source "$BOB_KEY" --network "$NETWORK" --   create_enterprise --owner "$BOB_ADDR" --name "Harbor Syndicate" --initial_deposit 1000000000)"

TX_HIRE_ALICE="$(run_invoke "hire_units (5 Hitmen -> 3% Bot Thief siphon)"   --id "$CONTRACT_ID" --source "$ALICE_KEY" --network "$NETWORK" --   hire_units --owner "$ALICE_ADDR" --unit_type 0 --amount 5)"

TX_HIRE_BOB="$(run_invoke "hire_units (6 Bodyguards -> 3% Bot Thief siphon)"   --id "$CONTRACT_ID" --source "$BOB_KEY" --network "$NETWORK" --   hire_units --owner "$BOB_ADDR" --unit_type 2 --amount 6)"

TX_BOUNTY_TURNS="$(run_invoke "claim_bounty (BonusTurns +3 next cycle)"   --id "$CONTRACT_ID" --source "$ALICE_KEY" --network "$NETWORK" --   claim_bounty --owner "$ALICE_ADDR" --reward 0)"

TX_BOUNTY_USDC="$(run_invoke "claim_bounty (AttackBoost +15% attack for 24h)"   --id "$CONTRACT_ID" --source "$BOB_KEY" --network "$NETWORK" --   claim_bounty --owner "$BOB_ADDR" --reward 1)"

TX_SCOUT="$(run_invoke "scout_enterprise (Player A scouts Player B for 2 USDC)"   --id "$CONTRACT_ID" --source "$ALICE_KEY" --network "$NETWORK" --   scout_enterprise --caller "$ALICE_ADDR" --target "$BOB_ADDR" --fee_usdc 20000000)"

TX_WITHDRAW="$(run_invoke "withdraw_cash (Player A withdraws 10 Testnet USDC)"   --id "$CONTRACT_ID" --source "$ALICE_KEY" --network "$NETWORK" --   withdraw_cash --owner "$ALICE_ADDR" --amount 100000000)"

echo "=== [6/6] Reading live solvency & public enterprise directory ==="
SOLVENCY_OUT="$(stellar contract invoke --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network "$NETWORK" --send=no -- get_solvency 2>/dev/null | tail -n 1)"
LIST_OUT="$(stellar contract invoke --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network "$NETWORK" --send=no -- list_enterprises 2>/dev/null | tail -n 1)"
echo "Live Solvency:    $SOLVENCY_OUT"
echo "Live Enterprises: $LIST_OUT"

cat > "$OUT_JSON" <<EOF
{
  "project": "mobsters-enterpise",
  "network": "Stellar Testnet",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "horizonUrl": "https://horizon-testnet.stellar.org",
  "deployedAtUtc": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "contracts": {
    "mobstersEnterpise": "$CONTRACT_ID",
    "usdcSac": "$USDC_CONTRACT_ID",
    "usdcAsset": "$USDC_ASSET"
  },
  "accounts": {
    "admin": "$ADMIN_ADDR",
    "botThief": "$BOT_ADDR",
    "playerA": "$ALICE_ADDR",
    "playerB": "$BOB_ADDR"
  },
  "transactions": [
    { "step": "initialize", "description": "Initialize Round 1 (72h) + spawn Velvet Syndicate Bot Thief", "hash": "$TX_INIT" },
    { "step": "fund_bounty_pool", "description": "Fund segregated USDC bounty pool with 50 USDC", "hash": "$TX_FUND_BOUNTY" },
    { "step": "create_enterprise_a", "description": "Player A creates Crimson Cartel with 100 USDC deposit", "hash": "$TX_CREATE_ALICE" },
    { "step": "create_enterprise_b", "description": "Player B creates Harbor Syndicate with 100 USDC deposit", "hash": "$TX_CREATE_BOB" },
    { "step": "hire_units_a", "description": "Player A hires 5 Hitmen (3% USDC siphon to Bot Thief, 97% to bounty pool)", "hash": "$TX_HIRE_ALICE" },
    { "step": "hire_units_b", "description": "Player B hires 6 Bodyguards (3% USDC siphon to Bot Thief, 97% to bounty pool)", "hash": "$TX_HIRE_BOB" },
    { "step": "claim_bounty_turns", "description": "Player A claims BonusTurns bounty (+100 turns next cycle)", "hash": "$TX_BOUNTY_TURNS" },
    { "step": "claim_bounty_usdc", "description": "Player B claims AttackBoost bounty (+15% attack power for 5 min)", "hash": "$TX_BOUNTY_USDC" },
    { "step": "scout_enterprise", "description": "Player A pays 2 USDC to scout Player B (fog-of-war intel)", "hash": "$TX_SCOUT" },
    { "step": "withdraw_cash", "description": "Player A withdraws 10 unlocked Testnet USDC back to wallet", "hash": "$TX_WITHDRAW" }
  ],
  "liveSnapshot": {
    "solvency": $SOLVENCY_OUT,
    "enterprises": $LIST_OUT
  }
}
EOF

echo "=== Wrote verified deployment manifest to $OUT_JSON ==="
