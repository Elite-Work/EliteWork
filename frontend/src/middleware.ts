import { NextRequest, NextResponse } from "next/server";
import { getApiBaseUrl, getStellarRpcUrl } from "@/lib/api/env";

/**
 * Per-request CSP nonce + security headers.
 *
 * Addresses issues #202 and #814. A fresh cryptographically random nonce is
 * generated for every request and forwarded to the app via the `x-nonce`
 * request header so Server Components can attach it to any inline
 * `<script>` tags. Next.js also reads the request CSP header and applies the
 * nonce to the scripts/styles it injects for the app router.
 *
 * The policy is ENFORCED by default (fail-closed). Report-only mode is an
 * explicit, temporary break-glass opt-in: set `CSP_REPORT_ONLY=true`. Setting
 * the legacy `CSP_ENFORCE=false` does NOT downgrade the policy.
 *
 * Wallet-frame exemption process: third-party wallet UIs that must be
 * embedded in an iframe (e.g. a hosted signing widget) should be added to
 * the `frame-src` allowlist via WALLET_FRAME_ALLOWLIST (comma separated
 * origins) rather than relaxing the policy ad-hoc. Invalid entries are
 * ignored (fail-closed) and require security sign-off before merging.
 */

const ALLOWED_FRAME_PROTOCOLS = new Set(["https:", "http:"]);

function toAllowedOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*" || trimmed === "'self'") {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_FRAME_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return null;
    }
    // Only accept a bare origin; paths, queries, and fragments are rejected
    // so an allowlist entry cannot smuggle wildcard-like matching.
    if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
      return null;
    }
    if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildConnectSrc(): string {
  const origins = new Set<string>(["'self'"]);
  for (const raw of [getApiBaseUrl(), getStellarRpcUrl()]) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      if (parsed.username !== "" || parsed.password !== "") continue;
      origins.add(parsed.origin);
    } catch {
      // ignore unparsable/relative values (fail closed: they are not added)
    }
  }
  // WebSocket upgrades share the same origins as their HTTP counterparts.
  for (const origin of Array.from(origins)) {
    if (origin.startsWith("https://")) origins.add(`wss://${origin.slice("https://".length)}`);
    if (origin.startsWith("http://")) origins.add(`ws://${origin.slice("http://".length)}`);
  }
  return Array.from(origins).join(" ");
}

export function buildFrameSrc(): string {
  const allowlist = (process.env.WALLET_FRAME_ALLOWLIST ?? "")
    .split(",")
    .map(toAllowedOrigin)
    .filter((origin): origin is string => origin !== null);
  return Array.from(new Set(["'self'", ...allowlist])).join(" ");
}

export function buildCsp(nonce: string): string {
  const directives: Record<string, string> = {
    "default-src": "'self'",
    // No broad `https:` source: only self-hosted, nonce-bearing scripts and
    // scripts they explicitly load through `strict-dynamic` may execute.
    "script-src": `'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "script-src-attr": "'none'",
    "style-src": "'self' 'unsafe-inline'",
    "img-src": "'self' data: blob:",
    "font-src": "'self'",
    "media-src": "'self' blob:",
    "connect-src": buildConnectSrc(),
    "frame-src": buildFrameSrc(),
    "worker-src": "'self'",
    "manifest-src": "'self'",
    "object-src": "'none'",
    "base-uri": "'self'",
    "form-action": "'self'",
    "frame-ancestors": "'none'",
    "upgrade-insecure-requests": "",
    "report-uri": "/api/csp-report",
  };

  return Object.entries(directives)
    .map(([key, value]) => (value ? `${key} ${value}` : key))
    .join("; ");
}

export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID().replace(/-/g, "")).toString("base64");
  const csp = buildCsp(nonce);
  const reportOnly =
    process.env.CSP_REPORT_ONLY === "true" && process.env.CSP_ENFORCE !== "true";
  const headerName = reportOnly
    ? "Content-Security-Policy-Report-Only"
    : "Content-Security-Policy";

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(headerName, csp);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  response.headers.set(headerName, csp);
  response.headers.set("x-nonce", nonce);

  // Defense-in-depth headers that pair naturally with the CSP policy.
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=()",
  );

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, manifest.json (metadata files)
     */
    "/((?!_next/static|_next/image|favicon.ico|manifest.json).*)",
  ],
};
