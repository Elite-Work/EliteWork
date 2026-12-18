/**
 * Deterministic validation tests for infra/prometheus/db-replication-lag-rules.yml
 * and docs/runbooks/db-replication-lag.md (Issue #849).
 */

import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");
const RULES = join(ROOT_DIR, "infra", "prometheus", "db-replication-lag-rules.yml");
const RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "db-replication-lag.md");
const DASHBOARDS_DOC = join(ROOT_DIR, "docs", "dashboards.md");

describe("db-replication-lag Prometheus rules (#849)", () => {
  it("defines recording and alerting rules with runbook and ownership labels", () => {
    expect(existsSync(RULES)).toBe(true);
    expect(existsSync(RUNBOOK)).toBe(true);

    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).toContain("record: db:trade_write_rate:rate5m");
    expect(yaml).toContain("record: db:replication_lag_seconds:max");
    expect(yaml).toContain("record: db:replication_lag_per_trade_write:ratio5m");
    expect(yaml).toContain("alert: DBReplicationLagWarning");
    expect(yaml).toContain("alert: DBReplicationLagCritical");
    expect(yaml).toContain("alert: DBReplicationLagPerWriteSpike");
    expect(yaml).toContain("owner: platform-db-oncall");
    expect(yaml).toContain("runbook: docs/runbooks/db-replication-lag.md");
  });

  it("avoids sensitive participant labels in Prometheus rules", () => {
    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).not.toMatch(/wallet_?address|buyer_?address|seller_?address|email|phone/i);
  });

  it("is documented in docs/dashboards.md and its runbook", () => {
    const dashboards = readFileSync(DASHBOARDS_DOC, "utf8");
    const runbook = readFileSync(RUNBOOK, "utf8");
    expect(dashboards).toContain("db-replication-lag-rules.yml");
    expect(runbook).toContain("DBReplicationLagWarning");
    expect(runbook).toContain("DBReplicationLagCritical");
    expect(runbook).toContain("platform-db-oncall");
  });
});
