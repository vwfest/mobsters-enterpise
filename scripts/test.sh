#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.cargo/bin:$PATH"
cd "$(dirname "$0")/.."

echo "=== [1/3] Checking Rust formatting ==="
if cargo fmt --version >/dev/null 2>&1; then
  cargo fmt --all -- --check || echo "Warning: rustfmt reported formatting differences; continuing to tests..."
else
  echo "rustfmt not installed; skipping format check"
fi

echo "=== [2/3] Running unit, security/edge-case, stress, and 250-scenario fuzz/invariant tests ==="
cargo test -- --nocapture

echo "=== [3/3] All mobsters-enterpise tests passed ==="
