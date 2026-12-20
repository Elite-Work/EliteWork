/**
 * Deterministic validation tests for infra/prometheus/escrow-settlement-latency-rules.yml
 * and docs/runbooks/escrow-settlement-latency.md (Issue #842).
 */

import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");
const RULES = join(
  ROOT_DIR,
  "infra",
  "prometheus",
  "escrow-settlement-latency-rules.yml",
);
const RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "escrow-settlement-latency.md");
const DASHBOARDS_DOC = join(ROOT_DIR, "docs", "dashboards.md");

describe("escrow settlement confirmation latency Prometheus rules (#842)", () => {
  it("defines recording and alerting rules with runbook and ownership labels", () => {
    expect(existsSync(RULES)).toBe(true);
    expect(existsSync(RUNBOOK)).toBe(true);

    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).toContain(
      "record: escrow:settlement_confirmation_latency_p95:seconds5m",
    );
    expect(yaml).toContain(
      "record: escrow:settlement_confirmation_latency_p99:seconds5m",
    );
    expect(yaml).toContain("record: escrow:settlement_confirmation_rate:rate5m");
    expect(yaml).toContain("alert: EscrowSettlementConfirmationLatencyWarning");
    expect(yaml).toContain("alert: EscrowSettlementConfirmationLatencyCritical");
    expect(yaml).toContain("alert: EscrowSettlementConfirmationP99Spike");
    expect(yaml).toContain("owner: settlements-oncall");
    expect(yaml).toContain("runbook: docs/runbooks/escrow-settlement-latency.md");
  });

  it("avoids sensitive participant labels in Prometheus rules", () => {
    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).not.toMatch(/wallet_?address|buyer_?address|seller_?address|email|phone/i);
  });

  it("is documented in docs/dashboards.md and its runbook", () => {
    const dashboards = readFileSync(DASHBOARDS_DOC, "utf8");
    const runbook = readFileSync(RUNBOOK, "utf8");
    expect(dashboards).toContain("escrow-settlement-latency-rules.yml");
    expect(runbook).toContain("EscrowSettlementConfirmationLatencyWarning");
    expect(runbook).toContain("EscrowSettlementConfirmationLatencyCritical");
    expect(runbook).toContain("EscrowSettlementConfirmationP99Spike");
    expect(runbook).toContain("settlements-oncall");
  });
});
