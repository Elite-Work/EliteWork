/**
 * Deterministic validation tests for infra/prometheus/path-payment-quote-rules.yml
 * and docs/runbooks/stellar-path-payment-failure.md (Issue #845).
 */

import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");
const RULES = join(ROOT_DIR, "infra", "prometheus", "path-payment-quote-rules.yml");
const RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "stellar-path-payment-failure.md");
const DASHBOARDS_DOC = join(ROOT_DIR, "docs", "dashboards.md");

describe("path-payment quote & slippage Prometheus rules (#845)", () => {
  it("defines recording and alerting rules with runbook and ownership labels", () => {
    expect(existsSync(RULES)).toBe(true);
    expect(existsSync(RUNBOOK)).toBe(true);

    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).toContain("record: path_payment:quote_success_rate:ratio5m");
    expect(yaml).toContain("record: path_payment:slippage_rejection_rate:ratio5m");
    expect(yaml).toContain("record: path_payment:quote_deviation_p95:bps5m");
    expect(yaml).toContain("alert: PathPaymentQuoteSuccessRateWarning");
    expect(yaml).toContain("alert: PathPaymentQuoteSuccessRateCritical");
    expect(yaml).toContain("alert: PathPaymentSlippageRejectionRateWarning");
    expect(yaml).toContain("alert: PathPaymentSlippageRejectionRateCritical");
    expect(yaml).toContain("owner: payments-oncall");
    expect(yaml).toContain("runbook: docs/runbooks/stellar-path-payment-failure.md");
  });

  it("avoids sensitive participant labels in Prometheus rules", () => {
    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).not.toMatch(/wallet_?address|buyer_?address|seller_?address|email|phone/i);
  });

  it("is documented in docs/dashboards.md and its runbook", () => {
    const dashboards = readFileSync(DASHBOARDS_DOC, "utf8");
    const runbook = readFileSync(RUNBOOK, "utf8");
    expect(dashboards).toContain("path-payment-quote-rules.yml");
    expect(runbook).toContain("PathPaymentQuoteSuccessRateWarning");
    expect(runbook).toContain("PathPaymentQuoteSuccessRateCritical");
    expect(runbook).toContain("PathPaymentSlippageRejectionRateWarning");
    expect(runbook).toContain("PathPaymentSlippageRejectionRateCritical");
    expect(runbook).toContain("payments-oncall");
  });
});
