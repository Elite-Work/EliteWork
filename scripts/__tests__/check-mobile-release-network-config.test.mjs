/**
 * Deterministic tests for scripts/check-mobile-release-network-config.mjs
 * (Issue #828).
 *
 * Proves both passing (valid production mainnet + HTTPS API config) and
 * failing (testnet/futurenet, localhost/cleartext/staging URLs, E2E bypasses,
 * bad EAS production profiles, and non-prod release workflows) cases without
 * relying on production services or credentials.
 *
 * Run: pnpm test:scripts
 */

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PRODUCTION_STELLAR_PASSPHRASE,
  checkMobileReleaseNetworkConfigRepo,
  parseDotEnv,
  validateMobileReleaseNetworkConfig,
} from "../check-mobile-release-network-config.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..", "..");
const SCRIPT = join(__dirname, "..", "check-mobile-release-network-config.mjs");
const TEMP_DIRS = [];

function makeTempWorkspace() {
  const dir = join(
    tmpdir(),
    `mobile-release-net-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  TEMP_DIRS.push(dir);

  for (const rel of [
    "mobile/src/constants/stellar.ts",
    "mobile/src/api/client.ts",
    "mobile/src/stores/authStore.ts",
  ]) {
    const dst = join(dir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(join(ROOT_DIR, rel), dst);
  }
  return dir;
}

function runCli(args = [], extraEnv = {}) {
  // Strip any host EXPO_PUBLIC_* / EAS_BUILD_PROFILE vars so tests are isolated
  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      !k.startsWith("EXPO_PUBLIC_") &&
      k !== "EAS_BUILD_PROFILE" &&
      k !== "MOBILE_BUILD_PROFILE" &&
      k !== "MOBILE_RELEASE_BUILD"
    ) {
      cleanEnv[k] = v;
    }
  }
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT_DIR,
      encoding: "utf8",
      env: { ...cleanEnv, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      code: err.status ?? -1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

afterAll(() => {
  for (const dir of TEMP_DIRS) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

describe("scripts/check-mobile-release-network-config.mjs (#828)", () => {
  describe("passing cases", () => {
    it("passes repository contract check on the current repo (exit 0)", () => {
      const result = checkMobileReleaseNetworkConfigRepo({ root: ROOT_DIR });
      expect(result.ok).toBe(true);
      expect(result.diagnostics).toEqual([]);

      const cli = runCli();
      expect(cli.code).toBe(0);
      expect(cli.stdout).toContain("[mobile-release-network] OK");
    });

    it("passes release validation with friendly `public` network and production HTTPS API", () => {
      const res = validateMobileReleaseNetworkConfig({
        EXPO_PUBLIC_STELLAR_NETWORK: "public",
        EXPO_PUBLIC_API_URL: "https://api.amana.io",
      });

      expect(res.ok).toBe(true);
      expect(res.diagnostics).toEqual([]);
      expect(res.resolved.stellarPassphrase).toBe(PRODUCTION_STELLAR_PASSPHRASE);
      expect(res.resolved.stellarRpcUrl).toBe("https://mainnet.sorobanrpc.com");
    });

    it("passes release validation with full mainnet passphrase and custom HTTPS mainnet RPC", () => {
      const cli = runCli(["--release"], {
        EXPO_PUBLIC_STELLAR_NETWORK: PRODUCTION_STELLAR_PASSPHRASE,
        EXPO_PUBLIC_STELLAR_RPC_URL: "https://rpc.mainnet.amana.io",
        EXPO_PUBLIC_API_URL: "https://api.amanavault.app",
        EXPO_PUBLIC_E2E_MODE: "false",
      });

      expect(cli.code).toBe(0);
      expect(cli.stdout).toContain("[mobile-release-network] OK");
    });

    it("passes when an EAS production profile specifies production network values", () => {
      const dir = makeTempWorkspace();
      const easPath = join(dir, "mobile", "eas.json");
      writeFileSync(
        easPath,
        JSON.stringify(
          {
            build: {
              development: {
                env: {
                  EXPO_PUBLIC_STELLAR_NETWORK: "testnet",
                  EXPO_PUBLIC_API_URL: "http://localhost:4000",
                },
              },
              production: {
                distribution: "store",
                env: {
                  EXPO_PUBLIC_STELLAR_NETWORK: "public",
                  EXPO_PUBLIC_STELLAR_RPC_URL: "https://mainnet.sorobanrpc.com",
                  EXPO_PUBLIC_API_URL: "https://api.amanavault.app",
                },
              },
            },
          },
          null,
          2,
        ),
        "utf8",
      );

      const repoRes = checkMobileReleaseNetworkConfigRepo({ root: dir });
      expect(repoRes.ok).toBe(true);

      const cli = runCli(["--root", dir, "--release", "--profile", "production"]);
      expect(cli.code).toBe(0);
    });
  });

  describe("failing cases with actionable diagnostics", () => {
    it("fails when network env vars are omitted (would silently fall back to testnet + localhost)", () => {
      const cli = runCli(["--release"]);
      expect(cli.code).toBe(1);
      expect(cli.stderr).toContain("EXPO_PUBLIC_STELLAR_NETWORK");
      expect(cli.stderr).toContain("EXPO_PUBLIC_API_URL");
    });

    it("fails when Stellar testnet or futurenet is selected in a release build", () => {
      for (const badNetwork of [
        "testnet",
        "futurenet",
        "Test SDF Network ; September 2015",
        "Test SDF Future Network ; October 2022",
      ]) {
        const res = validateMobileReleaseNetworkConfig({
          EXPO_PUBLIC_STELLAR_NETWORK: badNetwork,
          EXPO_PUBLIC_API_URL: "https://api.amanavault.app",
        });
        expect(res.ok).toBe(false);
        expect(
          res.diagnostics.some(
            (d) => d.field === "EXPO_PUBLIC_STELLAR_NETWORK" && d.remediation.includes("public"),
          ),
        ).toBe(true);
      }
    });

    it("fails when Soroban RPC URL points to testnet, cleartext HTTP, or localhost", () => {
      for (const badRpc of [
        "https://soroban-testnet.stellar.org",
        "https://rpc-futurenet.stellar.org",
        "http://mainnet.sorobanrpc.com",
        "https://127.0.0.1:8000",
      ]) {
        const res = validateMobileReleaseNetworkConfig({
          EXPO_PUBLIC_STELLAR_NETWORK: "public",
          EXPO_PUBLIC_STELLAR_RPC_URL: badRpc,
          EXPO_PUBLIC_API_URL: "https://api.amanavault.app",
        });
        expect(res.ok).toBe(false);
        expect(res.diagnostics.some((d) => d.field === "EXPO_PUBLIC_STELLAR_RPC_URL")).toBe(true);
      }
    });

    it("fails when API URL is cleartext HTTP, localhost, Android emulator alias, or staging", () => {
      for (const badApi of [
        "http://api.amanavault.app",
        "http://localhost:4000",
        "https://10.0.2.2:4000",
        "https://192.168.1.25:4000",
        "https://staging.api.amanavault.app",
        "https://dev-api.amanavault.app",
      ]) {
        const res = validateMobileReleaseNetworkConfig({
          EXPO_PUBLIC_STELLAR_NETWORK: "public",
          EXPO_PUBLIC_API_URL: badApi,
        });
        expect(res.ok).toBe(false);
        expect(res.diagnostics.some((d) => d.field === "EXPO_PUBLIC_API_URL")).toBe(true);
      }
    });

    it("fails when E2E auth bypass or mock E2E overrides are set on a release build", () => {
      const res = validateMobileReleaseNetworkConfig({
        EXPO_PUBLIC_STELLAR_NETWORK: "public",
        EXPO_PUBLIC_API_URL: "https://api.amanavault.app",
        EXPO_PUBLIC_E2E_MODE: "true",
        EXPO_PUBLIC_E2E_API_BASE_URL: "http://localhost:4001",
        EXPO_PUBLIC_E2E_MOCK_JWT: "mock-jwt",
      });
      expect(res.ok).toBe(false);
      expect(res.diagnostics.map((d) => d.field)).toEqual(
        expect.arrayContaining([
          "EXPO_PUBLIC_E2E_MODE",
          "EXPO_PUBLIC_E2E_API_BASE_URL",
          "EXPO_PUBLIC_E2E_MOCK_JWT",
        ]),
      );
    });

    it("automatically enforces release mode when EAS_BUILD_PROFILE=production", () => {
      const cli = runCli([], {
        EAS_BUILD_PROFILE: "production",
        EXPO_PUBLIC_STELLAR_NETWORK: "testnet",
        EXPO_PUBLIC_API_URL: "https://api.amanavault.app",
      });
      expect(cli.code).toBe(1);
      expect(cli.stderr).toContain("[mobile-release-network] FAILED");
      expect(cli.stderr).toContain("testnet");
    });

    it("fails when a committed mobile/eas.json production profile uses testnet or staging", () => {
      const dir = makeTempWorkspace();
      writeFileSync(
        join(dir, "mobile", "eas.json"),
        JSON.stringify({
          build: {
            production: {
              distribution: "store",
              env: {
                EXPO_PUBLIC_STELLAR_NETWORK: "testnet",
                EXPO_PUBLIC_API_URL: "https://staging.amanavault.app",
              },
            },
          },
        }),
        "utf8",
      );

      const res = checkMobileReleaseNetworkConfigRepo({ root: dir });
      expect(res.ok).toBe(false);
      expect(res.diagnostics.some((d) => d.source.includes("eas.json#build.production.env"))).toBe(
        true,
      );
    });

    it("fails when a committed mobile/.env.production file selects non-production config", () => {
      const dir = makeTempWorkspace();
      const envContent = [
        "EXPO_PUBLIC_STELLAR_NETWORK=testnet",
        "EXPO_PUBLIC_API_URL=http://localhost:4000",
      ].join("\n");
      expect(parseDotEnv(envContent)).toEqual({
        EXPO_PUBLIC_STELLAR_NETWORK: "testnet",
        EXPO_PUBLIC_API_URL: "http://localhost:4000",
      });

      writeFileSync(join(dir, "mobile", ".env.production"), envContent, "utf8");
      const res = checkMobileReleaseNetworkConfigRepo({ root: dir });
      expect(res.ok).toBe(false);
      expect(res.diagnostics.some((d) => d.source === "mobile/.env.production")).toBe(true);
    });

    it("fails when a GitHub Actions mobile release workflow injects testnet or E2E bypass", () => {
      const dir = makeTempWorkspace();
      mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "workflows", "mobile-release.yml"),
        [
          "name: Mobile Release",
          "jobs:",
          "  release:",
          "    steps:",
          "      - run: pnpm eas build --profile production",
          "        env:",
          "          EXPO_PUBLIC_STELLAR_NETWORK: testnet",
          "          EXPO_PUBLIC_E2E_MODE: true",
        ].join("\n"),
        "utf8",
      );

      const res = checkMobileReleaseNetworkConfigRepo({ root: dir });
      expect(res.ok).toBe(false);
      expect(
        res.diagnostics.some((d) => d.source === ".github/workflows/mobile-release.yml"),
      ).toBe(true);
    });
  });
});
