/**
 * Deterministic validation tests for docs/path-payment-quote-expiry-and-slippage.md
 * (Issue #832).
 *
 * Ensures documented prerequisites, cache TTL/slippage defaults, transaction
 * timeouts, failure/recovery procedures, relative markdown links, and
 * cross-links from related docs stay synchronized with repository code.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");
const DOC_PATH = join(
  ROOT_DIR,
  "docs",
  "path-payment-quote-expiry-and-slippage.md",
);

describe("docs/path-payment-quote-expiry-and-slippage.md (#832)", () => {
  it("exists alongside every referenced backend and contract source file", () => {
    const requiredFiles = [
      DOC_PATH,
      join(ROOT_DIR, "backend", "src", "config", "env.ts"),
      join(ROOT_DIR, "backend", "src", "services", "quoteCache.service.ts"),
      join(ROOT_DIR, "backend", "src", "services", "pathPayment.service.ts"),
      join(ROOT_DIR, "backend", "src", "routes", "wallet.routes.ts"),
      join(
        ROOT_DIR,
        "backend",
        "src",
        "routes",
        "stellar.payment.strictSend.ts",
      ),
      join(
        ROOT_DIR,
        "backend",
        "src",
        "routes",
        "stellar.payment.strictReceive.ts",
      ),
      join(ROOT_DIR, "backend", "src", "lib", "metrics.ts"),
      join(ROOT_DIR, "contracts", "amana_escrow", "src", "lib.rs"),
    ];

    for (const file of requiredFiles) {
      expect(existsSync(file)).toBe(true);
    }
  });

  it("has no broken relative markdown links", () => {
    const content = readFileSync(DOC_PATH, "utf8");
    const docDir = dirname(DOC_PATH);
    const linkRegex = /\[[^\]]+\]\(([^)]+)\)/g;
    const broken = [];
    let match;

    while ((match = linkRegex.exec(content)) !== null) {
      const target = match[1].trim();
      if (
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("#") ||
        target.startsWith("mailto:")
      ) {
        continue;
      }
      const filePart = target.split("#")[0];
      if (!filePart) continue;
      const resolved = resolve(docDir, filePart);
      if (!existsSync(resolved)) {
        broken.push(target);
      }
    }

    expect(broken).toEqual([]);
  });

  it("matches current backend defaults, cache key prefix, timeouts, and contract assertions", () => {
    const doc = readFileSync(DOC_PATH, "utf8");
    const envTs = readFileSync(
      join(ROOT_DIR, "backend", "src", "config", "env.ts"),
      "utf8",
    );
    const quoteCacheTs = readFileSync(
      join(ROOT_DIR, "backend", "src", "services", "quoteCache.service.ts"),
      "utf8",
    );
    const strictSendTs = readFileSync(
      join(ROOT_DIR, "backend", "src", "routes", "stellar.payment.strictSend.ts"),
      "utf8",
    );
    const escrowRs = readFileSync(
      join(ROOT_DIR, "contracts", "amana_escrow", "src", "lib.rs"),
      "utf8",
    );

    // Config defaults match env.ts
    expect(envTs).toContain("QUOTE_CACHE_TTL_SECONDS");
    expect(envTs).toContain(".default(30)");
    expect(envTs).toContain("QUOTE_MAX_SLIPPAGE_BPS");
    expect(envTs).toContain(".default(500)");
    expect(doc).toContain("QUOTE_CACHE_TTL_SECONDS");
    expect(doc).toContain("QUOTE_MAX_SLIPPAGE_BPS");
    expect(doc).toContain("`30`");
    expect(doc).toContain("`500`");

    // Cache key prefix & helper match quoteCache.service.ts
    expect(quoteCacheTs).toContain('const CACHE_KEY_PREFIX = "quote:path:"');
    expect(quoteCacheTs).toContain("export function isQuoteWithinSlippage");
    expect(doc).toContain("quote:path:");
    expect(doc).toContain("isQuoteWithinSlippage");

    // 180s transaction envelope timeout matches strictSend/strictReceive routes
    expect(strictSendTs).toContain("builder.setTimeout(180)");
    expect(doc).toContain("180");

    // On-chain contract assertion matches lib.rs
    expect(escrowRs).toContain("Path payment: dest_amount below dest_min");
    expect(doc).toContain("Path payment: dest_amount below dest_min");
    expect(doc).toContain("PathPaymentIntent");
    expect(doc).toContain("path_payment_quote_deviation_bps");
  });

  it("documents prerequisites, standard path, and failure/recovery sections", () => {
    const doc = readFileSync(DOC_PATH, "utf8");
    expect(doc).toMatch(/## 1\. Prerequisites/);
    expect(doc).toMatch(/## 3\. Standard Path/);
    expect(doc).toMatch(/## 4\. Failure Modes & Recovery Cases/);
    expect(doc).toMatch(/## 5\. Verification & Operational Commands/);
  });

  it("is cross-linked from related API docs, ADR-001, runbook, and README", () => {
    const relatedDocs = [
      join(ROOT_DIR, "docs", "api", "wallet.md"),
      join(ROOT_DIR, "docs", "api", "stellar.md"),
      join(ROOT_DIR, "docs", "runbooks", "stellar-path-payment-failure.md"),
      join(ROOT_DIR, "docs", "adr", "ADR-001-stellar-path-payment-architecture.md"),
      join(ROOT_DIR, "README.md"),
    ];

    for (const file of relatedDocs) {
      const content = readFileSync(file, "utf8");
      expect(content).toContain("path-payment-quote-expiry-and-slippage.md");
    }
  });
});
