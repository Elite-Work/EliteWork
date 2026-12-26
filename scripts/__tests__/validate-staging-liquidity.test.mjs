/**
 * Deterministic tests for scripts/validate-staging-liquidity.mjs (#847).
 *
 * Run: pnpm test:scripts
 */

import { writeFileSync, rmSync, existsSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { evaluatePoolLiquidity } from "../validate-staging-liquidity.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(__dirname, "..", "validate-staging-liquidity.mjs");
const TEMP_DIRS = [];

const POOL_ACCOUNT_A = "G" + "A".repeat(55);
const POOL_ACCOUNT_B = "G" + "B".repeat(55);

function runCli(snapshot, extraFlags = "") {
  const dir = join(tmpdir(), `liquidity-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  TEMP_DIRS.push(dir);

  const snapshotPath = join(dir, "snapshot.json");
  writeFileSync(snapshotPath, JSON.stringify(snapshot), "utf8");

  try {
    const stdout = execSync(
      `node "${SCRIPT}" --snapshot "${snapshotPath}" --json ${extraFlags}`,
      { stdio: "pipe", encoding: "utf8" },
    );
    return { code: 0, stdout };
  } catch (err) {
    return { code: err.status ?? -1, stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? "") };
  }
}

afterAll(() => {
  for (const dir of TEMP_DIRS) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("scripts/validate-staging-liquidity.mjs (#847)", () => {
  it("passes with exit 0 when all pools exceed warn token and XLM reserve thresholds", () => {
    const res = runCli({
      pools: [
        { label: "escrow-pool-1", accountId: POOL_ACCOUNT_A, hasTrustline: true, tokenBalance: 40000, xlmBalance: 120 },
        { label: "treasury-pool-1", accountId: POOL_ACCOUNT_B, hasTrustline: true, tokenBalance: 30000, xlmBalance: 80 },
      ],
    });
    expect(res.code).toBe(0);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(true);
    expect(report.status).toBe("PASS");
    expect(report.totalTokenLiquidity).toBe(70000);
    expect(report.owner).toBe("treasury-ops");
  });

  it("warns when token balance is between min and warn thresholds (and fails under --strict)", () => {
    const snapshot = {
      pools: [
        { label: "escrow-pool-1", accountId: POOL_ACCOUNT_A, hasTrustline: true, tokenBalance: 15000, xlmBalance: 100 },
      ],
    };
    const nonStrict = runCli(snapshot);
    expect(nonStrict.code).toBe(0);
    expect(JSON.parse(nonStrict.stdout).status).toBe("WARN");

    const strict = runCli(snapshot, "--strict");
    expect(strict.code).toBe(1);
    expect(JSON.parse(strict.stdout).ok).toBe(false);
  });

  it("fails with exit 1 when token liquidity, trustline, or XLM reserve is below minimum", () => {
    const report = evaluatePoolLiquidity([
      { label: "underfunded-token", accountId: POOL_ACCOUNT_A, hasTrustline: true, tokenBalance: 5000, xlmBalance: 100 },
      { label: "missing-trustline", accountId: POOL_ACCOUNT_B, hasTrustline: false, tokenBalance: 0, xlmBalance: 10 },
    ]);
    expect(report.ok).toBe(false);
    expect(report.status).toBe("FAIL");
    expect(report.results[0].status).toBe("FAIL");
    expect(report.results[1].issues).toEqual(
      expect.arrayContaining([
        expect.stringContaining("missing USDC trustline"),
        expect.stringContaining("XLM reserve"),
      ]),
    );
  });

  it("masks full Stellar account addresses in output to prevent leaking account identifiers", () => {
    const res = runCli({
      pools: [
        { label: "escrow-pool-1", accountId: POOL_ACCOUNT_A, hasTrustline: true, tokenBalance: 30000, xlmBalance: 100 },
      ],
    });
    expect(res.code).toBe(0);
    expect(res.stdout).not.toContain(POOL_ACCOUNT_A);
    expect(res.stdout).toContain("GAAA...AAAA");
  });
});
