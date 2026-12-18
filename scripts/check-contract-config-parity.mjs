#!/usr/bin/env node
/**
 * check-contract-config-parity.mjs
 *
 * Deployment canary verifying configuration parity between the deployed
 * Soroban escrow contract manifest and the backend runtime configuration (#846).
 *
 * Checks:
 *   1. Stellar network parity (`STELLAR_NETWORK` matches contract `network`).
 *   2. Network passphrase parity (canonical testnet/mainnet passphrase check).
 *   3. RPC URL network consistency (prevents mainnet backend targeting testnet RPC or vice versa).
 *   4. Escrow contract ID format & exact parity (`AMANA_ESCROW_CONTRACT_ID`).
 *   5. Token contract ID format & exact parity (`USDC_CONTRACT_ID`).
 *   6. Token decimals parity (`TOKEN_DECIMALS`, default 7).
 *   7. Optional live backend readiness probe (`--health-url`) when verifying a live deploy.
 *
 * Privacy / Security:
 *   Never logs secrets, private keys, or participant wallet addresses.
 *
 * Usage:
 *   node scripts/check-contract-config-parity.mjs --manifest <contract-manifest.json> [--backend-config <backend.json>] [--json]
 *   node scripts/check-contract-config-parity.mjs --manifest <contract-manifest.json> --health-url https://staging.example.com/health/ready
 *
 * Exit codes:
 *   0 — 100% configuration parity verified
 *   1 — configuration drift or invalid contract/network setting detected
 *   2 — invalid arguments or unreachable input
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";

const CANONICAL_PASSPHRASES = {
  testnet: "Test SDF Network ; September 2015",
  mainnet: "Public Global Stellar Network ; September 2015",
};

const CONTRACT_ID_REGEX = /^C[A-Z2-7]{55}$/;
const SECRET_KEY_PATTERN = /SECRET|PRIVATE|TOKEN|PASSWORD|JWT|API_KEY/i;

export function maskIdentifier(value) {
  if (typeof value !== "string" || value.length < 10) return "<redacted>";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function sanitizeForOutput(obj) {
  const clean = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (SECRET_KEY_PATTERN.test(k)) {
      clean[k] = "***REDACTED***";
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export function validateParity({ contractConfig, backendConfig, allowMockIds = false }) {
  const checks = [];

  const addCheck = (name, passed, detail) => {
    checks.push({ name, passed, detail });
  };

  const expectedNetwork = String(contractConfig.network ?? "").trim().toLowerCase();
  const actualNetwork = String(backendConfig.STELLAR_NETWORK ?? "").trim().toLowerCase();

  addCheck(
    "network_parity",
    Boolean(expectedNetwork) && expectedNetwork === actualNetwork,
    expectedNetwork === actualNetwork
      ? `network=${actualNetwork}`
      : `drift: contract=${expectedNetwork || "<unset>"} vs backend=${actualNetwork || "<unset>"}`,
  );

  const expectedPassphrase =
    contractConfig.networkPassphrase || CANONICAL_PASSPHRASES[expectedNetwork] || "";
  const actualPassphrase =
    backendConfig.STELLAR_NETWORK_PASSPHRASE || CANONICAL_PASSPHRASES[actualNetwork] || "";

  addCheck(
    "network_passphrase_parity",
    Boolean(expectedPassphrase) && expectedPassphrase === actualPassphrase,
    expectedPassphrase === actualPassphrase
      ? "network passphrase matches target network"
      : "drift: backend STELLAR_NETWORK_PASSPHRASE does not match contract network passphrase",
  );

  const rpcUrl = String(backendConfig.STELLAR_RPC_URL || backendConfig.SOROBAN_RPC_URL || "").trim();
  if (rpcUrl) {
    const looksTestnet = /testnet/i.test(rpcUrl);
    const looksMainnet = /soroban-rpc\.stellar\.org|mainnet|pubnet/i.test(rpcUrl);
    const rpcMismatch =
      (expectedNetwork === "mainnet" && looksTestnet) ||
      (expectedNetwork === "testnet" && looksMainnet);
    addCheck(
      "rpc_network_consistency",
      !rpcMismatch,
      rpcMismatch
        ? `drift: RPC URL host conflicts with target network (${expectedNetwork})`
        : "RPC URL host is consistent with target network",
    );
  } else {
    addCheck("rpc_network_consistency", true, "using SDK default RPC for target network");
  }

  const expectedEscrowId = String(contractConfig.escrowContractId ?? "").trim();
  const actualEscrowId = String(
    backendConfig.AMANA_ESCROW_CONTRACT_ID || backendConfig.CONTRACT_ID || "",
  ).trim();
  const escrowFormatOk = allowMockIds
    ? actualEscrowId.length > 0
    : CONTRACT_ID_REGEX.test(actualEscrowId);

  addCheck(
    "escrow_contract_id_format",
    escrowFormatOk,
    escrowFormatOk
      ? `escrow contract ID valid (${maskIdentifier(actualEscrowId)})`
      : `invalid escrow contract ID format (${maskIdentifier(actualEscrowId)})`,
  );

  addCheck(
    "escrow_contract_id_parity",
    Boolean(expectedEscrowId) && expectedEscrowId === actualEscrowId,
    expectedEscrowId === actualEscrowId
      ? `escrow contract matches manifest (${maskIdentifier(actualEscrowId)})`
      : `drift: manifest=${maskIdentifier(expectedEscrowId)} vs backend=${maskIdentifier(actualEscrowId)}`,
  );

  const expectedTokenId = String(contractConfig.tokenContractId ?? "").trim();
  const actualTokenId = String(backendConfig.USDC_CONTRACT_ID ?? "").trim();
  const tokenFormatOk = allowMockIds
    ? actualTokenId.length > 0
    : CONTRACT_ID_REGEX.test(actualTokenId);

  addCheck(
    "token_contract_id_format",
    tokenFormatOk,
    tokenFormatOk
      ? `token contract ID valid (${maskIdentifier(actualTokenId)})`
      : `invalid token contract ID format (${maskIdentifier(actualTokenId)})`,
  );

  addCheck(
    "token_contract_id_parity",
    Boolean(expectedTokenId) && expectedTokenId === actualTokenId,
    expectedTokenId === actualTokenId
      ? `token contract matches manifest (${maskIdentifier(actualTokenId)})`
      : `drift: manifest=${maskIdentifier(expectedTokenId)} vs backend=${maskIdentifier(actualTokenId)}`,
  );

  const expectedDecimals = Number(contractConfig.tokenDecimals ?? 7);
  const actualDecimals = Number(backendConfig.TOKEN_DECIMALS ?? 7);
  addCheck(
    "token_decimals_parity",
    Number.isInteger(expectedDecimals) && expectedDecimals === actualDecimals,
    expectedDecimals === actualDecimals
      ? `tokenDecimals=${actualDecimals}`
      : `drift: contract=${expectedDecimals} vs backend=${actualDecimals}`,
  );

  const failedChecks = checks.filter((c) => !c.passed);

  return {
    ok: failedChecks.length === 0,
    owner: "platform-infra",
    runbook: "docs/runbooks/deployment.md#contract-and-backend-configuration-parity-canary",
    threshold: "0 configuration mismatches tolerated (100% parity required)",
    passedCount: checks.length - failedChecks.length,
    failedCount: failedChecks.length,
    checks,
  };
}

function parseArgs(argv) {
  const args = {
    manifestPath: process.env.PARITY_MANIFEST_PATH || "",
    backendConfigPath: "",
    healthUrl: "",
    allowMockIds: process.env.PARITY_ALLOW_MOCK_IDS === "true",
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--manifest" && argv[i + 1]) {
      args.manifestPath = argv[++i];
    } else if (arg === "--backend-config" && argv[i + 1]) {
      args.backendConfigPath = argv[++i];
    } else if (arg === "--health-url" && argv[i + 1]) {
      args.healthUrl = argv[++i];
    } else if (arg === "--allow-mock-ids") {
      args.allowMockIds = true;
    } else if (arg === "--json") {
      args.json = true;
    }
  }
  return args;
}

async function runCli() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.manifestPath) {
    console.error("Error: --manifest <path> (or PARITY_MANIFEST_PATH) is required.");
    process.exit(2);
  }

  let contractConfig;
  let backendConfig;
  try {
    contractConfig = JSON.parse(readFileSync(args.manifestPath, "utf8"));
  } catch (err) {
    console.error(`Error reading contract manifest: ${err.message}`);
    process.exit(2);
  }

  if (args.backendConfigPath) {
    try {
      backendConfig = JSON.parse(readFileSync(args.backendConfigPath, "utf8"));
    } catch (err) {
      console.error(`Error reading backend config JSON: ${err.message}`);
      process.exit(2);
    }
  } else {
    backendConfig = {
      STELLAR_NETWORK: process.env.STELLAR_NETWORK,
      STELLAR_NETWORK_PASSPHRASE: process.env.STELLAR_NETWORK_PASSPHRASE,
      STELLAR_RPC_URL: process.env.STELLAR_RPC_URL,
      SOROBAN_RPC_URL: process.env.SOROBAN_RPC_URL,
      AMANA_ESCROW_CONTRACT_ID: process.env.AMANA_ESCROW_CONTRACT_ID,
      CONTRACT_ID: process.env.CONTRACT_ID,
      USDC_CONTRACT_ID: process.env.USDC_CONTRACT_ID,
      TOKEN_DECIMALS: process.env.TOKEN_DECIMALS ?? "7",
    };
  }

  const report = validateParity({
    contractConfig,
    backendConfig: sanitizeForOutput(backendConfig),
    allowMockIds: args.allowMockIds,
  });

  if (args.healthUrl) {
    try {
      const res = await fetch(args.healthUrl, { method: "GET" });
      const ok = res.ok;
      report.checks.push({
        name: "live_health_probe",
        passed: ok,
        detail: ok ? `HTTP ${res.status}` : `HTTP ${res.status} from health probe`,
      });
      if (!ok) {
        report.ok = false;
        report.failedCount += 1;
      } else {
        report.passedCount += 1;
      }
    } catch (err) {
      report.checks.push({
        name: "live_health_probe",
        passed: false,
        detail: `probe unreachable: ${err.message}`,
      });
      report.ok = false;
      report.failedCount += 1;
    }
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("Contract <-> Backend Configuration Parity Canary");
    console.log(`Owner: ${report.owner} | Runbook: ${report.runbook}`);
    for (const check of report.checks) {
      console.log(`  ${check.passed ? "✓" : "✗"} ${check.name}: ${check.detail}`);
    }
    console.log(`Summary: ${report.passedCount} passed, ${report.failedCount} failed`);
  }

  process.exit(report.ok ? 0 : 1);
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  runCli();
}
