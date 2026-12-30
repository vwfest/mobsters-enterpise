#!/usr/bin/env node
/**
 * Rewrites deployment references (contract ID, Test USDC SAC, issuer) after a Testnet redeploy.
 *
 *   node scripts/rewrite-deployment-config.mjs --contract C... --sac C... [--issuer G...] [--network testnet] [--root DIR] [--check]
 *
 * - Testnet only: refuses any --network other than "testnet".
 * - Replaces the IDs currently recorded in testnet-deployment.json everywhere in the known
 *   reference files, then verifies no old ID remains in those files.
 * - --check reports what would change without writing.
 * - Never reads or prints secrets.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REFERENCE_FILES = [
  "testnet-deployment.json",
  "README.md",
  "apps/web/src/engine/testnet.ts",
  "apps/web/api/deposit-cap.ts",
  "apps/web/api/_lib/txGuard.ts",
];

const CONTRACT_RE = /^C[A-Z2-7]{55}$/;
const ACCOUNT_RE = /^G[A-Z2-7]{55}$/;

export function parseArgs(argv) {
  const out = { network: "testnet", check: false, root: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") out.check = true;
    else if (a === "--contract") out.contract = argv[++i];
    else if (a === "--sac") out.sac = argv[++i];
    else if (a === "--issuer") out.issuer = argv[++i];
    else if (a === "--network") out.network = argv[++i];
    else if (a === "--root") out.root = argv[++i];
    else throw new Error("Unknown argument: " + a);
  }
  return out;
}

export function validate(opts) {
  if (opts.network !== "testnet") throw new Error("Refusing: only the Stellar Testnet is supported (got " + JSON.stringify(opts.network) + ").");
  if (!CONTRACT_RE.test(opts.contract ?? "")) throw new Error("Invalid --contract id.");
  if (!CONTRACT_RE.test(opts.sac ?? "")) throw new Error("Invalid --sac id.");
  if (opts.contract === opts.sac) throw new Error("--contract and --sac must differ.");
  if (opts.issuer !== undefined && !ACCOUNT_RE.test(opts.issuer)) throw new Error("Invalid --issuer address.");
}

function replaceAll(text, from, to) {
  if (!from || from === to) return { text, count: 0 };
  const parts = text.split(from);
  return { text: parts.join(to), count: parts.length - 1 };
}

export function rewrite(root, opts) {
  validate(opts);
  const manifestPath = path.join(root, "testnet-deployment.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const oldContract = manifest?.contracts?.mobstersEnterpise;
  const oldSac = manifest?.contracts?.usdcSac;
  const oldAsset = manifest?.contracts?.usdcAsset;
  if (!CONTRACT_RE.test(oldContract ?? "") || !CONTRACT_RE.test(oldSac ?? "")) throw new Error("Manifest does not contain valid current IDs.");
  const oldIssuer = typeof oldAsset === "string" && oldAsset.startsWith("USDC:") ? oldAsset.slice(5) : null;

  const changes = [];
  for (const rel of REFERENCE_FILES) {
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) continue;
    const before = fs.readFileSync(p, "utf8");
    let text = before;
    let count = 0;
    for (const [from, to] of [[oldContract, opts.contract], [oldSac, opts.sac], [oldIssuer, opts.issuer]]) {
      if (!to) continue;
      const r = replaceAll(text, from, to);
      text = r.text;
      count += r.count;
    }
    if (text !== before) changes.push({ file: rel, count, text });
  }

  if (!opts.check) {
    for (const c of changes) fs.writeFileSync(path.join(root, c.file), c.text);
  }

  // Verify: no stray old IDs remain in reference files (after writing, or simulated for --check).
  const leftovers = [];
  for (const rel of REFERENCE_FILES) {
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) continue;
    const changed = changes.find((c) => c.file === rel);
    const text = opts.check ? (changed ? changed.text : fs.readFileSync(p, "utf8")) : fs.readFileSync(p, "utf8");
    for (const [old, neu] of [[oldContract, opts.contract], [oldSac, opts.sac], [oldIssuer, opts.issuer]]) {
      if (old && neu && old !== neu && text.includes(old)) leftovers.push({ file: rel, id: old });
    }
  }
  return { oldContract, oldSac, oldIssuer, changes: changes.map(({ file, count }) => ({ file, count })), leftovers };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const root = opts.root ? path.resolve(opts.root) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const r = rewrite(root, opts);
    console.log((opts.check ? "[check] " : "") + "Previous contract: " + r.oldContract + " -> " + opts.contract);
    console.log((opts.check ? "[check] " : "") + "Previous SAC:      " + r.oldSac + " -> " + opts.sac);
    for (const c of r.changes) console.log("  " + (opts.check ? "would update " : "updated ") + c.file + " (" + c.count + " replacements)");
    if (r.leftovers.length) {
      console.error("ERROR: old IDs remain: " + JSON.stringify(r.leftovers));
      process.exit(2);
    }
    console.log("No stray old IDs remain in reference files.");
  } catch (e) {
    console.error("ERROR: " + (e instanceof Error ? e.message : String(e)));
    process.exit(1);
  }
}
