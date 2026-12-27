#!/usr/bin/env node
/**
 * validate-staging-liquidity.mjs
 *
 * Pre-flight check validating staging token liquidity (USDC / cNGN) and native
 * XLM gas reserves across staging liquidity pool accounts before enabling
 * `pilot_program` deposits (#847).
 *
 * Thresholds (configurable via env or CLI flags):
 *   - Min token balance per pool:   10,000 units (FAIL / exit 1 if below)
 *   - Warn token balance per pool:  25,000 units (WARN / exit 0, or exit 1 with --strict)
 *   - Min native XLM reserve:       50 XLM      (FAIL / exit 1 if below)
 *
 * Privacy / Security:
 *   Never prints full participant or pool Stellar public keys or secrets.
 *   Accounts are referenced by opaque pool labels and masked fingerprints (G...XXXX).
 *
 * Usage:
 *   node scripts/validate-staging-liquidity.mjs --snapshot <pool-snapshot.json> [--strict] [--json]
 *   STAGING_LIQUIDITY_POOL_ACCOUNTS="escrow-pool-1:G...,treasury-pool-1:G..." \
 *     node scripts/validate-staging-liquidity.mjs
 *
 * Exit codes:
 *   0 — all pools meet minimum liquidity & XLM reserve thresholds
 *   1 — one or more pools failed minimum liquidity, trustline, or reserve checks
 *   2 — invalid arguments or unreachable Horizon endpoint
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";

export const DEFAULT_THRESHOLDS = {
  minTokenBalance: Number(process.env.STAGING_LIQUIDITY_MIN_TOKEN_BALANCE ?? 10000),
  warnTokenBalance: Number(process.env.STAGING_LIQUIDITY_WARN_TOKEN_BALANCE ?? 25000),
  minXlmReserve: Number(process.env.STAGING_LIQUIDITY_MIN_XLM_RESERVE ?? 50),
  assetCode: process.env.STAGING_LIQUIDITY_ASSET_CODE ?? "USDC",
};

export function maskAccount(accountId) {
  if (typeof accountId !== "string" || accountId.length < 10) return "<masked>";
  return `${accountId.slice(0, 4)}...${accountId.slice(-4)}`;
}

export function evaluatePoolLiquidity(pools, options = {}) {
  const minTokenBalance = Number(options.minTokenBalance ?? DEFAULT_THRESHOLDS.minTokenBalance);
  const warnTokenBalance = Number(options.warnTokenBalance ?? DEFAULT_THRESHOLDS.warnTokenBalance);
  const minXlmReserve = Number(options.minXlmReserve ?? DEFAULT_THRESHOLDS.minXlmReserve);
  const assetCode = String(options.assetCode ?? DEFAULT_THRESHOLDS.assetCode);
  const strict = Boolean(options.strict);

  if (!Array.isArray(pools) || pools.length === 0) {
    return {
      ok: false,
      status: "FAIL",
      owner: "treasury-ops",
      runbook: "docs/runbooks/pilot-launch.md#staging-token-liquidity-validation",
      assetCode,
      thresholds: { minTokenBalance, warnTokenBalance, minXlmReserve },
      totalTokenLiquidity: 0,
      results: [],
      error: "No staging liquidity pools configured for validation.",
    };
  }

  let totalTokenLiquidity = 0;
  let hasFail = false;
  let hasWarn = false;

  const results = pools.map((pool, index) => {
    const label = pool.label || `staging-pool-${index + 1}`;
    const maskedAccount = maskAccount(pool.accountId);
    const hasTrustline = Boolean(pool.hasTrustline);
    const tokenBalance = Number(pool.tokenBalance ?? 0);
    const xlmBalance = Number(pool.xlmBalance ?? 0);
    const issues = [];
    let status = "PASS";

    if (!hasTrustline) {
      issues.push(`missing ${assetCode} trustline`);
      status = "FAIL";
    }
    if (!Number.isFinite(tokenBalance) || tokenBalance < minTokenBalance) {
      issues.push(
        `${assetCode} balance ${Number.isFinite(tokenBalance) ? tokenBalance : 0} < min ${minTokenBalance}`,
      );
      status = "FAIL";
    } else if (tokenBalance < warnTokenBalance) {
      issues.push(`${assetCode} balance ${tokenBalance} < warn ${warnTokenBalance}`);
      if (status !== "FAIL") status = "WARN";
    }

    if (!Number.isFinite(xlmBalance) || xlmBalance < minXlmReserve) {
      issues.push(
        `XLM reserve ${Number.isFinite(xlmBalance) ? xlmBalance : 0} < min ${minXlmReserve}`,
      );
      status = "FAIL";
    }

    if (Number.isFinite(tokenBalance) && hasTrustline) {
      totalTokenLiquidity += tokenBalance;
    }

    if (status === "FAIL") hasFail = true;
    if (status === "WARN") hasWarn = true;

    return {
      label,
      account: maskedAccount,
      status,
      hasTrustline,
      tokenBalance: Number.isFinite(tokenBalance) ? tokenBalance : 0,
      xlmBalance: Number.isFinite(xlmBalance) ? xlmBalance : 0,
      issues,
    };
  });

  const ok = !hasFail && (!strict || !hasWarn);
  const overallStatus = hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS";

  return {
    ok,
    status: overallStatus,
    owner: "treasury-ops",
    runbook: "docs/runbooks/pilot-launch.md#staging-token-liquidity-validation",
    assetCode,
    thresholds: { minTokenBalance, warnTokenBalance, minXlmReserve },
    totalTokenLiquidity,
    results,
  };
}

async function fetchPoolFromHorizon(horizonUrl, label, accountId, assetCode, assetIssuer) {
  const res = await fetch(`${horizonUrl.replace(/\/+$/, "")}/accounts/${accountId}`);
  if (!res.ok) {
    throw new Error(`Horizon returned HTTP ${res.status} for pool ${label}`);
  }
  const data = await res.json();
  const balances = Array.isArray(data.balances) ? data.balances : [];
  const nativeEntry = balances.find((b) => b.asset_type === "native");
  const tokenEntry = balances.find(
    (b) =>
      b.asset_code === assetCode &&
      (!assetIssuer || b.asset_issuer === assetIssuer),
  );

  return {
    label,
    accountId,
    hasTrustline: Boolean(tokenEntry),
    tokenBalance: tokenEntry ? Number(tokenEntry.balance) : 0,
    xlmBalance: nativeEntry ? Number(nativeEntry.balance) : 0,
  };
}

function parsePoolAccountSpecs(raw) {
  return String(raw || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry, idx) => {
      const [maybeLabel, maybeAccount] = entry.includes(":")
        ? entry.split(":", 2)
        : [`staging-pool-${idx + 1}`, entry];
      return { label: maybeLabel.trim(), accountId: maybeAccount.trim() };
    });
}

function parseArgs(argv) {
  const args = {
    snapshotPath: process.env.STAGING_LIQUIDITY_SNAPSHOT || "",
    horizonUrl: process.env.STAGING_HORIZON_URL || "https://horizon-testnet.stellar.org",
    assetCode: DEFAULT_THRESHOLDS.assetCode,
    assetIssuer: process.env.STAGING_LIQUIDITY_ASSET_ISSUER || "",
    minTokenBalance: DEFAULT_THRESHOLDS.minTokenBalance,
    warnTokenBalance: DEFAULT_THRESHOLDS.warnTokenBalance,
    minXlmReserve: DEFAULT_THRESHOLDS.minXlmReserve,
    strict: false,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--snapshot" && argv[i + 1]) args.snapshotPath = argv[++i];
    else if (arg === "--horizon-url" && argv[i + 1]) args.horizonUrl = argv[++i];
    else if (arg === "--asset-code" && argv[i + 1]) args.assetCode = argv[++i];
    else if (arg === "--min-token" && argv[i + 1]) args.minTokenBalance = Number(argv[++i]);
    else if (arg === "--warn-token" && argv[i + 1]) args.warnTokenBalance = Number(argv[++i]);
    else if (arg === "--min-xlm" && argv[i + 1]) args.minXlmReserve = Number(argv[++i]);
    else if (arg === "--strict") args.strict = true;
    else if (arg === "--json") args.json = true;
  }
  return args;
}

async function runCli() {
  const args = parseArgs(process.argv.slice(2));
  let pools = [];

  if (args.snapshotPath) {
    try {
      const parsed = JSON.parse(readFileSync(args.snapshotPath, "utf8"));
      pools = Array.isArray(parsed) ? parsed : parsed.pools ?? [];
    } catch (err) {
      console.error(`Error reading liquidity snapshot: ${err.message}`);
      process.exit(2);
    }
  } else {
    const specs = parsePoolAccountSpecs(process.env.STAGING_LIQUIDITY_POOL_ACCOUNTS);
    if (specs.length === 0) {
      console.error(
        "Error: set --snapshot <path> or STAGING_LIQUIDITY_POOL_ACCOUNTS=\"label:G...\"",
      );
      process.exit(2);
    }
    try {
      pools = await Promise.all(
        specs.map((spec) =>
          fetchPoolFromHorizon(
            args.horizonUrl,
            spec.label,
            spec.accountId,
            args.assetCode,
            args.assetIssuer,
          ),
        ),
      );
    } catch (err) {
      console.error(`Error querying Horizon liquidity balances: ${err.message}`);
      process.exit(2);
    }
  }

  const report = evaluatePoolLiquidity(pools, args);

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("Staging Token Liquidity Validation");
    console.log(`Owner: ${report.owner} | Runbook: ${report.runbook}`);
    console.log(
      `Thresholds: min=${report.thresholds.minTokenBalance} ${report.assetCode}, warn=${report.thresholds.warnTokenBalance} ${report.assetCode}, minXlm=${report.thresholds.minXlmReserve} XLM`,
    );
    for (const r of report.results) {
      const icon = r.status === "PASS" ? "✓" : r.status === "WARN" ? "!" : "✗";
      const suffix = r.issues.length > 0 ? ` — ${r.issues.join("; ")}` : "";
      console.log(
        `  ${icon} ${r.label} (${r.account}): ${r.tokenBalance} ${report.assetCode}, ${r.xlmBalance} XLM [${r.status}]${suffix}`,
      );
    }
    console.log(`Overall: ${report.status} (total liquidity: ${report.totalTokenLiquidity} ${report.assetCode})`);
  }

  process.exit(report.ok ? 0 : 1);
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  runCli();
}
