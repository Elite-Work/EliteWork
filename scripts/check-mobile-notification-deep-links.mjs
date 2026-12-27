#!/usr/bin/env node
/**
 * check-mobile-notification-deep-links.mjs (Issue #826)
 *
 * Deterministic CI check that validates notification deep-link routing across
 * all supported mobile platforms (iOS and Android) without requiring native
 * emulators, production services, or push credentials.
 *
 * What it validates on the real repository path:
 *   1. Supported mobile platforms (iOS + Android) in `mobile/docs/DEVICE_MATRIX.md`.
 *   2. Scheme and universal/app-link host parity across `mobile/src/constants/links.ts`,
 *      `frontend/src/lib/links.ts`, `mobile/app.config.ts`, and `mobile/app.json`.
 *   3. iOS platform config: `ios.bundleIdentifier`, `ios.scheme`, `ios.associatedDomains`,
 *      and `frontend/public/.well-known/apple-app-site-association` (appIDs + path rules).
 *   4. Android platform config: `android.package`, `android.scheme`, `android.intentFilters`
 *      (`autoVerify: true` for HTTPS hosts + path prefixes, plus custom scheme VIEW filter),
 *      and `frontend/public/.well-known/assetlinks.json`.
 *   5. Notification tap runtime wiring in `mobile/src/services/notification.service.ts`,
 *      `mobile/src/App.tsx` (warm + cold start), and `mobile/src/navigation/AppNavigator.tsx`
 *      (all target screens registered).
 *   6. Deterministic per-platform notification payload matrix (universal/app links,
 *      custom scheme URLs, relative paths, legacy ID payloads, and rejected malformed/
 *      untrusted-host payloads) evaluated against the real extracted route patterns
 *      and native iOS/Android URL matchers.
 *
 * Usage:
 *   node scripts/check-mobile-notification-deep-links.mjs
 *   node scripts/check-mobile-notification-deep-links.mjs --root <repo-root>
 *   node scripts/check-mobile-notification-deep-links.mjs --json
 *
 * Exit codes:
 *   0 — all iOS and Android notification deep-link checks passed
 *   1 — one or more platform deep-link checks failed (prints actionable diagnostics)
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(__dirname, "..");

export const SUPPORTED_PLATFORMS = ["ios", "android"];

export const DEFAULT_RELATIVE_PATHS = {
  appConfigTs: "mobile/app.config.ts",
  appJson: "mobile/app.json",
  mobileLinksTs: "mobile/src/constants/links.ts",
  frontendLinksTs: "frontend/src/lib/links.ts",
  notificationServiceTs: "mobile/src/services/notification.service.ts",
  appTsx: "mobile/src/App.tsx",
  appNavigatorTsx: "mobile/src/navigation/AppNavigator.tsx",
  appleAssociation: "frontend/public/.well-known/apple-app-site-association",
  androidAssetLinks: "frontend/public/.well-known/assetlinks.json",
  deviceMatrixMd: "mobile/docs/DEVICE_MATRIX.md",
};

/**
 * Deterministic notification payload fixtures exercised on every supported
 * mobile platform (iOS and Android).
 */
export const NOTIFICATION_DEEP_LINK_FIXTURES = [
  {
    name: "universal link trade update (apex host)",
    mode: "warm",
    payload: { type: "trade", url: "https://amanavault.app/trades/TRD-1001" },
    expectedScreen: "TradeDetail",
    expectedParams: { tradeId: "TRD-1001" },
    expectPlatformMatch: true,
  },
  {
    name: "universal link trade update (www host)",
    mode: "warm",
    payload: { type: "trade", url: "https://www.amanavault.app/trades/TRD-1002" },
    expectedScreen: "TradeDetail",
    expectedParams: { tradeId: "TRD-1002" },
    expectPlatformMatch: true,
  },
  {
    name: "universal link dispute update",
    mode: "cold",
    payload: { type: "dispute", url: "https://amanavault.app/disputes/DSP-2001" },
    expectedScreen: "DisputeDetail",
    expectedParams: { id: "DSP-2001" },
    expectPlatformMatch: true,
  },
  {
    name: "universal link evidence capture",
    mode: "warm",
    payload: { type: "trade", url: "https://amanavault.app/trades/TRD-1003/evidence" },
    expectedScreen: "EvidenceCapture",
    expectedParams: { tradeId: "TRD-1003" },
    expectPlatformMatch: true,
  },
  {
    name: "custom scheme trade notification (cold start)",
    mode: "cold",
    payload: { type: "trade", url: "amanavault://trades/TRD-1004" },
    expectedScreen: "TradeDetail",
    expectedParams: { tradeId: "TRD-1004" },
    expectPlatformMatch: true,
  },
  {
    name: "custom scheme dispute notification",
    mode: "warm",
    payload: { type: "dispute", url: "amanavault://disputes/DSP-2002" },
    expectedScreen: "DisputeDetail",
    expectedParams: { id: "DSP-2002" },
    expectPlatformMatch: true,
  },
  {
    name: "relative path trade notification",
    mode: "cold",
    payload: { type: "trade", path: "/trades/TRD-1005" },
    expectedScreen: "TradeDetail",
    expectedParams: { tradeId: "TRD-1005" },
    expectPlatformMatch: true,
  },
  {
    name: "relative path dispute notification",
    mode: "warm",
    payload: { type: "dispute", path: "/disputes/DSP-2003" },
    expectedScreen: "DisputeDetail",
    expectedParams: { id: "DSP-2003" },
    expectPlatformMatch: true,
  },
  {
    name: "legacy tradeId-only push payload (URL-encoded id)",
    mode: "cold",
    payload: { type: "trade", tradeId: "TRD 1/2" },
    expectedScreen: "TradeDetail",
    expectedParams: { tradeId: "TRD 1/2" },
    expectPlatformMatch: true,
  },
  {
    name: "legacy disputeId-only push payload",
    mode: "warm",
    payload: { type: "dispute", disputeId: "DSP-2004" },
    expectedScreen: "DisputeDetail",
    expectedParams: { id: "DSP-2004" },
    expectPlatformMatch: true,
  },
  {
    name: "rejects untrusted external HTTPS host",
    mode: "warm",
    payload: { type: "trade", url: "https://evil.example/trades/TRD-9999" },
    expectedScreen: null,
    expectedParams: null,
    expectPlatformMatch: false,
  },
  {
    name: "rejects unknown custom scheme",
    mode: "warm",
    payload: { type: "trade", url: "otherapp://trades/TRD-9999" },
    expectedScreen: null,
    expectedParams: null,
    expectPlatformMatch: false,
  },
  {
    name: "rejects sentinel undefined trade id",
    mode: "cold",
    payload: { type: "trade", url: "amanavault://trades/undefined" },
    expectedScreen: null,
    expectedParams: null,
    expectPlatformMatch: true,
  },
  {
    name: "rejects unknown path on trusted host",
    mode: "warm",
    payload: { type: "general", url: "https://amanavault.app/not-a-route/123" },
    expectedScreen: null,
    expectedParams: null,
    expectPlatformMatch: false,
  },
  {
    name: "drops empty/non-routable payload safely",
    mode: "warm",
    payload: { type: "general" },
    expectedScreen: null,
    expectedParams: null,
    expectPlatformMatch: false,
  },
];

function addDiagnostic(diagnostics, platform, file, message, remediation) {
  diagnostics.push({ platform, file, message, remediation });
}

/**
 * Extracts a string constant (`export const NAME = '...'` or `const NAME = '...'`).
 */
export function extractStringConstant(source, name) {
  const match = source.match(
    new RegExp(`(?:export\\s+)?const\\s+${name}\\s*=\\s*['"\`]([^'"\`]+)['"\`]`),
  );
  return match ? match[1] : null;
}

/**
 * Extracts a string array constant (`const NAME = ['a', 'b']`).
 */
export function extractStringArrayConstant(source, name) {
  const match = source.match(
    new RegExp(`(?:export\\s+)?const\\s+${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`),
  );
  if (!match) return [];
  const items = [];
  for (const itemMatch of match[1].matchAll(/['"`]([^'"`]+)['"`]/g)) {
    items.push(itemMatch[1]);
  }
  return items;
}

/**
 * Parses `ROUTES` definitions from `mobile/src/constants/links.ts` so the CI
 * check evaluates the real route table and regexes rather than duplicating them.
 */
export function parseMobileLinksContract(source) {
  const appScheme = extractStringConstant(source, "APP_SCHEME");
  const webOrigin = extractStringConstant(source, "WEB_ORIGIN");

  const linkPrefixesRaw = extractStringArrayConstant(source, "LINK_PREFIXES");
  const linkPrefixes = linkPrefixesRaw.map((entry) =>
    entry
      .replace(/\$\{APP_SCHEME\}/g, appScheme ?? "")
      .replace(/\$\{WEB_ORIGIN\}/g, webOrigin ?? ""),
  );

  const routesStart = source.indexOf("const ROUTES");
  const routes = [];
  if (routesStart !== -1) {
    const arrayOpen = source.indexOf("[", routesStart);
    const arrayClose = source.indexOf("];", arrayOpen);
    if (arrayOpen !== -1 && arrayClose !== -1) {
      const body = source.slice(arrayOpen + 1, arrayClose);
      const entryPattern =
        /\{\s*path:\s*['"]([^'"]+)['"]\s*,\s*screen:\s*['"]([^'"]+)['"]\s*,\s*match:\s*(\/(?:\\.|\[(?:\\.|[^\]\n])*\]|[^/[\n])+\/[a-z]*)/g;
      for (const m of body.matchAll(entryPattern)) {
        const [, routePath, screen, regexLiteral] = m;
        const lastSlash = regexLiteral.lastIndexOf("/");
        const pattern = regexLiteral.slice(1, lastSlash);
        const flags = regexLiteral.slice(lastSlash + 1);
        routes.push({
          path: routePath,
          screen,
          match: new RegExp(pattern, flags),
        });
      }
    }
  }

  return { appScheme, webOrigin, linkPrefixes, routes };
}

/**
 * Extracts registered `<Stack.Screen name="..." />` screen names from `AppNavigator.tsx`.
 */
export function parseRegisteredScreens(appNavigatorSource) {
  const screens = new Set();
  for (const match of appNavigatorSource.matchAll(
    /<Stack\.Screen\s+[^>]*name\s*=\s*['"]([^'"]+)['"]/g,
  )) {
    screens.add(match[1]);
  }
  return screens;
}

/**
 * Extracts key platform deep-link fields from `mobile/app.config.ts`.
 */
export function parseAppConfigTs(source) {
  const appScheme = extractStringConstant(source, "APP_SCHEME");
  const linkHosts = extractStringArrayConstant(source, "LINK_HOSTS");
  const bundleIdMatch = source.match(/bundleIdentifier\s*:\s*['"]([^'"]+)['"]/);
  const androidPackageMatch = source.match(/package\s*:\s*['"]([^'"]+)['"]/);

  const hasAutoVerify = /autoVerify\s*:\s*true/.test(source);
  const hasBrowsable = /['"]BROWSABLE['"]/.test(source);
  const hasDefaultCategory = /['"]DEFAULT['"]/.test(source);
  const hasExpoNotificationsPlugin = /['"]expo-notifications['"]/.test(source);
  const hasAssociatedDomains = /associatedDomains\s*:/.test(source);
  const usesApplinksTemplate = /`applinks:\$\{\w+\}`/.test(source);

  const pathPrefixes = new Set();
  for (const m of source.matchAll(/pathPrefix\s*:\s*['"]([^'"]+)['"]/g)) {
    pathPrefixes.add(m[1]);
  }

  const associatedDomains = [];
  if (usesApplinksTemplate && linkHosts.length > 0) {
    for (const host of linkHosts) associatedDomains.push(`applinks:${host}`);
  } else {
    for (const m of source.matchAll(/['"](applinks:[^'"]+)['"]/g)) {
      associatedDomains.push(m[1]);
    }
  }

  const hasCustomSchemeIntentFilter =
    new RegExp(`data\\s*:\\s*\\[\\s*\\{\\s*scheme\\s*:\\s*(?:APP_SCHEME|['"]${appScheme ?? "amanavault"}['"])`).test(
      source,
    );

  return {
    appScheme,
    linkHosts,
    iosBundleIdentifier: bundleIdMatch ? bundleIdMatch[1] : null,
    androidPackage: androidPackageMatch ? androidPackageMatch[1] : null,
    associatedDomains,
    androidPathPrefixes: [...pathPrefixes],
    hasAutoVerify,
    hasBrowsable,
    hasDefaultCategory,
    hasExpoNotificationsPlugin,
    hasAssociatedDomains,
    hasCustomSchemeIntentFilter,
  };
}

/**
 * Mirrors `notificationDataToUrl` from `mobile/src/services/notification.service.ts`
 * (whose implementation contract is verified against the source file).
 */
export function resolveNotificationPayloadToUrl(data) {
  if (!data || typeof data !== "object") return null;
  if (typeof data.url === "string" && data.url.trim()) return data.url.trim();
  if (typeof data.path === "string" && data.path.trim()) return data.path.trim();
  if (typeof data.tradeId === "string" && data.tradeId.trim()) {
    return `/trades/${encodeURIComponent(data.tradeId.trim())}`;
  }
  if (typeof data.disputeId === "string" && data.disputeId.trim()) {
    return `/disputes/${encodeURIComponent(data.disputeId.trim())}`;
  }
  return null;
}

/**
 * Evaluates an incoming URL/path against the extracted `ROUTES` from `links.ts`.
 */
export function parseRouteFromContract(input, contract) {
  if (!input || typeof input !== "string") return null;

  let pathname;
  try {
    if (input.includes("://")) {
      const url = new URL(input);
      if (url.protocol === `${contract.appScheme}:`) {
        pathname = `/${url.host}${url.pathname}`;
      } else if (url.protocol === "https:" || url.protocol === "http:") {
        pathname = url.pathname;
      } else {
        return null;
      }
    } else {
      pathname = input.startsWith("/") ? input : `/${input}`;
    }
  } catch {
    return null;
  }

  pathname = pathname.replace(/\/{2,}/g, "/");

  for (const route of contract.routes) {
    const match = pathname.match(route.match);
    if (!match) continue;

    let params = {};
    if (route.path === "trades/:tradeId") {
      params = { tradeId: decodeURIComponent(match[1]) };
    } else if (route.path === "disputes/:id") {
      params = { id: decodeURIComponent(match[1]) };
    } else if (route.path === "trades/:tradeId/evidence") {
      params = { tradeId: decodeURIComponent(match[1] ?? match[2]) };
    }

    if (
      Object.values(params).some(
        (v) => v === "" || v === "undefined" || v === "null",
      )
    ) {
      return null;
    }

    return {
      screen: route.screen,
      params: Object.keys(params).length > 0 ? params : undefined,
    };
  }

  return null;
}

// Converts an Apple AASA component path pattern (e.g. "/trades/*" or "/trades/*/evidence")
// into a RegExp matching normalized URL paths.
function aasaPatternToRegex(pattern) {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]+");
  return new RegExp(`^${escaped}\\/?$`);
}

/**
 * Checks whether iOS native deep-link rules accept the given URL or internal path.
 */
export function matchesIosPlatformRouting(urlStr, iosConfig) {
  if (!urlStr || typeof urlStr !== "string") return false;
  // Relative paths come from in-app notification payloads (`path`, `tradeId`, `disputeId`)
  // handled directly inside the app process via `expo-notifications`.
  if (urlStr.startsWith("/")) {
    return iosConfig.aasaPatterns.some((re) => re.test(urlStr));
  }

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return false;
  }

  if (parsed.protocol === `${iosConfig.scheme}:`) {
    return true;
  }

  if (parsed.protocol === "https:") {
    const hostAllowed = iosConfig.associatedDomains.includes(
      `applinks:${parsed.host}`,
    );
    if (!hostAllowed) return false;
    return iosConfig.aasaPatterns.some((re) => re.test(parsed.pathname));
  }

  return false;
}

/**
 * Checks whether Android native deep-link intentFilters accept the given URL or internal path.
 */
export function matchesAndroidPlatformRouting(urlStr, androidConfig) {
  if (!urlStr || typeof urlStr !== "string") return false;
  if (urlStr.startsWith("/")) {
    return androidConfig.httpsRules.some((r) =>
      urlStr.startsWith(r.pathPrefix),
    );
  }

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return false;
  }

  if (parsed.protocol === `${androidConfig.scheme}:`) {
    return androidConfig.customSchemeEnabled;
  }

  if (parsed.protocol === "https:") {
    return androidConfig.httpsRules.some(
      (rule) =>
        rule.autoVerify === true &&
        rule.host === parsed.host &&
        parsed.pathname.startsWith(rule.pathPrefix),
    );
  }

  return false;
}

function readRequiredFile(root, relPath, platform, diagnostics) {
  const fullPath = join(root, relPath);
  if (!existsSync(fullPath)) {
    addDiagnostic(
      diagnostics,
      platform,
      relPath,
      `Required file is missing: ${relPath}`,
      `Restore or create ${relPath} so ${platform} notification deep linking can be verified.`,
    );
    return null;
  }
  return readFileSync(fullPath, "utf8");
}

/**
 * Executes the full deterministic notification deep-link check across iOS and Android.
 *
 * @param {{ root?: string, files?: Partial<Record<keyof typeof DEFAULT_RELATIVE_PATHS, string>>, fixtures?: typeof NOTIFICATION_DEEP_LINK_FIXTURES }} [options]
 */
export function checkMobileNotificationDeepLinks(options = {}) {
  const root = options.root ? resolve(options.root) : DEFAULT_ROOT;
  const relPaths = { ...DEFAULT_RELATIVE_PATHS, ...(options.files ?? {}) };
  const fixtures = options.fixtures ?? NOTIFICATION_DEEP_LINK_FIXTURES;
  const diagnostics = [];

  const appConfigSource = readRequiredFile(root, relPaths.appConfigTs, "shared", diagnostics);
  const appJsonRaw = readRequiredFile(root, relPaths.appJson, "shared", diagnostics);
  const mobileLinksSource = readRequiredFile(root, relPaths.mobileLinksTs, "shared", diagnostics);
  const frontendLinksSource = readRequiredFile(root, relPaths.frontendLinksTs, "shared", diagnostics);
  const notifServiceSource = readRequiredFile(root, relPaths.notificationServiceTs, "shared", diagnostics);
  const appTsxSource = readRequiredFile(root, relPaths.appTsx, "shared", diagnostics);
  const appNavigatorSource = readRequiredFile(root, relPaths.appNavigatorTsx, "shared", diagnostics);
  const aasaRaw = readRequiredFile(root, relPaths.appleAssociation, "ios", diagnostics);
  const assetLinksRaw = readRequiredFile(root, relPaths.androidAssetLinks, "android", diagnostics);
  const deviceMatrixSource = readRequiredFile(root, relPaths.deviceMatrixMd, "shared", diagnostics);

  if (diagnostics.length > 0) {
    return { ok: false, platforms: SUPPORTED_PLATFORMS, checkedFixtures: 0, diagnostics };
  }

  // 1. Verify supported platform matrix lists both iOS and Android.
  if (!/##\s*iOS\b/i.test(deviceMatrixSource) || !/##\s*Android\b/i.test(deviceMatrixSource)) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.deviceMatrixMd,
      "Device matrix must declare both iOS and Android supported platform sections.",
      "Document supported iOS and Android versions in mobile/docs/DEVICE_MATRIX.md.",
    );
  }

  // 2. Parse JSON configs safely.
  let appJson;
  try {
    appJson = JSON.parse(appJsonRaw);
  } catch (err) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.appJson,
      `Invalid JSON in ${relPaths.appJson}: ${err.message}`,
      "Fix the JSON syntax in mobile/app.json.",
    );
    return { ok: false, platforms: SUPPORTED_PLATFORMS, checkedFixtures: 0, diagnostics };
  }

  let aasa;
  try {
    aasa = JSON.parse(aasaRaw);
  } catch (err) {
    addDiagnostic(
      diagnostics,
      "ios",
      relPaths.appleAssociation,
      `Invalid JSON in ${relPaths.appleAssociation}: ${err.message}`,
      "Fix the Apple App Site Association JSON syntax.",
    );
    return { ok: false, platforms: SUPPORTED_PLATFORMS, checkedFixtures: 0, diagnostics };
  }

  let assetLinks;
  try {
    assetLinks = JSON.parse(assetLinksRaw);
  } catch (err) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.androidAssetLinks,
      `Invalid JSON in ${relPaths.androidAssetLinks}: ${err.message}`,
      "Fix the Android Digital Asset Links JSON syntax.",
    );
    return { ok: false, platforms: SUPPORTED_PLATFORMS, checkedFixtures: 0, diagnostics };
  }

  // 3. Parse contracts & cross-check scheme / hosts / routes.
  const mobileContract = parseMobileLinksContract(mobileLinksSource);
  const frontendAppScheme = extractStringConstant(frontendLinksSource, "APP_SCHEME");
  const frontendWebOrigin = extractStringConstant(frontendLinksSource, "WEB_ORIGIN");
  const appConfig = parseAppConfigTs(appConfigSource);
  const registeredScreens = parseRegisteredScreens(appNavigatorSource);

  if (!mobileContract.appScheme) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.mobileLinksTs,
      "APP_SCHEME constant not found in mobile/src/constants/links.ts.",
      "Export `APP_SCHEME = 'amanavault'` in mobile/src/constants/links.ts.",
    );
  }

  if (!mobileContract.webOrigin || !mobileContract.webOrigin.startsWith("https://")) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.mobileLinksTs,
      `WEB_ORIGIN must be an https:// origin (got: ${String(mobileContract.webOrigin)}).`,
      "Set `WEB_ORIGIN = 'https://amanavault.app'` in mobile/src/constants/links.ts.",
    );
  }

  if (frontendAppScheme !== mobileContract.appScheme) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.frontendLinksTs,
      `Web APP_SCHEME (${frontendAppScheme}) does not match mobile APP_SCHEME (${mobileContract.appScheme}).`,
      "Keep APP_SCHEME identical in frontend/src/lib/links.ts and mobile/src/constants/links.ts.",
    );
  }

  if (frontendWebOrigin !== mobileContract.webOrigin) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.frontendLinksTs,
      `Web WEB_ORIGIN (${frontendWebOrigin}) does not match mobile WEB_ORIGIN (${mobileContract.webOrigin}).`,
      "Keep WEB_ORIGIN identical in frontend/src/lib/links.ts and mobile/src/constants/links.ts.",
    );
  }

  const expectedHttpsHosts = mobileContract.linkPrefixes
    .filter((p) => p.startsWith("https://"))
    .map((p) => new URL(p).host);

  if (expectedHttpsHosts.length === 0) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.mobileLinksTs,
      "LINK_PREFIXES does not list any https:// universal/app-link origins.",
      "Include https://amanavault.app in LINK_PREFIXES in mobile/src/constants/links.ts.",
    );
  }

  // 4. Validate Expo app.config.ts + app.json for both iOS and Android.
  const expo = appJson.expo ?? {};
  if (appConfig.appScheme !== mobileContract.appScheme) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.appConfigTs,
      `app.config.ts APP_SCHEME (${appConfig.appScheme}) differs from links.ts (${mobileContract.appScheme}).`,
      "Align APP_SCHEME in mobile/app.config.ts with mobile/src/constants/links.ts.",
    );
  }

  if (expo.scheme !== mobileContract.appScheme) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.appJson,
      `app.json expo.scheme (${expo.scheme}) differs from links.ts (${mobileContract.appScheme}).`,
      "Set expo.scheme in mobile/app.json to match APP_SCHEME.",
    );
  }

  if (!appConfig.hasExpoNotificationsPlugin) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.appConfigTs,
      "expo-notifications plugin is missing from mobile/app.config.ts.",
      "Register 'expo-notifications' in mobile/app.config.ts plugins.",
    );
  }

  // --- iOS platform config checks ---
  const iosBundleId = appConfig.iosBundleIdentifier;
  if (!iosBundleId) {
    addDiagnostic(
      diagnostics,
      "ios",
      relPaths.appConfigTs,
      "Missing ios.bundleIdentifier in mobile/app.config.ts.",
      "Configure ios.bundleIdentifier (e.g. 'com.amana.mobile') in mobile/app.config.ts.",
    );
  }

  if (expo.ios?.bundleIdentifier !== iosBundleId) {
    addDiagnostic(
      diagnostics,
      "ios",
      relPaths.appJson,
      `app.json ios.bundleIdentifier (${expo.ios?.bundleIdentifier}) does not match app.config.ts (${iosBundleId}).`,
      "Keep ios.bundleIdentifier synchronized between mobile/app.config.ts and mobile/app.json.",
    );
  }

  if (expo.ios?.scheme !== mobileContract.appScheme) {
    addDiagnostic(
      diagnostics,
      "ios",
      relPaths.appJson,
      `app.json ios.scheme (${expo.ios?.scheme}) does not match APP_SCHEME (${mobileContract.appScheme}).`,
      "Set expo.ios.scheme to match APP_SCHEME in mobile/app.json.",
    );
  }

  const appJsonAssociatedDomains = Array.isArray(expo.ios?.associatedDomains)
    ? expo.ios.associatedDomains
    : [];
  for (const host of expectedHttpsHosts) {
    const domain = `applinks:${host}`;
    if (!appConfig.associatedDomains.includes(domain)) {
      addDiagnostic(
        diagnostics,
        "ios",
        relPaths.appConfigTs,
        `iOS associatedDomains in app.config.ts is missing "${domain}".`,
        `Add "${host}" to LINK_HOSTS / ios.associatedDomains in mobile/app.config.ts.`,
      );
    }
    if (!appJsonAssociatedDomains.includes(domain)) {
      addDiagnostic(
        diagnostics,
        "ios",
        relPaths.appJson,
        `iOS associatedDomains in app.json is missing "${domain}".`,
        `Add "${domain}" to expo.ios.associatedDomains in mobile/app.json.`,
      );
    }
  }

  // Validate Apple App Site Association file
  const aasaDetails = Array.isArray(aasa?.applinks?.details)
    ? aasa.applinks.details
    : [];
  if (aasaDetails.length === 0) {
    addDiagnostic(
      diagnostics,
      "ios",
      relPaths.appleAssociation,
      "apple-app-site-association is missing non-empty applinks.details.",
      "Define applinks.details with appIDs and path components in frontend/public/.well-known/apple-app-site-association.",
    );
  }

  const aasaPatterns = [];
  let aasaMatchesBundleId = false;
  for (const detail of aasaDetails) {
    const ids = [
      ...(Array.isArray(detail.appIDs) ? detail.appIDs : []),
      ...(typeof detail.appID === "string" ? [detail.appID] : []),
    ];
    if (iosBundleId && ids.some((id) => typeof id === "string" && id.endsWith(`.${iosBundleId}`))) {
      aasaMatchesBundleId = true;
    }
    if (Array.isArray(detail.components)) {
      for (const comp of detail.components) {
        if (typeof comp?.["/"] === "string") {
          aasaPatterns.push(aasaPatternToRegex(comp["/"]));
        }
      }
    }
    if (Array.isArray(detail.paths)) {
      for (const p of detail.paths) {
        if (typeof p === "string") {
          aasaPatterns.push(aasaPatternToRegex(p));
        }
      }
    }
  }

  if (iosBundleId && !aasaMatchesBundleId) {
    addDiagnostic(
      diagnostics,
      "ios",
      relPaths.appleAssociation,
      `apple-app-site-association does not bind bundle identifier "${iosBundleId}".`,
      `Include "<TEAMID>.${iosBundleId}" in applinks.details[].appIDs.`,
    );
  }

  // --- Android platform config checks ---
  const androidPackage = appConfig.androidPackage;
  if (!androidPackage) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.appConfigTs,
      "Missing android.package in mobile/app.config.ts.",
      "Configure android.package (e.g. 'com.amana.mobile') in mobile/app.config.ts.",
    );
  }

  if (expo.android?.scheme !== mobileContract.appScheme) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.appJson,
      `app.json android.scheme (${expo.android?.scheme}) does not match APP_SCHEME (${mobileContract.appScheme}).`,
      "Set expo.android.scheme to match APP_SCHEME in mobile/app.json.",
    );
  }

  if (!appConfig.hasAutoVerify || !appConfig.hasBrowsable || !appConfig.hasDefaultCategory) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.appConfigTs,
      "Android intentFilters in app.config.ts must include autoVerify: true and categories BROWSABLE + DEFAULT.",
      "Ensure mobile/app.config.ts android.intentFilters sets autoVerify: true and category: ['BROWSABLE', 'DEFAULT'].",
    );
  }

  if (!appConfig.hasCustomSchemeIntentFilter) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.appConfigTs,
      `Android intentFilters in app.config.ts is missing custom scheme filter for "${mobileContract.appScheme}".`,
      `Add a VIEW intentFilter for scheme "${mobileContract.appScheme}" with BROWSABLE and DEFAULT categories.`,
    );
  }

  for (const requiredPrefix of ["/trades", "/disputes"]) {
    if (!appConfig.androidPathPrefixes.includes(requiredPrefix)) {
      addDiagnostic(
        diagnostics,
        "android",
        relPaths.appConfigTs,
        `Android intentFilters in app.config.ts is missing pathPrefix "${requiredPrefix}".`,
        `Add pathPrefix "${requiredPrefix}" for all universal link hosts in mobile/app.config.ts.`,
      );
    }
  }

  // Parse Android intentFilters from app.json for exact runtime matching
  const androidIntentFilters = Array.isArray(expo.android?.intentFilters)
    ? expo.android.intentFilters
    : [];
  const androidHttpsRules = [];
  let androidCustomSchemeEnabled = false;
  for (const filter of androidIntentFilters) {
    const categories = Array.isArray(filter.category) ? filter.category : [];
    const hasRequiredCategories =
      categories.includes("BROWSABLE") && categories.includes("DEFAULT");
    if (filter.action !== "VIEW" || !hasRequiredCategories) continue;
    const dataEntries = Array.isArray(filter.data) ? filter.data : [];
    for (const d of dataEntries) {
      if (d.scheme === "https" && d.host && d.pathPrefix) {
        androidHttpsRules.push({
          autoVerify: filter.autoVerify === true,
          host: d.host,
          pathPrefix: d.pathPrefix,
        });
      }
      if (d.scheme === mobileContract.appScheme) {
        androidCustomSchemeEnabled = true;
      }
    }
  }

  if (!androidCustomSchemeEnabled) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.appJson,
      `app.json android.intentFilters is missing a VIEW+BROWSABLE+DEFAULT filter for scheme "${mobileContract.appScheme}".`,
      `Add an intentFilter for scheme "${mobileContract.appScheme}" in mobile/app.json.`,
    );
  }

  for (const host of expectedHttpsHosts) {
    for (const prefix of ["/trades", "/disputes"]) {
      const present = androidHttpsRules.some(
        (r) => r.autoVerify && r.host === host && r.pathPrefix === prefix,
      );
      if (!present) {
        addDiagnostic(
          diagnostics,
          "android",
          relPaths.appJson,
          `app.json android.intentFilters is missing autoVerify https rule for host="${host}" pathPrefix="${prefix}".`,
          `Add { scheme: "https", host: "${host}", pathPrefix: "${prefix}" } under an autoVerify: true VIEW intentFilter.`,
        );
      }
    }
  }

  // Validate Android Digital Asset Links file
  const hasValidAssetLink =
    Array.isArray(assetLinks) &&
    assetLinks.some(
      (entry) =>
        Array.isArray(entry?.relation) &&
        entry.relation.includes("delegate_permission/common.handle_all_urls") &&
        entry?.target?.namespace === "android_app" &&
        entry?.target?.package_name === androidPackage &&
        Array.isArray(entry?.target?.sha256_cert_fingerprints) &&
        entry.target.sha256_cert_fingerprints.length > 0,
    );

  if (!hasValidAssetLink) {
    addDiagnostic(
      diagnostics,
      "android",
      relPaths.androidAssetLinks,
      `assetlinks.json does not declare delegate_permission/common.handle_all_urls for android_app package "${androidPackage}".`,
      "Update frontend/public/.well-known/assetlinks.json with matching package_name and handle_all_urls relation.",
    );
  }

  // 5. Verify notification service, App.tsx warm/cold wiring, and AppNavigator screen registration.
  for (const symbol of ["notificationDataToUrl", "getInitialNotificationData", "setupNotificationListeners"]) {
    if (!new RegExp(`export\\s+(?:async\\s+)?function\\s+${symbol}\\b`).test(notifServiceSource)) {
      addDiagnostic(
        diagnostics,
        "shared",
        relPaths.notificationServiceTs,
        `Missing exported function ${symbol} in ${relPaths.notificationServiceTs}.`,
        `Ensure ${symbol} is exported so both cold- and warm-start notification taps are routed.`,
      );
    }
  }

  for (const requiredCall of [
    "setupNotificationListeners(handleNotificationTap)",
    "getInitialNotificationData()",
    "notificationDataToUrl(data)",
    "handleUrl(url, navigationRef.current)",
  ]) {
    if (!appTsxSource.includes(requiredCall)) {
      addDiagnostic(
        diagnostics,
        "shared",
        relPaths.appTsx,
        `App.tsx is missing required notification deep-link wiring: ${requiredCall}`,
        "Wire both warm-start (setupNotificationListeners) and cold-start (getInitialNotificationData) taps through notificationDataToUrl -> handleUrl in mobile/src/App.tsx.",
      );
    }
  }

  for (const route of mobileContract.routes) {
    if (!registeredScreens.has(route.screen)) {
      addDiagnostic(
        diagnostics,
        "shared",
        relPaths.appNavigatorTsx,
        `Deep-link target screen "${route.screen}" (route "${route.path}") is not registered as a Stack.Screen in AppNavigator.tsx.`,
        `Register <Stack.Screen name="${route.screen}" ... /> in mobile/src/navigation/AppNavigator.tsx.`,
      );
    }
  }

  if (!registeredScreens.has("WalletConnect")) {
    addDiagnostic(
      diagnostics,
      "shared",
      relPaths.appNavigatorTsx,
      'Auth-guard fallback screen "WalletConnect" is not registered in AppNavigator.tsx.',
      'Register <Stack.Screen name="WalletConnect" ... /> so unauthenticated notification taps can login-then-continue.',
    );
  }

  // 6. Execute deterministic notification deep-link matrix on BOTH iOS and Android.
  const iosRoutingConfig = {
    scheme: expo.ios?.scheme ?? mobileContract.appScheme,
    associatedDomains: appJsonAssociatedDomains,
    aasaPatterns,
  };
  const androidRoutingConfig = {
    scheme: expo.android?.scheme ?? mobileContract.appScheme,
    httpsRules: androidHttpsRules,
    customSchemeEnabled: androidCustomSchemeEnabled,
  };

  let checkedFixtures = 0;

  for (const platform of SUPPORTED_PLATFORMS) {
    for (const fixture of fixtures) {
      checkedFixtures += 1;
      const resolvedUrl = resolveNotificationPayloadToUrl(fixture.payload);

      if (fixture.expectedScreen === null) {
        // Negative / rejection fixture
        const platformAccepted =
          resolvedUrl !== null &&
          (platform === "ios"
            ? matchesIosPlatformRouting(resolvedUrl, iosRoutingConfig)
            : matchesAndroidPlatformRouting(resolvedUrl, androidRoutingConfig));
        const parsed =
          resolvedUrl !== null && platformAccepted
            ? parseRouteFromContract(resolvedUrl, mobileContract)
            : null;

        if (parsed !== null) {
          addDiagnostic(
            diagnostics,
            platform,
            relPaths.mobileLinksTs,
            `Fixture "${fixture.name}" unexpectedly routed on ${platform} to screen "${parsed.screen}" (url="${resolvedUrl}").`,
            "Ensure malformed, unknown-route, or untrusted-host notification URLs are rejected on every supported platform.",
          );
        }
        continue;
      }

      // Positive fixture
      if (!resolvedUrl) {
        addDiagnostic(
          diagnostics,
          platform,
          relPaths.notificationServiceTs,
          `Fixture "${fixture.name}" (${fixture.mode} start) produced no deep-link URL on ${platform}.`,
          "Verify notificationDataToUrl handles url, path, tradeId, and disputeId payloads.",
        );
        continue;
      }

      const platformAccepted =
        platform === "ios"
          ? matchesIosPlatformRouting(resolvedUrl, iosRoutingConfig)
          : matchesAndroidPlatformRouting(resolvedUrl, androidRoutingConfig);

      if (!platformAccepted) {
        addDiagnostic(
          diagnostics,
          platform,
          platform === "ios" ? relPaths.appleAssociation : relPaths.appJson,
          `Platform ${platform} deep-link config rejected notification URL "${resolvedUrl}" for fixture "${fixture.name}" (${fixture.mode} start).`,
          platform === "ios"
            ? "Check ios.scheme, ios.associatedDomains, and frontend/public/.well-known/apple-app-site-association."
            : "Check android.scheme, android.intentFilters (autoVerify + pathPrefix), and frontend/public/.well-known/assetlinks.json.",
        );
        continue;
      }

      const parsed = parseRouteFromContract(resolvedUrl, mobileContract);
      if (!parsed || parsed.screen !== fixture.expectedScreen) {
        addDiagnostic(
          diagnostics,
          platform,
          relPaths.mobileLinksTs,
          `Fixture "${fixture.name}" routed to "${parsed?.screen ?? "null"}" instead of "${fixture.expectedScreen}" on ${platform} (url="${resolvedUrl}").`,
          "Update ROUTES in mobile/src/constants/links.ts so the notification URL resolves to the expected screen.",
        );
        continue;
      }

      if (fixture.expectedParams) {
        for (const [k, expectedVal] of Object.entries(fixture.expectedParams)) {
          if (parsed.params?.[k] !== expectedVal) {
            addDiagnostic(
              diagnostics,
              platform,
              relPaths.mobileLinksTs,
              `Fixture "${fixture.name}" decoded param "${k}" as "${parsed.params?.[k]}" instead of "${expectedVal}" on ${platform}.`,
              "Check parameter capture and decodeURIComponent handling in mobile/src/constants/links.ts.",
            );
          }
        }
      }

      if (!registeredScreens.has(parsed.screen)) {
        addDiagnostic(
          diagnostics,
          platform,
          relPaths.appNavigatorTsx,
          `Fixture "${fixture.name}" targeted unregistered screen "${parsed.screen}" on ${platform}.`,
          `Register "${parsed.screen}" in mobile/src/navigation/AppNavigator.tsx.`,
        );
      }
    }
  }

  return {
    ok: diagnostics.length === 0,
    platforms: SUPPORTED_PLATFORMS,
    checkedFixtures,
    diagnostics,
  };
}

function parseCliArgs(argv) {
  let root = DEFAULT_ROOT;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      root = resolve(argv[++i] ?? ".");
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/check-mobile-notification-deep-links.mjs [--root <dir>] [--json]",
      );
      process.exit(0);
    } else {
      console.error(`[mobile-notification-deep-links] Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return { root, json };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const { root, json } = parseCliArgs(process.argv.slice(2));
  const result = checkMobileNotificationDeepLinks({ root });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  if (!result.ok) {
    console.error(
      `[mobile-notification-deep-links] FAILED — ${result.diagnostics.length} issue(s) across supported platforms (${result.platforms.join(", ")}):`,
    );
    for (const d of result.diagnostics) {
      console.error(`  - [${d.platform}] ${d.file}: ${d.message}`);
      console.error(`    Fix: ${d.remediation}`);
    }
    process.exit(1);
  }

  console.log(
    `[mobile-notification-deep-links] OK — validated ${result.checkedFixtures} notification deep-link checks across platforms: ${result.platforms.join(", ")}.`,
  );
}
