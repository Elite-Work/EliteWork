/**
 * Deterministic tests for scripts/check-mobile-notification-deep-links.mjs
 * (Issue #826).
 *
 * Exercises both passing and failing cases across iOS and Android without
 * relying on emulators, production services, or push credentials.
 *
 * Run: pnpm test:scripts
 */

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_RELATIVE_PATHS,
  SUPPORTED_PLATFORMS,
  checkMobileNotificationDeepLinks,
  matchesAndroidPlatformRouting,
  matchesIosPlatformRouting,
  resolveNotificationPayloadToUrl,
} from "../check-mobile-notification-deep-links.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..", "..");
const SCRIPT = join(__dirname, "..", "check-mobile-notification-deep-links.mjs");
const TEMP_DIRS = [];

/**
 * Copies only the real files inspected by the deep-link checker into an
 * isolated temp workspace so tests can mutate individual platform configs
 * safely without touching the repository.
 */
function createWorkspaceFixture() {
  const dir = join(
    tmpdir(),
    `mobile-deep-link-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  TEMP_DIRS.push(dir);

  for (const relPath of Object.values(DEFAULT_RELATIVE_PATHS)) {
    const src = join(ROOT_DIR, relPath);
    const dst = join(dir, relPath);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst);
  }
  return dir;
}

function runCli(args = []) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT_DIR,
      encoding: "utf8",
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

describe("scripts/check-mobile-notification-deep-links.mjs (#826)", () => {
  describe("passing cases", () => {
    it("validates the live repository configuration across iOS and Android (exit 0)", () => {
      const result = checkMobileNotificationDeepLinks({ root: ROOT_DIR });
      expect(result.ok).toBe(true);
      expect(result.platforms).toEqual(SUPPORTED_PLATFORMS);
      expect(result.checkedFixtures).toBeGreaterThanOrEqual(20);
      expect(result.diagnostics).toEqual([]);

      const cli = runCli();
      expect(cli.code).toBe(0);
      expect(cli.stdout).toContain("[mobile-notification-deep-links] OK");
      expect(cli.stdout).toContain("ios, android");
    });

    it("resolves URL, path, tradeId, and disputeId notification payloads deterministically", () => {
      expect(
        resolveNotificationPayloadToUrl({ url: "https://amanavault.app/trades/TRD-1" }),
      ).toBe("https://amanavault.app/trades/TRD-1");
      expect(resolveNotificationPayloadToUrl({ path: "/disputes/D-4" })).toBe("/disputes/D-4");
      expect(resolveNotificationPayloadToUrl({ tradeId: "T 1/2" })).toBe("/trades/T%201%2F2");
      expect(resolveNotificationPayloadToUrl({ disputeId: "DSP-7" })).toBe("/disputes/DSP-7");
      expect(resolveNotificationPayloadToUrl({ type: "general" })).toBeNull();
    });

    it("matches both universal/app links and custom-scheme links on iOS and Android", () => {
      const iosConfig = {
        scheme: "amanavault",
        associatedDomains: ["applinks:amanavault.app"],
        aasaPatterns: [/^\/trades\/[^/]+\/?$/, /^\/disputes\/[^/]+\/?$/],
      };
      const androidConfig = {
        scheme: "amanavault",
        customSchemeEnabled: true,
        httpsRules: [
          { autoVerify: true, host: "amanavault.app", pathPrefix: "/trades" },
          { autoVerify: true, host: "amanavault.app", pathPrefix: "/disputes" },
        ],
      };

      expect(matchesIosPlatformRouting("https://amanavault.app/trades/T1", iosConfig)).toBe(true);
      expect(matchesIosPlatformRouting("amanavault://trades/T1", iosConfig)).toBe(true);
      expect(matchesIosPlatformRouting("https://evil.example/trades/T1", iosConfig)).toBe(false);

      expect(
        matchesAndroidPlatformRouting("https://amanavault.app/disputes/D1", androidConfig),
      ).toBe(true);
      expect(matchesAndroidPlatformRouting("amanavault://disputes/D1", androidConfig)).toBe(true);
      expect(
        matchesAndroidPlatformRouting("https://evil.example/disputes/D1", androidConfig),
      ).toBe(false);
    });
  });

  describe("failing cases with actionable diagnostics", () => {
    it("fails on iOS when apple-app-site-association drops /disputes/* coverage", () => {
      const dir = createWorkspaceFixture();
      const aasaPath = join(dir, DEFAULT_RELATIVE_PATHS.appleAssociation);
      const aasa = JSON.parse(readFileSync(aasaPath, "utf8"));
      aasa.applinks.details[0].components = aasa.applinks.details[0].components.filter(
        (c) => !String(c["/"]).startsWith("/disputes"),
      );
      writeFileSync(aasaPath, JSON.stringify(aasa, null, 2), "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) =>
            d.platform === "ios" &&
            d.message.includes("/disputes") &&
            d.remediation.includes("apple-app-site-association"),
        ),
      ).toBe(true);

      const cli = runCli(["--root", dir]);
      expect(cli.code).toBe(1);
      expect(cli.stderr).toContain("[ios]");
    });

    it("fails on iOS when associatedDomains drops an apex host", () => {
      const dir = createWorkspaceFixture();
      const appJsonPath = join(dir, DEFAULT_RELATIVE_PATHS.appJson);
      const appJson = JSON.parse(readFileSync(appJsonPath, "utf8"));
      appJson.expo.ios.associatedDomains = ["applinks:www.amanavault.app"];
      writeFileSync(appJsonPath, JSON.stringify(appJson, null, 2), "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) => d.platform === "ios" && d.message.includes("applinks:amanavault.app"),
        ),
      ).toBe(true);
    });

    it("fails on Android when autoVerify is disabled or /disputes intentFilter is missing", () => {
      const dir = createWorkspaceFixture();
      const appJsonPath = join(dir, DEFAULT_RELATIVE_PATHS.appJson);
      const appJson = JSON.parse(readFileSync(appJsonPath, "utf8"));
      appJson.expo.android.intentFilters[0].autoVerify = false;
      writeFileSync(appJsonPath, JSON.stringify(appJson, null, 2), "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) => d.platform === "android" && d.message.includes("autoVerify"),
        ),
      ).toBe(true);

      const cli = runCli(["--root", dir]);
      expect(cli.code).toBe(1);
      expect(cli.stderr).toContain("[android]");
    });

    it("fails on Android when assetlinks.json package_name drifts from app.config.ts", () => {
      const dir = createWorkspaceFixture();
      const assetLinksPath = join(dir, DEFAULT_RELATIVE_PATHS.androidAssetLinks);
      const assetLinks = JSON.parse(readFileSync(assetLinksPath, "utf8"));
      assetLinks[0].target.package_name = "com.amana.wrong";
      writeFileSync(assetLinksPath, JSON.stringify(assetLinks, null, 2), "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) =>
            d.platform === "android" &&
            d.file === DEFAULT_RELATIVE_PATHS.androidAssetLinks &&
            d.message.includes("com.amana.mobile"),
        ),
      ).toBe(true);
    });

    it("fails when App.tsx removes cold-start notification replay (getInitialNotificationData)", () => {
      const dir = createWorkspaceFixture();
      const appTsxPath = join(dir, DEFAULT_RELATIVE_PATHS.appTsx);
      const mutated = readFileSync(appTsxPath, "utf8").replace(
        "getInitialNotificationData()",
        "Promise.resolve(null)",
      );
      writeFileSync(appTsxPath, mutated, "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) =>
            d.file === DEFAULT_RELATIVE_PATHS.appTsx &&
            d.message.includes("getInitialNotificationData()"),
        ),
      ).toBe(true);
    });

    it("fails when a deep-link target screen is unregistered from AppNavigator.tsx", () => {
      const dir = createWorkspaceFixture();
      const navPath = join(dir, DEFAULT_RELATIVE_PATHS.appNavigatorTsx);
      const mutated = readFileSync(navPath, "utf8").replace(
        '<Stack.Screen name="DisputeDetail" component={DisputeDetailScreen} />',
        "",
      );
      writeFileSync(navPath, mutated, "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) =>
            d.file === DEFAULT_RELATIVE_PATHS.appNavigatorTsx &&
            d.message.includes("DisputeDetail"),
        ),
      ).toBe(true);
    });

    it("fails when web and mobile APP_SCHEME drift apart", () => {
      const dir = createWorkspaceFixture();
      const webLinksPath = join(dir, DEFAULT_RELATIVE_PATHS.frontendLinksTs);
      const mutated = readFileSync(webLinksPath, "utf8").replace(
        'APP_SCHEME = "amanavault"',
        'APP_SCHEME = "wrongscheme"',
      );
      writeFileSync(webLinksPath, mutated, "utf8");

      const result = checkMobileNotificationDeepLinks({ root: dir });
      expect(result.ok).toBe(false);
      expect(
        result.diagnostics.some(
          (d) => d.file === DEFAULT_RELATIVE_PATHS.frontendLinksTs && d.message.includes("APP_SCHEME"),
        ),
      ).toBe(true);
    });
  });
});
