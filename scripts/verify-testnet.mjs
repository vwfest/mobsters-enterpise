#!/usr/bin/env node
/**
 * Independent Stellar Testnet Verification Script for mobsters-enterpise.
 *
 * Reads testnet-deployment.json and queries the public Stellar Testnet Horizon API
 * to cryptographically verify every recorded transaction hash succeeded on-chain.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(__dirname, "..", "testnet-deployment.json");

if (!fs.existsSync(manifestPath)) {
  console.error("ERROR: testnet-deployment.json not found. Run ./scripts/deploy-testnet.sh first.");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const horizon = manifest.horizonUrl || "https://horizon-testnet.stellar.org";

console.log(`Verifying ${manifest.project} on ${manifest.network}`);
console.log(`Contract ID: ${manifest.contracts.mobstersEnterpise}`);
console.log(`USDC SAC ID: ${manifest.contracts.usdcSac}`);
console.log(`Checking ${manifest.transactions.length} recorded transactions against ${horizon}...\n`);

let passed = 0;
let failed = 0;

for (const tx of manifest.transactions) {
  const url = `${horizon}/transactions/${tx.hash}`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.error(`  ✗ [${tx.step}] HTTP ${res.status} for ${tx.hash}`);
      failed++;
      continue;
    }
    const data = await res.json();
    if (data.successful === true) {
      console.log(
        `  ✓ [${tx.step}] ledger ${data.ledger} | ${tx.hash} | https://stellar.expert/explorer/testnet/tx/${tx.hash}`
      );
      passed++;
    } else {
      console.error(`  ✗ [${tx.step}] transaction failed on-chain: ${tx.hash}`);
      failed++;
    }
  } catch (err) {
    console.error(`  ✗ [${tx.step}] network error: ${err.message}`);
    failed++;
  }
}

console.log(`\nVerification Summary: ${passed}/${manifest.transactions.length} Testnet transactions verified live.`);
if (manifest.liveSnapshot?.solvency) {
  const s = manifest.liveSnapshot.solvency;
  console.log(
    `Recorded On-Chain Solvency: is_solvent=${s.is_solvent} | contract_usdc_balance=${s.contract_usdc_balance} | required_balance=${s.required_balance}`
  );
}

if (failed > 0) {
  process.exit(1);
}
