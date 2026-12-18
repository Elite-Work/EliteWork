/**
 * Deterministic validation tests for docs/runbooks/restore-trade-mirrors-soroban.md
 * (Issue #850).
 *
 * Ensures the trade-mirror restoration runbook maintains required ownership,
 * thresholds, idempotent replay steps, PII hygiene rules, and cross-links.
 */

import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");
const RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "restore-trade-mirrors-soroban.md");
const FAILOVER_RUNBOOK = join(ROOT_DIR, "docs", "runbooks", "rds-primary-failover.md");
const EVENT_LISTENER = join(ROOT_DIR, "backend", "src", "services", "eventListener.service.ts");
const EVENT_HANDLERS = join(ROOT_DIR, "backend", "src", "services", "eventHandlers.ts");

describe("restore-trade-mirrors-soroban runbook (#850)", () => {
  it("exists alongside the referenced backend event-indexer services", () => {
    expect(existsSync(RUNBOOK)).toBe(true);
    expect(existsSync(EVENT_LISTENER)).toBe(true);
    expect(existsSync(EVENT_HANDLERS)).toBe(true);
  });

  it("defines clear ownership, escalation, and actionable trigger thresholds", () => {
    const content = readFileSync(RUNBOOK, "utf8");
    expect(content).toMatch(/## Ownership and Escalation/);
    expect(content).toMatch(/Primary Owner/i);
    expect(content).toMatch(/Secondary Owner/i);
    expect(content).toMatch(/Incident Commander/i);
    expect(content).toMatch(/## Trigger Thresholds and Signals/);
    expect(content).toMatch(/event_listener_processing_lag_seconds/);
    expect(content).toMatch(/reconciliation_drift_critical/);
    expect(content).toMatch(/300s/);
  });

  it("documents idempotent Soroban event replay and parity verification steps", () => {
    const content = readFileSync(RUNBOOK, "utf8");
    expect(content).toMatch(/ProcessedEvent/);
    expect(content).toMatch(/processEventAtomically/);
    expect(content).toMatch(/VALID_PREDECESSORS/);
    expect(content).toMatch(/P2002/);
    expect(content).toMatch(/DailyReconciliationService/);
  });

  it("enforces privacy rules avoiding sensitive participant data in logs and alerts", () => {
    const content = readFileSync(RUNBOOK, "utf8");
    expect(content).toMatch(/## Privacy and Sensitive Data Rules/);
    expect(content).toMatch(/PII/i);
    expect(content).toMatch(/Never/i);
  });

  it("is linked from the RDS primary failover runbook", () => {
    const failover = readFileSync(FAILOVER_RUNBOOK, "utf8");
    expect(failover).toContain("restore-trade-mirrors-soroban.md");
  });
});
