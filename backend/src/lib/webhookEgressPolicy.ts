import { isIP } from "node:net";
import { env } from "../config/env";
import { isPrivateOrInternalIp, stripIpBracketsAndZone } from "./networkSafety";

/**
 * Outbound webhook egress policy (issue #813).
 *
 * Webhook targets are user-controlled URLs that the backend makes requests to,
 * which makes them an SSRF and data-exfiltration boundary. Validation is
 * fail-closed: a destination is accepted only when it is an HTTPS URL with a
 * public hostname and the host is on the operator-configured allowlist
 * (`WEBHOOK_EGRESS_ALLOWLIST`). No allowlist configured means no destination
 * is approved.
 */

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain"];

export type WebhookDestinationFailure =
  | "invalid_url"
  | "unsupported_scheme"
  | "embedded_credentials"
  | "unsupported_port"
  | "blocked_host"
  | "private_address"
  | "not_allowlisted";

export type WebhookDestinationDecision =
  | { allowed: true; url: string; hostname: string }
  | { allowed: false; reason: WebhookDestinationFailure };

function normalizeHostname(rawHost: string): string {
  return stripIpBracketsAndZone(rawHost).replace(/\.+$/, "");
}

function parseAllowlist(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase().replace(/\.+$/, ""))
    .filter(Boolean);
}

function hostMatchesAllowlist(hostname: string, allowlist: string[]): boolean {
  for (const entry of allowlist) {
    if (entry.startsWith("*.")) {
      const suffix = entry.slice(1); // ".example.com"
      if (hostname.endsWith(suffix) && hostname.length > suffix.length) return true;
      continue;
    }
    if (entry.startsWith(".")) {
      // ".example.com" matches subdomains only.
      if (hostname.endsWith(entry) && hostname.length > entry.length) return true;
      continue;
    }
    if (hostname === entry) return true;
  }
  return false;
}

export function getWebhookEgressAllowlist(): string[] {
  const raw =
    process.env.WEBHOOK_EGRESS_ALLOWLIST ?? (env as { WEBHOOK_EGRESS_ALLOWLIST?: string }).WEBHOOK_EGRESS_ALLOWLIST;
  return parseAllowlist(raw);
}

/**
 * Validate a webhook destination against the approved egress policy.
 * Returns a decision rather than throwing so callers can fail closed and log a
 * bounded reason without echoing the URL (which may contain secrets).
 */
export function validateWebhookDestination(
  rawUrl: string,
  options: { allowlist?: string[] } = {},
): WebhookDestinationDecision {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    return { allowed: false, reason: "invalid_url" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { allowed: false, reason: "invalid_url" };
  }

  if (parsed.protocol !== "https:") {
    return { allowed: false, reason: "unsupported_scheme" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { allowed: false, reason: "embedded_credentials" };
  }
  // Only default HTTPS port; arbitrary ports widen internal-network reachability.
  if (parsed.port !== "" && parsed.port !== "443") {
    return { allowed: false, reason: "unsupported_port" };
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) {
    return { allowed: false, reason: "blocked_host" };
  }

  if (isIP(hostname) !== 0) {
    if (isPrivateOrInternalIp(hostname)) {
      return { allowed: false, reason: "private_address" };
    }
  } else {
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix)) ||
      !hostname.includes(".")
    ) {
      return { allowed: false, reason: "blocked_host" };
    }
  }

  const allowlist = options.allowlist ?? getWebhookEgressAllowlist();
  if (allowlist.length === 0 || !hostMatchesAllowlist(hostname, allowlist)) {
    return { allowed: false, reason: "not_allowlisted" };
  }

  return { allowed: true, url: parsed.toString(), hostname };
}

/** Safe host-only label for logs; never includes path, query or credentials. */
export function webhookLogHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return "invalid";
  }
}
