/**
 * Deterministic tests for scripts/check-contract-config-parity.mjs (#846).
 *
 * Run: pnpm test:scripts
 */

import { writeFileSync, rmSync, existsSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { validateParity } from "../check-contract-config-parity.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(__dirname, "..", "check-contract-config-parity.mjs");
const TEMP_DIRS = [];

const VALID_ESCROW_ID = "C" + "A".repeat(55);
const VALID_TOKEN_ID = "C" + "B".repeat(55);
const OTHER_CONTRACT_ID = "C" + "Z".repeat(55);

const BASE_MANIFEST = {
  network: "testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  escrowContractId: VALID_ESCROW_ID,
  tokenContractId: VALID_TOKEN_ID,
  tokenDecimals: 7,
};

const BASE_BACKEND = {
  STELLAR_NETWORK: "testnet",
  STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  STELLAR_RPC_URL: "https://soroban-testnet.stellar.org",
  AMANA_ESCROW_CONTRACT_ID: VALID_ESCROW_ID,
  USDC_CONTRACT_ID: VALID_TOKEN_ID,
  TOKEN_DECIMALS: 7,
};

function runCliWithJson(manifest, backend) {
  const dir = join(tmpdir(), `parity-canary-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  TEMP_DIRS.push(dir);

  const manifestPath = join(dir, "manifest.json");
  const backendPath = join(dir, "backend.json");
  writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");
  writeFileSync(backendPath, JSON.stringify(backend), "utf8");

  try {
    const stdout = execSync(
      `node "${SCRIPT}" --manifest "${manifestPath}" --backend-config "${backendPath}" --json`,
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

describe("scripts/check-contract-config-parity.mjs (#846)", () => {
  it("passes with exit 0 when contract manifest and backend config are in 100% parity", () => {
    const res = runCliWithJson(BASE_MANIFEST, BASE_BACKEND);
    expect(res.code).toBe(0);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.failedCount).toBe(0);
    expect(parsed.owner).toBe("platform-infra");
    expect(parsed.runbook).toContain("docs/runbooks/deployment.md");
  });

  it("fails when STELLAR_NETWORK drifts from contract manifest", () => {
    const report = validateParity({
      contractConfig: { ...BASE_MANIFEST, network: "mainnet", networkPassphrase: "Public Global Stellar Network ; September 2015" },
      backendConfig: BASE_BACKEND,
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === "network_parity")?.passed).toBe(false);
    expect(report.checks.find((c) => c.name === "rpc_network_consistency")?.passed).toBe(false);
  });

  it("fails when AMANA_ESCROW_CONTRACT_ID or USDC_CONTRACT_ID drifts", () => {
    const res = runCliWithJson(BASE_MANIFEST, {
      ...BASE_BACKEND,
      AMANA_ESCROW_CONTRACT_ID: OTHER_CONTRACT_ID,
    });
    expect(res.code).toBe(1);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.ok).toBe(false);
    expect(parsed.checks.find((c) => c.name === "escrow_contract_id_parity")?.passed).toBe(false);
  });

  it("fails when contract ID format is invalid unless --allow-mock-ids is enabled", () => {
    const report = validateParity({
      contractConfig: { ...BASE_MANIFEST, tokenContractId: "test-usdc-contract" },
      backendConfig: { ...BASE_BACKEND, USDC_CONTRACT_ID: "test-usdc-contract" },
      allowMockIds: false,
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.name === "token_contract_id_format")?.passed).toBe(false);
  });

  it("never exposes secret values or full contract identifiers in output", () => {
    const res = runCliWithJson(BASE_MANIFEST, {
      ...BASE_BACKEND,
      ADMIN_SECRET_KEY: "SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(res.code).toBe(0);
    expect(res.stdout).not.toContain("SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    expect(res.stdout).not.toContain(VALID_ESCROW_ID);
  });
});
