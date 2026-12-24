/**
 * Deterministic validation tests for infra/prometheus/redis-token-revocation-eviction-rules.yml
 * and docs/runbooks/redis-token-revocation-eviction.md (Issue #844).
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
  "redis-token-revocation-eviction-rules.yml",
);
const RUNBOOK = join(
  ROOT_DIR,
  "docs",
  "runbooks",
  "redis-token-revocation-eviction.md",
);
const DASHBOARDS_DOC = join(ROOT_DIR, "docs", "dashboards.md");

describe("redis token-revocation eviction Prometheus rules (#844)", () => {
  it("defines recording and alerting rules with runbook and ownership labels", () => {
    expect(existsSync(RULES)).toBe(true);
    expect(existsSync(RUNBOOK)).toBe(true);

    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).toContain("record: redis:memory_utilization:ratio");
    expect(yaml).toContain("record: redis:evicted_keys:rate5m");
    expect(yaml).toContain("record: redis:token_revocation_pressure_events:rate5m");
    expect(yaml).toContain("alert: RedisTokenRevocationMemoryWarning");
    expect(yaml).toContain("alert: RedisTokenRevocationMemoryCritical");
    expect(yaml).toContain("alert: RedisTokenRevocationEvictionDetected");
    expect(yaml).toContain("owner: security-platform-oncall");
    expect(yaml).toContain("runbook: docs/runbooks/redis-token-revocation-eviction.md");
  });

  it("avoids sensitive participant labels in Prometheus rules", () => {
    const yaml = readFileSync(RULES, "utf8");
    expect(yaml).not.toMatch(/wallet_?address|buyer_?address|seller_?address|email|phone/i);
  });

  it("is documented in docs/dashboards.md and its runbook", () => {
    const dashboards = readFileSync(DASHBOARDS_DOC, "utf8");
    const runbook = readFileSync(RUNBOOK, "utf8");
    expect(dashboards).toContain("redis-token-revocation-eviction-rules.yml");
    expect(runbook).toContain("RedisTokenRevocationMemoryWarning");
    expect(runbook).toContain("RedisTokenRevocationMemoryCritical");
    expect(runbook).toContain("RedisTokenRevocationEvictionDetected");
    expect(runbook).toContain("security-platform-oncall");
  });
});
