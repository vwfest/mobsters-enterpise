// Tests for scripts/rewrite-deployment-config.mjs and the redeploy script's safety guards.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
const expect = (a: any) => ({
  toBe: (b: any) => assert.strictEqual(a, b),
  toEqual: (b: any) => assert.deepStrictEqual(a, b),
  toContain: (b: any) => assert.ok(typeof a === "string" ? a.includes(b) : a.includes(b), "missing " + b),
  toThrow: (re?: RegExp) => { assert.throws(a, re); },
  toBeGreaterThan: (b: number) => assert.ok(a > b),
  not: { toMatch: (re: RegExp) => assert.ok(!re.test(a), "unexpected match " + re) },
});
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { REFERENCE_FILES, rewrite, validate } from "../rewrite-deployment-config.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OLD_C = "CBS3KK64NE4Y5UADB4JKBI3WQ3DJID3HZGQ5SSF432VKWNFEYWXYPJNA";
const OLD_S = "CB6GISCS7HJ373CWHRB2O44OEN6QPFP435JXA6KCFGNDH5WAX7PSJTHE";
const NEW_C = "C" + "D".repeat(55);
const NEW_S = "C" + "A".repeat(55);

function fixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "me-rewrite-"));
  for (const rel of REFERENCE_FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
  }
  return dir;
}
const read = (d: string, f: string) => fs.readFileSync(path.join(d, f), "utf8");
const count = (s: string, id: string) => s.split(id).length - 1;

describe("rewrite-deployment-config", () => {
  it("replaces old contract and SAC IDs in every reference file with no strays", () => {
    const d = fixture();
    const before = Object.fromEntries(REFERENCE_FILES.map((f) => [f, count(read(d, f), OLD_C) + count(read(d, f), OLD_S)]));
    const r = rewrite(d, { network: "testnet", contract: NEW_C, sac: NEW_S });
    expect(r.leftovers).toEqual([]);
    for (const f of REFERENCE_FILES) {
      expect(count(read(d, f), OLD_C) + count(read(d, f), OLD_S), f).toBe(0);
      expect(count(read(d, f), NEW_C) + count(read(d, f), NEW_S), f).toBe(before[f]);
    }
    expect(JSON.parse(read(d, "testnet-deployment.json")).contracts.mobstersEnterpise).toBe(NEW_C);
  });
  it("is idempotent: a second run changes nothing", () => {
    const d = fixture();
    rewrite(d, { network: "testnet", contract: NEW_C, sac: NEW_S });
    const snap = REFERENCE_FILES.map((f) => read(d, f));
    const r2 = rewrite(d, { network: "testnet", contract: NEW_C, sac: NEW_S });
    expect(r2.changes).toEqual([]);
    expect(REFERENCE_FILES.map((f) => read(d, f))).toEqual(snap);
  });
  it("--check reports without writing", () => {
    const d = fixture();
    const snap = REFERENCE_FILES.map((f) => read(d, f));
    const r = rewrite(d, { network: "testnet", contract: NEW_C, sac: NEW_S, check: true });
    expect(r.changes.length).toBeGreaterThan(0);
    expect(REFERENCE_FILES.map((f) => read(d, f))).toEqual(snap);
  });
  it("updates the issuer in the manifest asset string when given", () => {
    const d = fixture();
    const issuer = "G" + "B".repeat(55);
    rewrite(d, { network: "testnet", contract: NEW_C, sac: NEW_S, issuer });
    expect(JSON.parse(read(d, "testnet-deployment.json")).contracts.usdcAsset).toBe("USDC:" + issuer);
  });
  it("refuses non-Testnet networks and invalid or identical IDs", () => {
    for (const network of ["mainnet", "public", "futurenet", "TESTNET", ""]) {
      expect(() => validate({ network, contract: NEW_C, sac: NEW_S })).toThrow(/Testnet/);
    }
    expect(() => validate({ network: "testnet", contract: "C123", sac: NEW_S })).toThrow();
    expect(() => validate({ network: "testnet", contract: NEW_C, sac: NEW_C })).toThrow();
    expect(() => validate({ network: "testnet", contract: NEW_C, sac: NEW_S, issuer: "nope" })).toThrow();
    const d = fixture();
    const snap = read(d, "README.md");
    expect(() => rewrite(d, { network: "mainnet", contract: NEW_C, sac: NEW_S })).toThrow();
    expect(read(d, "README.md")).toBe(snap);
  });
  it("CLI refuses non-Testnet and unknown args", () => {
    const script = path.join(ROOT, "scripts/rewrite-deployment-config.mjs");
    const a = spawnSync("node", [script, "--network", "mainnet", "--contract", NEW_C, "--sac", NEW_S], { encoding: "utf8" });
    expect(a.status).toBe(1);
    const b = spawnSync("node", [script, "--wat"], { encoding: "utf8" });
    expect(b.status).toBe(1);
  });
  it("FUZZ: random new IDs rewrite exactly, and malformed IDs are rejected", () => {
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const rnd = () => "C" + Array.from({ length: 55 }, () => A[Math.floor(Math.random() * A.length)]).join("");
    for (let i = 0; i < 25; i++) {
      const d = fixture();
      let c = rnd(), s = rnd();
      while (s === c) s = rnd();
      rewrite(d, { network: "testnet", contract: c, sac: s });
      for (const f of REFERENCE_FILES) expect(read(d, f).includes(OLD_C) || read(d, f).includes(OLD_S)).toBe(false);
      fs.rmSync(d, { recursive: true, force: true });
    }
    for (let i = 0; i < 200; i++) {
      const bad = rnd().slice(0, 10 + Math.floor(Math.random() * 40)) + (Math.random() < 0.5 ? "1" : "");
      if (!/^C[A-Z2-7]{55}$/.test(bad)) expect(() => validate({ network: "testnet", contract: bad, sac: NEW_S })).toThrow();
    }
  });
});

describe("redeploy-testnet.sh guards", () => {
  const script = path.join(ROOT, "scripts/redeploy-testnet.sh");
  it("is dry-run by default and changes nothing", () => {
    const before = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
    const r = spawnSync("bash", [script], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("DRY RUN");
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" })).toBe(before);
  });
  it("refuses any network other than testnet, even with --execute", () => {
    for (const n of ["mainnet", "public", "futurenet", ""]) {
      const r = spawnSync("bash", [script, "--network", n, "--execute"], { encoding: "utf8" });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("only runs on Stellar Testnet");
    }
  });
  it("rejects unsafe identity names and unknown flags", () => {
    expect(spawnSync("bash", [script, "--admin", "a;rm -rf /"], { encoding: "utf8" }).status).toBe(1);
    expect(spawnSync("bash", [script, "--nope"], { encoding: "utf8" }).status).toBe(1);
  });
  it("never prints secret keys and never echoes commands", () => {
    const src = fs.readFileSync(script, "utf8");
    const code = src.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(code).not.toMatch(/set -x|keys show|keys secret|--secret/i);
  });
});

describe("redeploy-testnet.sh --reuse-sac issuer guard", () => {
  const script = path.join(ROOT, "scripts/redeploy-testnet.sh");
  const ids = ["--admin", "me-admin-1798619469", "--bot", "me-bot-1798619469", "--alice", "me-alice-1798619469", "--bob", "me-bob-1798619469"];
  it("dry run advertises SAC reuse and changes nothing", () => {
    const before = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
    const r = spawnSync("bash", [script, "--reuse-sac"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Reuse the Test USDC SAC");
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" })).toBe(before);
  });
  it("refuses --reuse-sac when the issuer identity is not the recorded Test USDC issuer", () => {
    const stateExistedBefore = fs.existsSync(path.join(ROOT, ".redeploy-testnet-state.json"));
    const stateBefore = stateExistedBefore ? fs.readFileSync(path.join(ROOT, ".redeploy-testnet-state.json"), "utf8") : null;
    const before = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
    const manifestBefore = fs.readFileSync(path.join(ROOT, "testnet-deployment.json"), "utf8");
    const r = spawnSync("bash", [script, "--execute", "--reuse-sac", "--issuer", "me-issuer-1798574889", ...ids], { encoding: "utf8", timeout: 240000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("is not the issuer of the recorded Test USDC");
    expect(fs.existsSync(path.join(ROOT, ".redeploy-testnet-state.json"))).toBe(stateExistedBefore);
    if (stateExistedBefore) expect(fs.readFileSync(path.join(ROOT, ".redeploy-testnet-state.json"), "utf8")).toBe(stateBefore);
    expect(fs.readFileSync(path.join(ROOT, "testnet-deployment.json"), "utf8")).toBe(manifestBefore);
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" })).toBe(before);
  });
  it("checks the reused SAC reports the recorded asset before deploying", () => {
    const src = fs.readFileSync(script, "utf8");
    const guard = src.indexOf("does not report asset");
    const deploy = src.indexOf("stellar contract deploy");
    expect(guard).toBeGreaterThan(0);
    expect(deploy).toBeGreaterThan(guard);
  });
});
