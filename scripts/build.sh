#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")/.."

echo "=== Building optimized Soroban WASM for mobsters-enterpise ==="
stellar contract build

WASM="target/wasm32v1-none/release/mobsters_enterpise.wasm"
ls -lh "$WASM"
echo "=== Build complete: $WASM ==="
