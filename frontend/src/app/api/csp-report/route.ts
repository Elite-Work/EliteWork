import { NextRequest, NextResponse } from "next/server";

/**
 * CSP violation telemetry endpoint (issues #202/#814).
 *
 * The browser POSTs a violation report here (either the legacy
 * `application/csp-report` shape from `report-uri`, or the newer Reporting
 * API `application/reports+json` shape) whenever a request violates the
 * Content-Security-Policy set in `src/middleware.ts`.
 *
 * Only a small allowlist of non-sensitive fields is logged. The raw policy
 * (which contains the per-request nonce), referrer, and script sample are
 * intentionally dropped, and URLs are reduced to origin + path with query
 * strings, fragments, and identifier-shaped path segments removed.
 */

const MAX_URI_LENGTH = 300;
const IDENTIFIER_SEGMENT =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[GS][A-Z2-7]{55}|[A-Za-z0-9_-]{20,})$/i;

function sanitizeUri(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  const value = raw.trim();
  if (value === "inline" || value === "eval" || value === "self" || value === "none") {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return parsed.protocol;
    }
    const safePath = parsed.pathname
      .split("/")
      .map((segment) => (IDENTIFIER_SEGMENT.test(segment) ? ":id" : segment))
      .join("/");
    return `${parsed.origin}${safePath}`.slice(0, MAX_URI_LENGTH);
  } catch {
    // Not a URL (for example "data:"). Keep only a short safe token.
    return /^[a-z][a-z0-9+.-]*:$/i.test(value) ? value : undefined;
  }
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.length > 0);
}

function sanitizeViolation(violation: Record<string, unknown>) {
  const directive =
    firstString(
      violation["effective-directive"],
      violation.effectiveDirective,
      violation["violated-directive"],
      violation.violatedDirective,
    ) ?? "unknown";
  const disposition = firstString(violation.disposition);
  const blocked = sanitizeUri(
    firstString(violation["blocked-uri"], violation.blockedURL, violation.blockedUri),
  );
  const document = sanitizeUri(
    firstString(violation["document-uri"], violation.documentURL, violation.documentUri),
  );
  const rawStatus = violation["status-code"] ?? violation.statusCode;
  const statusCode = typeof rawStatus === "number" ? rawStatus : undefined;

  return {
    directive: directive.slice(0, 100),
    ...(disposition ? { disposition: disposition.slice(0, 32) } : {}),
    ...(blocked ? { blocked } : {}),
    ...(document ? { document } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const reports = Array.isArray(body) ? body : [body];

    for (const report of reports) {
      if (report === null || typeof report !== "object") continue;
      const record = report as Record<string, unknown>;
      const nested = record["csp-report"] ?? record.body ?? record;
      if (nested === null || typeof nested !== "object") continue;
      const sanitized = sanitizeViolation(nested as Record<string, unknown>);
      // eslint-disable-next-line no-console -- intentional: this is the CSP violation sink
      console.warn("[csp-violation]", JSON.stringify(sanitized));
    }
  } catch {
    // Malformed report bodies should never fail the request; the browser
    // does not read the response, so just no-op.
  }

  return new NextResponse(null, { status: 204 });
}
