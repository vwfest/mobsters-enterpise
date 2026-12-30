#!/usr/bin/env bash
# One-click Testnet redeploy for mobsters-enterpise.
#
# DRY RUN BY DEFAULT: prints the plan and changes nothing. Pass --execute to run it.
# Testnet only. Uses stellar CLI identities BY NAME; secret keys are never printed or exported.
#
# Usage:
#   scripts/redeploy-testnet.sh [--execute] [--network testnet]
#       [--admin NAME] [--issuer NAME] [--bot NAME] [--alice NAME] [--bob NAME]
#       [--reuse-sac] [--new-identities] [--fresh]
#
# Idempotent: progress is recorded in .redeploy-testnet-state.json (gitignored) so a re-run
# resumes instead of deploying or initializing twice. --fresh starts a new redeploy.
set -euo pipefail

cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"

EXECUTE=0
NETWORK="testnet"
REUSE_SAC=0
NEW_IDS=0
FRESH=0
ADMIN_KEY="" ISSUER_KEY="" BOT_KEY="" ALICE_KEY="" BOB_KEY=""

while [ $# -gt 0 ]; do
  case "$1" in
    --execute) EXECUTE=1 ;;
    --network) NETWORK="${2:-}"; shift ;;
    --admin) ADMIN_KEY="${2:-}"; shift ;;
    --issuer) ISSUER_KEY="${2:-}"; shift ;;
    --bot) BOT_KEY="${2:-}"; shift ;;
    --alice) ALICE_KEY="${2:-}"; shift ;;
    --bob) BOB_KEY="${2:-}"; shift ;;
    --reuse-sac) REUSE_SAC=1 ;;
    --new-identities) NEW_IDS=1 ;;
    --fresh) FRESH=1 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "ERROR: unknown argument: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$NETWORK" != "testnet" ]; then
  echo "ERROR: refusing network '$NETWORK'. This script only runs on Stellar Testnet." >&2
  exit 1
fi

for n in "$ADMIN_KEY" "$ISSUER_KEY" "$BOT_KEY" "$ALICE_KEY" "$BOB_KEY"; do
  if [ -n "$n" ] && ! [[ "$n" =~ ^[A-Za-z0-9_-]{1,64}$ ]]; then
    echo "ERROR: identity names may only contain letters, digits, _ and -." >&2
    exit 1
  fi
done

STATE=".redeploy-testnet-state.json"
WASM="target/wasm32v1-none/release/mobsters_enterpise.wasm"
SUFFIX="$(date +%s)"

echo "=== mobsters-enterpise Testnet redeploy ($( [ $EXECUTE -eq 1 ] && echo EXECUTE || echo 'DRY RUN' )) ==="
echo "Network: Stellar Testnet"

if [ $EXECUTE -eq 0 ]; then
  echo "Plan (nothing will be changed):"
  echo "  1. Build the contract WASM (scripts/build.sh)"
  if [ $NEW_IDS -eq 1 ]; then echo "  2. Create and fund fresh Testnet identities"; else echo "  2. Use existing identities by name: admin=${ADMIN_KEY:-<required>} issuer=${ISSUER_KEY:-<required>} bot=${BOT_KEY:-<required>} alice=${ALICE_KEY:-<required>} bob=${BOB_KEY:-<required>}"; fi
  if [ $REUSE_SAC -eq 1 ]; then echo "  3. Reuse the Test USDC SAC from testnet-deployment.json"; else echo "  3. Deploy the Test USDC SAC for the issuer (reuses it if already deployed)"; fi
  echo "  4. Deploy the contract, initialize it (skipped if already initialized)"
  echo "  5. Fund the bounty pool with 50 Test USDC"
  echo "  6. Run the standard demo transactions"
  echo "  7. Check solvency"
  echo "  8. Write testnet-deployment.json and rewrite contract/SAC IDs in README and web config"
  echo "Re-run with --execute to perform these steps."
  exit 0
fi

command -v stellar >/dev/null || { echo "ERROR: stellar CLI not found" >&2; exit 1; }
command -v node >/dev/null || { echo "ERROR: node not found" >&2; exit 1; }

STATE_EXISTED=0
if [ -f "$STATE" ]; then STATE_EXISTED=1; fi
if [ $FRESH -eq 1 ]; then rm -f "$STATE"; fi
[ -f "$STATE" ] || echo '{}' > "$STATE"

state_get() { node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=s[process.argv[2]];process.stdout.write(v===undefined||v===null?"":String(v))' "$STATE" "$1"; }
state_set() { node -e 'const fs=require("fs");const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));s[process.argv[2]]=process.argv[3];fs.writeFileSync(process.argv[1],JSON.stringify(s,null,2)+"\n")' "$STATE" "$1" "$2"; }

echo "=== [1/8] Building contract ==="
./scripts/build.sh >/dev/null
[ -f "$WASM" ] || { echo "ERROR: WASM not built" >&2; exit 1; }

echo "=== [2/8] Identities ==="
if [ $NEW_IDS -eq 1 ]; then
  for role in admin issuer bot alice bob; do
    saved="$(state_get "key_$role")"
    if [ -z "$saved" ]; then
      saved="me-redeploy-$role-$SUFFIX"
      stellar keys generate "$saved" --network testnet --fund >/dev/null 2>&1
      state_set "key_$role" "$saved"
    fi
    case $role in admin) ADMIN_KEY="$saved";; issuer) ISSUER_KEY="$saved";; bot) BOT_KEY="$saved";; alice) ALICE_KEY="$saved";; bob) BOB_KEY="$saved";; esac
  done
fi
for pair in "admin:$ADMIN_KEY" "issuer:$ISSUER_KEY" "bot:$BOT_KEY" "alice:$ALICE_KEY" "bob:$BOB_KEY"; do
  [ -n "${pair#*:}" ] || { echo "ERROR: missing --${pair%%:*} identity name (or use --new-identities)" >&2; exit 1; }
done
ADMIN_ADDR="$(stellar keys address "$ADMIN_KEY")"
ISSUER_ADDR="$(stellar keys address "$ISSUER_KEY")"
BOT_ADDR="$(stellar keys address "$BOT_KEY")"
ALICE_ADDR="$(stellar keys address "$ALICE_KEY")"
BOB_ADDR="$(stellar keys address "$BOB_KEY")"
echo "Admin: $ADMIN_ADDR | Issuer: $ISSUER_ADDR | Bot: $BOT_ADDR | A: $ALICE_ADDR | B: $BOB_ADDR"

echo "=== [3/8] Test USDC SAC ==="
USDC_ASSET="USDC:$ISSUER_ADDR"
if [ $REUSE_SAC -eq 1 ]; then
    # Reuse the Test USDC SAC recorded in testnet-deployment.json. Refuse unless the --issuer
    # identity is that SAC's issuer and the SAC on-chain reports the same asset, so the
    # manifest can never be rewritten to a different issuer or token.
    REUSE_SAC_ID="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync("testnet-deployment.json","utf8")).contracts.usdcSac || "")')"
    MANIFEST_ASSET="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync("testnet-deployment.json","utf8")).contracts.usdcAsset || "")')"
    [[ "$REUSE_SAC_ID" =~ ^C[A-Z2-7]{55}$ ]] || { echo "ERROR: --reuse-sac: testnet-deployment.json has no valid usdcSac" >&2; exit 1; }
    if [ "$MANIFEST_ASSET" != "$USDC_ASSET" ]; then
      echo "ERROR: --reuse-sac: --issuer identity is not the issuer of the recorded Test USDC ($MANIFEST_ASSET). Nothing was deployed." >&2
      if [ "$STATE_EXISTED" = "0" ]; then rm -f "$STATE"; fi
      exit 1
    fi
    SAC_NAME="$(stellar contract invoke --id "$REUSE_SAC_ID" --source "$ADMIN_KEY" --network testnet --send=no -- name 2>/dev/null | tail -n 1 | tr -d '"[:space:]')"
    if [ "$SAC_NAME" != "$MANIFEST_ASSET" ]; then
      echo "ERROR: --reuse-sac: SAC $REUSE_SAC_ID does not report asset $MANIFEST_ASSET. Nothing was deployed." >&2
      if [ "$STATE_EXISTED" = "0" ]; then rm -f "$STATE"; fi
      exit 1
    fi
fi

SAC_ID="$(state_get sac)"
if [ -z "$SAC_ID" ]; then
  if [ $REUSE_SAC -eq 1 ]; then
    SAC_ID="$REUSE_SAC_ID"
  else
    SAC_ID="$(stellar contract id asset --asset "$USDC_ASSET" --network testnet 2>/dev/null | tail -n 1 | tr -d '[:space:]')"
    if ! stellar contract invoke --id "$SAC_ID" --source "$ADMIN_KEY" --network testnet --send=no -- decimals >/dev/null 2>&1; then
      stellar contract asset deploy --asset "$USDC_ASSET" --source "$ISSUER_KEY" --network testnet >/dev/null 2>&1
    fi
  fi
  [[ "$SAC_ID" =~ ^C[A-Z2-7]{55}$ ]] || { echo "ERROR: could not determine SAC id" >&2; exit 1; }
  state_set sac "$SAC_ID"
fi
echo "SAC: $SAC_ID"

if [ $REUSE_SAC -eq 0 ] || [ $NEW_IDS -eq 1 ]; then
  for k in "$ADMIN_KEY" "$ALICE_KEY" "$BOB_KEY"; do
    stellar tx new change-trust --source "$k" --network testnet --line "$USDC_ASSET" >/dev/null 2>&1 || true
  done
  for a in "$ADMIN_ADDR" "$ALICE_ADDR" "$BOB_ADDR"; do
    stellar tx new payment --source "$ISSUER_KEY" --network testnet --destination "$a" --asset "$USDC_ASSET" --amount 5000000000 >/dev/null 2>&1 || true
  done
fi

echo "=== [4/8] Deploy + initialize ==="
CONTRACT_ID="$(state_get contract)"
if [ -z "$CONTRACT_ID" ]; then
  CONTRACT_ID="$(stellar contract deploy --wasm "$WASM" --source "$ADMIN_KEY" --network testnet 2>/dev/null | grep -E '^C[A-Z2-7]{55}$' | tail -n 1)"
  [[ "$CONTRACT_ID" =~ ^C[A-Z2-7]{55}$ ]] || { echo "ERROR: deploy failed" >&2; exit 1; }
  state_set contract "$CONTRACT_ID"
fi
echo "Contract: $CONTRACT_ID"

extract_tx_hash() { echo "$1" | grep -Eo 'tx/[0-9a-f]{64}' | head -n 1 | sed 's|tx/||'; }

run_step() {
  local step="$1"; shift
  local done_hash
  done_hash="$(state_get "tx_$step")"
  if [ -n "$done_hash" ]; then echo "  = $step already done -> $done_hash" >&2; echo "$done_hash"; return 0; fi
  local attempt=1 out="" tx=""
  while [ $attempt -le 4 ]; do
    out="$(stellar contract invoke "$@" 2>&1 || true)"
    tx="$(extract_tx_hash "$out")"
    if [ -n "$tx" ]; then state_set "tx_$step" "$tx"; echo "  + $step -> $tx" >&2; echo "$tx"; return 0; fi
    if echo "$out" | grep -q 'AlreadyInitialized'; then state_set "tx_$step" "already-initialized"; echo "  = $step already initialized" >&2; echo "already-initialized"; return 0; fi
    sleep 3; attempt=$((attempt + 1))
  done
  echo "ERROR: $step failed" >&2
  echo "$out" | grep -v -E 'S[A-Z2-7]{55}' >&2 || true
  exit 1
}

TX_INIT="$(run_step initialize --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network testnet -- initialize --admin "$ADMIN_ADDR" --usdc_token "$SAC_ID" --bot_thief "$BOT_ADDR" --bot_thief_name "Velvet Syndicate")"

echo "=== [5/8] Fund bounty pool ==="
TX_FUND="$(run_step fund_bounty_pool --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network testnet -- fund_bounty_pool --funder "$ADMIN_ADDR" --amount 500000000)"

echo "=== [6/8] Demo transactions ==="
TX_CA="$(run_step create_enterprise_a --id "$CONTRACT_ID" --source "$ALICE_KEY" --network testnet -- create_enterprise --owner "$ALICE_ADDR" --name "Crimson Cartel" --initial_deposit 1000000000)"
TX_CB="$(run_step create_enterprise_b --id "$CONTRACT_ID" --source "$BOB_KEY" --network testnet -- create_enterprise --owner "$BOB_ADDR" --name "Harbor Syndicate" --initial_deposit 1000000000)"
TX_HA="$(run_step hire_units_a --id "$CONTRACT_ID" --source "$ALICE_KEY" --network testnet -- hire_units --owner "$ALICE_ADDR" --unit_type 0 --amount 5)"
TX_HB="$(run_step hire_units_b --id "$CONTRACT_ID" --source "$BOB_KEY" --network testnet -- hire_units --owner "$BOB_ADDR" --unit_type 2 --amount 6)"
TX_BT="$(run_step claim_bounty_turns --id "$CONTRACT_ID" --source "$ALICE_KEY" --network testnet -- claim_bounty --owner "$ALICE_ADDR" --reward 0)"
TX_BU="$(run_step claim_bounty_usdc --id "$CONTRACT_ID" --source "$BOB_KEY" --network testnet -- claim_bounty --owner "$BOB_ADDR" --reward 1)"
TX_SC="$(run_step scout_enterprise --id "$CONTRACT_ID" --source "$ALICE_KEY" --network testnet -- scout_enterprise --caller "$ALICE_ADDR" --target "$BOB_ADDR" --fee_usdc 20000000)"
TX_WD="$(run_step withdraw_cash --id "$CONTRACT_ID" --source "$ALICE_KEY" --network testnet -- withdraw_cash --owner "$ALICE_ADDR" --amount 100000000)"

echo "=== [7/8] Solvency ==="
SOLVENCY="$(stellar contract invoke --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network testnet --send=no -- get_solvency 2>/dev/null | tail -n 1)"
LIST="$(stellar contract invoke --id "$CONTRACT_ID" --source "$ADMIN_KEY" --network testnet --send=no -- list_enterprises 2>/dev/null | tail -n 1)"
echo "Solvency: $SOLVENCY"
echo "$SOLVENCY" | grep -q '"is_solvent":true' || { echo "ERROR: contract is not solvent; manifests not rewritten" >&2; exit 1; }

echo "=== [8/8] Manifests and config ==="
node scripts/rewrite-deployment-config.mjs --network testnet --contract "$CONTRACT_ID" --sac "$SAC_ID" --issuer "$ISSUER_ADDR"
TXJ() { if [[ "$1" =~ ^[0-9a-f]{64}$ ]]; then printf '"%s"' "$1"; else printf 'null'; fi; }
cat > testnet-deployment.json <<EOF
{
  "project": "mobsters-enterpise",
  "network": "Stellar Testnet",
  "rpcUrl": "https://soroban-testnet.stellar.org",
  "horizonUrl": "https://horizon-testnet.stellar.org",
  "deployedAtUtc": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "contracts": {
    "mobstersEnterpise": "$CONTRACT_ID",
    "usdcSac": "$SAC_ID",
    "usdcAsset": "$USDC_ASSET"
  },
  "accounts": {
    "admin": "$ADMIN_ADDR",
    "botThief": "$BOT_ADDR",
    "playerA": "$ALICE_ADDR",
    "playerB": "$BOB_ADDR"
  },
  "transactions": [
    { "step": "initialize", "description": "Initialize Round 1 + spawn Velvet Syndicate Bot Thief", "hash": $(TXJ "$TX_INIT") },
    { "step": "fund_bounty_pool", "description": "Fund segregated USDC bounty pool with 50 USDC", "hash": $(TXJ "$TX_FUND") },
    { "step": "create_enterprise_a", "description": "Player A creates Crimson Cartel with 100 USDC deposit", "hash": $(TXJ "$TX_CA") },
    { "step": "create_enterprise_b", "description": "Player B creates Harbor Syndicate with 100 USDC deposit", "hash": $(TXJ "$TX_CB") },
    { "step": "hire_units_a", "description": "Player A hires 5 Hitmen", "hash": $(TXJ "$TX_HA") },
    { "step": "hire_units_b", "description": "Player B hires 6 Bodyguards", "hash": $(TXJ "$TX_HB") },
    { "step": "claim_bounty_turns", "description": "Player A claims BonusTurns bounty", "hash": $(TXJ "$TX_BT") },
    { "step": "claim_bounty_usdc", "description": "Player B claims AttackBoost bounty", "hash": $(TXJ "$TX_BU") },
    { "step": "scout_enterprise", "description": "Player A scouts Player B for 2 USDC", "hash": $(TXJ "$TX_SC") },
    { "step": "withdraw_cash", "description": "Player A withdraws 10 USDC", "hash": $(TXJ "$TX_WD") }
  ],
  "liveSnapshot": {
    "solvency": ${SOLVENCY:-null},
    "enterprises": ${LIST:-null}
  }
}
EOF
node -e 'JSON.parse(require("fs").readFileSync("testnet-deployment.json","utf8"))' || { echo "ERROR: manifest is not valid JSON" >&2; exit 1; }
node scripts/rewrite-deployment-config.mjs --network testnet --contract "$CONTRACT_ID" --sac "$SAC_ID" >/dev/null

echo
echo "=== Summary ==="
echo "Contract ID: $CONTRACT_ID"
echo "USDC SAC:    $SAC_ID"
echo "USDC asset:  $USDC_ASSET"
for s in initialize fund_bounty_pool create_enterprise_a create_enterprise_b hire_units_a hire_units_b claim_bounty_turns claim_bounty_usdc scout_enterprise withdraw_cash; do
  echo "  $s: $(state_get "tx_$s")"
done
echo "Review the diff, run the web tests, then commit. Nothing was deployed to production."
