#!/usr/bin/env node
/**
 * check-mobile-release-network-config.mjs (Issue #828)
 *
 * Deterministic CI guard that fails mobile release builds whenever a
 * non-production network configuration is selected (for example Stellar
 * testnet/futurenet, localhost/cleartext API URLs, staging/dev endpoints,
 * or E2E auth-bypass flags).
 *
 * Real repository paths validated:
 *   - `mobile/src/constants/stellar.ts` (EXPO_PUBLIC_STELLAR_NETWORK / EXPO_PUBLIC_STELLAR_RPC_URL)
 *   - `mobile/src/api/client.ts` (EXPO_PUBLIC_API_URL / EXPO_PUBLIC_E2E_API_BASE_URL)
 *   - `mobile/src/stores/authStore.ts` (EXPO_PUBLIC_E2E_MODE / EXPO_PUBLIC_E2E_MOCK_*)
 *   - `mobile/eas.json` (if present — validates release/production/store build profiles)
 *   - `mobile/.env.production` / `mobile/.env.release` (if present)
 *   - `.github/workflows/*.yml` (ensures no release mobile build injects non-production network config)
 *
 * Usage:
 *   # Repository & release-profile contract check (safe in PR CI without prod secrets):
 *   node scripts/check-mobile-release-network-config.mjs
 *
 *   # Enforce on an actual release build environment / env file / EAS profile:
 *   node scripts/check-mobile-release-network-config.mjs --release
 *   node scripts/check-mobile-release-network-config.mjs --release --env-file mobile/.env.production
 *   node scripts/check-mobile-release-network-config.mjs --release --eas-json mobile/eas.json --profile production
 *
 * Exit codes:
 *   0 — release network configuration and repository guards are production-safe
 *   1 — non-production network configuration or guard drift detected
 *   2 — invalid CLI usage or unreadable explicit file
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(__dirname, "..");

export const PRODUCTION_STELLAR_PASSPHRASE =
  "Public Global Stellar Network ; September 2015";
export const PRODUCTION_STELLAR_RPC_DEFAULT = "https://mainnet.sorobanrpc.com";

const ALLOWED_STELLAR_NETWORK_VALUES = new Set([
  "public",
  PRODUCTION_STELLAR_PASSPHRASE,
]);

const NON_PRODUCTION_HOST_TOKENS = [
  "testnet",
  "futurenet",
  "staging",
  "stage",
  "sandbox",
  "dev",
  "development",
  "preview",
  "local",
  "localhost",
  "ngrok",
];

const RESERVED_EXAMPLE_DOMAINS = [
  "example.com",
  "example.org",
  "example.net",
  "example.test",
  "invalid",
  "test",
];

function addDiagnostic(diagnostics, field, source, message, remediation) {
  diagnostics.push({ field, source, message, remediation });
}

/**
 * Parses a standard `.env` file into key/value pairs without executing anything.
 */
export function parseDotEnv(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim().replace(/^export\s+/, "");
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

/**
 * Checks whether a hostname is a loopback, emulator alias, private RFC1918 IP,
 * or `.local` hostname.
 */
export function isLocalOrPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "10.0.2.2" ||
    host.endsWith(".local") ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // IPv4 private ranges: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Detects non-production hostname labels (e.g., `staging.api.amana.io`,
 * `soroban-testnet.stellar.org`, `dev-api.amana.io`).
 */
export function findNonProductionHostToken(hostname) {
  const host = hostname.toLowerCase();
  for (const domain of RESERVED_EXAMPLE_DOMAINS) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      return domain;
    }
  }

  const labels = host.split(".").flatMap((label) => label.split("-"));
  for (const label of labels) {
    if (NON_PRODUCTION_HOST_TOKENS.includes(label)) {
      return label;
    }
  }
  return null;
}

/**
 * Validates a URL intended for a production mobile release build.
 */
function validateProductionHttpsUrl(rawUrl, field, source, diagnostics) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    addDiagnostic(
      diagnostics,
      field,
      source,
      `${field}="${rawUrl}" is not a valid absolute URL.`,
      `Set ${field} to a valid production https:// endpoint.`,
    );
    return;
  }

  if (parsed.protocol !== "https:") {
    addDiagnostic(
      diagnostics,
      field,
      source,
      `${field}="${rawUrl}" uses non-HTTPS protocol "${parsed.protocol}".`,
      `Use https:// for ${field} in mobile release builds.`,
    );
  }

  if (isLocalOrPrivateHost(parsed.hostname)) {
    addDiagnostic(
      diagnostics,
      field,
      source,
      `${field}="${rawUrl}" targets local/loopback/private host "${parsed.hostname}".`,
      `Point ${field} to the public production host instead of a local or private address.`,
    );
    return;
  }

  const badToken = findNonProductionHostToken(parsed.hostname);
  if (badToken) {
    addDiagnostic(
      diagnostics,
      field,
      source,
      `${field}="${rawUrl}" targets a non-production host ("${parsed.hostname}", matched "${badToken}").`,
      `Select the production endpoint for ${field} before building a mobile release.`,
    );
  }
}

/**
 * Validates a selected mobile release network configuration environment object.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ source?: string }} [options]
 */
export function validateMobileReleaseNetworkConfig(env = {}, options = {}) {
  const source = options.source ?? "release-env";
  const diagnostics = [];

  // 1. Stellar network selection (defaults to `testnet` in mobile/src/constants/stellar.ts if unset!)
  const rawNetwork = (env.EXPO_PUBLIC_STELLAR_NETWORK ?? "").trim();
  if (!rawNetwork) {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_STELLAR_NETWORK",
      source,
      'EXPO_PUBLIC_STELLAR_NETWORK is unset; mobile/src/constants/stellar.ts defaults to "testnet".',
      'Set EXPO_PUBLIC_STELLAR_NETWORK=public (or "Public Global Stellar Network ; September 2015") for release builds.',
    );
  } else if (!ALLOWED_STELLAR_NETWORK_VALUES.has(rawNetwork)) {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_STELLAR_NETWORK",
      source,
      `EXPO_PUBLIC_STELLAR_NETWORK="${rawNetwork}" is not Stellar production mainnet.`,
      'Set EXPO_PUBLIC_STELLAR_NETWORK=public (or "Public Global Stellar Network ; September 2015") for release builds.',
    );
  }

  // 2. Soroban RPC endpoint
  const rawRpcUrl = (env.EXPO_PUBLIC_STELLAR_RPC_URL ?? "").trim();
  const effectiveRpcUrl = rawRpcUrl || PRODUCTION_STELLAR_RPC_DEFAULT;
  if (rawRpcUrl) {
    validateProductionHttpsUrl(
      rawRpcUrl,
      "EXPO_PUBLIC_STELLAR_RPC_URL",
      source,
      diagnostics,
    );
  }

  // 3. Backend API endpoint (defaults to `http://localhost:4000` in mobile/src/api/client.ts if unset!)
  const rawApiUrl = (env.EXPO_PUBLIC_API_URL ?? "").trim();
  if (!rawApiUrl) {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_API_URL",
      source,
      'EXPO_PUBLIC_API_URL is unset; mobile/src/api/client.ts defaults to "http://localhost:4000".',
      "Set EXPO_PUBLIC_API_URL to the production HTTPS API origin (e.g. https://api.amana.io).",
    );
  } else {
    validateProductionHttpsUrl(
      rawApiUrl,
      "EXPO_PUBLIC_API_URL",
      source,
      diagnostics,
    );
  }

  // 4. E2E / mock bypasses must never be enabled in release builds
  const e2eMode = (env.EXPO_PUBLIC_E2E_MODE ?? "").trim().toLowerCase();
  if (e2eMode && e2eMode !== "false" && e2eMode !== "0") {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_E2E_MODE",
      source,
      `EXPO_PUBLIC_E2E_MODE="${env.EXPO_PUBLIC_E2E_MODE}" enables mock wallet authentication bypass in mobile/src/stores/authStore.ts.`,
      "Unset EXPO_PUBLIC_E2E_MODE (or set it to false) for release builds.",
    );
  }

  for (const forbiddenKey of [
    "EXPO_PUBLIC_E2E_API_BASE_URL",
    "EXPO_PUBLIC_E2E_MOCK_JWT",
    "EXPO_PUBLIC_E2E_MOCK_WALLET_ADDRESS",
  ]) {
    const value = (env[forbiddenKey] ?? "").trim();
    if (value) {
      addDiagnostic(
        diagnostics,
        forbiddenKey,
        source,
        `${forbiddenKey} is set in a release build configuration, which overrides production client/auth behavior.`,
        `Remove ${forbiddenKey} from release build environment variables.`,
      );
    }
  }

  return {
    ok: diagnostics.length === 0,
    resolved: {
      stellarNetwork: rawNetwork || "testnet (default)",
      stellarPassphrase: ALLOWED_STELLAR_NETWORK_VALUES.has(rawNetwork)
        ? PRODUCTION_STELLAR_PASSPHRASE
        : rawNetwork || "Test SDF Network ; September 2015",
      stellarRpcUrl: effectiveRpcUrl,
      apiUrl: rawApiUrl || "http://localhost:4000 (default)",
    },
    diagnostics,
  };
}

/**
 * Checks whether an EAS build profile name or definition represents a release/production build.
 */
function isReleaseProfile(profileName, profileConfig) {
  const lower = profileName.toLowerCase();
  if (lower === "production" || lower === "prod" || lower === "release") {
    return true;
  }
  if (
    profileConfig &&
    typeof profileConfig === "object" &&
    (profileConfig.distribution === "store" ||
      profileConfig.channel === "production")
  ) {
    return true;
  }
  return false;
}

/**
 * Validates the repository's mobile runtime network-config contract, any
 * committed release profiles (`mobile/eas.json`, `mobile/.env.production*`),
 * and any release build jobs in `.github/workflows/*.yml`.
 */
export function checkMobileReleaseNetworkConfigRepo(options = {}) {
  const root = options.root ? resolve(options.root) : DEFAULT_ROOT;
  const diagnostics = [];
  const checkedSources = [];

  // 1. Verify runtime network config contract in mobile/src/constants/stellar.ts
  const stellarRel = "mobile/src/constants/stellar.ts";
  const stellarPath = join(root, stellarRel);
  if (!existsSync(stellarPath)) {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_STELLAR_NETWORK",
      stellarRel,
      `Missing ${stellarRel}.`,
      "Restore mobile/src/constants/stellar.ts so Stellar network selection can be verified.",
    );
  } else {
    checkedSources.push(stellarRel);
    const stellarSource = readFileSync(stellarPath, "utf8");
    if (!stellarSource.includes("EXPO_PUBLIC_STELLAR_NETWORK")) {
      addDiagnostic(
        diagnostics,
        "EXPO_PUBLIC_STELLAR_NETWORK",
        stellarRel,
        "mobile/src/constants/stellar.ts no longer reads EXPO_PUBLIC_STELLAR_NETWORK.",
        "Keep EXPO_PUBLIC_STELLAR_NETWORK wired in mobile/src/constants/stellar.ts or update the release network guard.",
      );
    }
    if (!stellarSource.includes(PRODUCTION_STELLAR_PASSPHRASE)) {
      addDiagnostic(
        diagnostics,
        "EXPO_PUBLIC_STELLAR_NETWORK",
        stellarRel,
        `mobile/src/constants/stellar.ts is missing production passphrase "${PRODUCTION_STELLAR_PASSPHRASE}".`,
        "Preserve the Stellar public mainnet passphrase preset in mobile/src/constants/stellar.ts.",
      );
    }
    if (!stellarSource.includes("EXPO_PUBLIC_STELLAR_RPC_URL")) {
      addDiagnostic(
        diagnostics,
        "EXPO_PUBLIC_STELLAR_RPC_URL",
        stellarRel,
        "mobile/src/constants/stellar.ts no longer reads EXPO_PUBLIC_STELLAR_RPC_URL.",
        "Preserve EXPO_PUBLIC_STELLAR_RPC_URL handling in mobile/src/constants/stellar.ts.",
      );
    }
  }

  // 2. Verify mobile/src/api/client.ts API base URL contract
  const clientRel = "mobile/src/api/client.ts";
  const clientPath = join(root, clientRel);
  if (!existsSync(clientPath)) {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_API_URL",
      clientRel,
      `Missing ${clientRel}.`,
      "Restore mobile/src/api/client.ts so API base URL config can be verified.",
    );
  } else {
    checkedSources.push(clientRel);
    const clientSource = readFileSync(clientPath, "utf8");
    if (!clientSource.includes("EXPO_PUBLIC_API_URL")) {
      addDiagnostic(
        diagnostics,
        "EXPO_PUBLIC_API_URL",
        clientRel,
        "mobile/src/api/client.ts no longer reads EXPO_PUBLIC_API_URL.",
        "Keep EXPO_PUBLIC_API_URL wired in mobile/src/api/client.ts.",
      );
    }
  }

  // 3. Verify mobile/src/stores/authStore.ts E2E bypass contract
  const authRel = "mobile/src/stores/authStore.ts";
  const authPath = join(root, authRel);
  if (!existsSync(authPath)) {
    addDiagnostic(
      diagnostics,
      "EXPO_PUBLIC_E2E_MODE",
      authRel,
      `Missing ${authRel}.`,
      "Restore mobile/src/stores/authStore.ts.",
    );
  } else {
    checkedSources.push(authRel);
    const authSource = readFileSync(authPath, "utf8");
    if (!authSource.includes("EXPO_PUBLIC_E2E_MODE")) {
      addDiagnostic(
        diagnostics,
        "EXPO_PUBLIC_E2E_MODE",
        authRel,
        "mobile/src/stores/authStore.ts no longer references EXPO_PUBLIC_E2E_MODE.",
        "Update the release guard if the E2E auth bypass flag name changed.",
      );
    }
  }

  // 4. Validate committed mobile/eas.json production/release profiles (if present)
  const easPath = options.easJsonPath
    ? resolve(options.easJsonPath)
    : join(root, "mobile", "eas.json");
  if (existsSync(easPath)) {
    const easLabel = options.easJsonPath ? easPath : "mobile/eas.json";
    checkedSources.push(easLabel);
    let easConfig;
    try {
      easConfig = JSON.parse(readFileSync(easPath, "utf8"));
    } catch (err) {
      addDiagnostic(
        diagnostics,
        "eas.json",
        easLabel,
        `Invalid JSON in ${easLabel}: ${err.message}`,
        "Fix JSON syntax in mobile/eas.json.",
      );
      easConfig = null;
    }

    if (easConfig?.build && typeof easConfig.build === "object") {
      for (const [profileName, profileConfig] of Object.entries(easConfig.build)) {
        if (!isReleaseProfile(profileName, profileConfig)) continue;
        const profileEnv =
          profileConfig && typeof profileConfig.env === "object" && profileConfig.env
            ? profileConfig.env
            : {};
        const check = validateMobileReleaseNetworkConfig(profileEnv, {
          source: `${easLabel}#build.${profileName}.env`,
        });
        diagnostics.push(...check.diagnostics);
      }
    }
  }

  // 5. Validate any committed production/release env files under mobile/
  for (const envFileName of [
    ".env.production",
    ".env.production.local",
    ".env.release",
    ".env.mobile.production",
  ]) {
    const envPath = join(root, "mobile", envFileName);
    if (!existsSync(envPath)) continue;
    const rel = `mobile/${envFileName}`;
    checkedSources.push(rel);
    const parsed = parseDotEnv(readFileSync(envPath, "utf8"));
    const check = validateMobileReleaseNetworkConfig(parsed, { source: rel });
    diagnostics.push(...check.diagnostics);
  }

  // 6. Inspect GitHub Actions workflows for mobile release build jobs with non-prod config
  const workflowsDir = join(root, ".github", "workflows");
  if (existsSync(workflowsDir)) {
    for (const fileName of readdirSync(workflowsDir).sort()) {
      if (!fileName.endsWith(".yml") && !fileName.endsWith(".yaml")) continue;
      const wfRel = `.github/workflows/${fileName}`;
      const content = readFileSync(join(workflowsDir, fileName), "utf8");
      const hasMobileReleaseBuild =
        /\beas\s+build\b[^\n]*--profile\s+(?:production|release)\b/i.test(content) ||
        /\b(?:assembleRelease|bundleRelease)\b/.test(content) ||
        /xcodebuild[\s\S]{0,400}-configuration\s+Release\b/.test(content);

      if (!hasMobileReleaseBuild) continue;
      checkedSources.push(wfRel);

      const badEnvPatterns = [
        {
          field: "EXPO_PUBLIC_STELLAR_NETWORK",
          regex: /EXPO_PUBLIC_STELLAR_NETWORK\s*:\s*['"]?(?:testnet|futurenet|standalone|Test SDF)/i,
          msg: "Release workflow configures a non-production EXPO_PUBLIC_STELLAR_NETWORK.",
        },
        {
          field: "EXPO_PUBLIC_E2E_MODE",
          regex: /EXPO_PUBLIC_E2E_MODE\s*:\s*['"]?true\b/i,
          msg: "Release workflow sets EXPO_PUBLIC_E2E_MODE=true.",
        },
        {
          field: "EXPO_PUBLIC_API_URL",
          regex: /EXPO_PUBLIC_API_URL\s*:\s*['"]?https?:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2|[^\s'"]*(?:staging|testnet|dev)\.)/i,
          msg: "Release workflow sets EXPO_PUBLIC_API_URL to a non-production endpoint.",
        },
      ];

      for (const pattern of badEnvPatterns) {
        if (pattern.regex.test(content)) {
          addDiagnostic(
            diagnostics,
            pattern.field,
            wfRel,
            pattern.msg,
            `Configure production network values for ${pattern.field} in ${wfRel} and run check-mobile-release-network-config.mjs --release before building.`,
          );
        }
      }
    }
  }

  return {
    ok: diagnostics.length === 0,
    checkedSources,
    diagnostics,
  };
}

function parseCliArgs(argv) {
  const args = {
    root: DEFAULT_ROOT,
    release: false,
    envFile: null,
    easJson: null,
    profile: process.env.EAS_BUILD_PROFILE || process.env.MOBILE_BUILD_PROFILE || "production",
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      args.root = resolve(argv[++i] ?? ".");
    } else if (arg === "--release") {
      args.release = true;
    } else if (arg === "--env-file") {
      args.envFile = resolve(argv[++i] ?? "");
    } else if (arg === "--eas-json") {
      args.easJson = resolve(argv[++i] ?? "");
    } else if (arg === "--profile") {
      args.profile = argv[++i] ?? "production";
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/check-mobile-release-network-config.mjs [--root <dir>] [--release] [--env-file <path>] [--eas-json <path>] [--profile <name>] [--json]",
      );
      process.exit(0);
    } else {
      console.error(`[mobile-release-network] Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  // Automatically enforce release mode when running inside a production EAS/mobile release build.
  if (
    !args.release &&
    (process.env.MOBILE_RELEASE_BUILD === "true" ||
      isReleaseProfile(process.env.EAS_BUILD_PROFILE ?? "", null) ||
      isReleaseProfile(process.env.MOBILE_BUILD_PROFILE ?? "", null))
  ) {
    args.release = true;
  }

  return args;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = parseCliArgs(process.argv.slice(2));
  const diagnostics = [];
  const repoResult = checkMobileReleaseNetworkConfigRepo({
    root: args.root,
    easJsonPath: args.easJson ?? undefined,
  });
  diagnostics.push(...repoResult.diagnostics);

  let releaseResult = null;
  if (args.release) {
    let mergedEnv = {};

    // 1. Lowest precedence: EAS profile env (if eas.json exists or was supplied)
    const easPath = args.easJson ?? join(args.root, "mobile", "eas.json");
    if (args.easJson && !existsSync(args.easJson)) {
      console.error(`[mobile-release-network] EAS config not found: ${args.easJson}`);
      process.exit(2);
    }
    if (existsSync(easPath)) {
      const easConfig = JSON.parse(readFileSync(easPath, "utf8"));
      const profileEnv = easConfig?.build?.[args.profile]?.env;
      if (profileEnv && typeof profileEnv === "object") {
        mergedEnv = { ...mergedEnv, ...profileEnv };
      }
    }

    // 2. Env file (if supplied)
    if (args.envFile) {
      if (!existsSync(args.envFile)) {
        console.error(`[mobile-release-network] Env file not found: ${args.envFile}`);
        process.exit(2);
      }
      mergedEnv = { ...mergedEnv, ...parseDotEnv(readFileSync(args.envFile, "utf8")) };
    }

    // 3. Highest precedence: explicit process.env EXPO_PUBLIC_* variables
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith("EXPO_PUBLIC_") && v !== undefined) {
        mergedEnv[k] = v;
      }
    }

    releaseResult = validateMobileReleaseNetworkConfig(mergedEnv, {
      source: args.envFile ? args.envFile : `release:${args.profile}`,
    });
    diagnostics.push(...releaseResult.diagnostics);
  }

  const ok = diagnostics.length === 0;
  const output = {
    ok,
    mode: args.release ? "release" : "repo",
    checkedSources: repoResult.checkedSources,
    ...(releaseResult ? { resolved: releaseResult.resolved } : {}),
    diagnostics,
  };

  if (args.json) {
    console.log(JSON.stringify(output, null, 2));
    process.exit(ok ? 0 : 1);
  }

  if (!ok) {
    console.error(
      `[mobile-release-network] FAILED — ${diagnostics.length} non-production network config issue(s) detected:`,
    );
    for (const d of diagnostics) {
      console.error(`  - [${d.field}] (${d.source}): ${d.message}`);
      console.error(`    Fix: ${d.remediation}`);
    }
    process.exit(1);
  }

  if (args.release) {
    console.log(
      `[mobile-release-network] OK — release profile "${args.profile}" verified for Stellar mainnet (${releaseResult.resolved.stellarRpcUrl}) and production API (${releaseResult.resolved.apiUrl}).`,
    );
  } else {
    console.log(
      `[mobile-release-network] OK — verified mobile release network config contract (${repoResult.checkedSources.join(", ")}).`,
    );
  }
}
