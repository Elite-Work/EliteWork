/**
 * Deterministic validation of Alertmanager grouping & Prometheus rules for
 * repeated pilot transaction failures (#853).
 *
 * Run: pnpm test:scripts
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");

const ALERTMANAGER_PATH = join(REPO_ROOT, "infra", "prometheus", "alertmanager-slo.yml");
const PILOT_RULES_PATH = join(REPO_ROOT, "infra", "prometheus", "pilot-tx-failure-rules.yml");
const POLICY_DOC_PATH = join(REPO_ROOT, "docs", "alert-routing-policy.md");

describe("Pilot transaction failure alert grouping (#853)", () => {
  const alertmanagerYaml = readFileSync(ALERTMANAGER_PATH, "utf8");
  const pilotRulesYaml = readFileSync(PILOT_RULES_PATH, "utf8");
  const policyDoc = readFileSync(POLICY_DOC_PATH, "utf8");

  it("configures Alertmanager route grouping by alertname, cooperative, operation, and error_class", () => {
    expect(alertmanagerYaml).toContain('alert_group: "pilot_tx_failures"');
    expect(alertmanagerYaml).toContain('receiver: "pilot-tx-ops"');
    expect(alertmanagerYaml).toContain('group_by: ["alertname", "cooperative", "operation", "error_class"]');
    expect(alertmanagerYaml).toContain("group_wait: 45s");
    expect(alertmanagerYaml).toContain("group_interval: 10m");
    expect(alertmanagerYaml).toContain("repeat_interval: 2h");
  });

  it("inhibits warning tickets when a page-level pilot tx failure alert is active", () => {
    expect(alertmanagerYaml).toContain('source_matchers: ["alert_group=pilot_tx_failures", "severity=page"]');
    expect(alertmanagerYaml).toContain('target_matchers: ["alert_group=pilot_tx_failures", "severity=ticket"]');
    expect(alertmanagerYaml).toContain('equal: ["alert_group", "cooperative", "operation"]');
  });

  it("defines clear thresholds, ownership, and runbook links in pilot-tx-failure-rules.yml", () => {
    expect(pilotRulesYaml).toContain("PilotTransactionRepeatedFailuresWarning");
    expect(pilotRulesYaml).toContain("PilotTransactionRepeatedFailuresCritical");
    expect(pilotRulesYaml).toContain("alert_group: pilot_tx_failures");
    expect(pilotRulesYaml).toContain("owner: backend-oncall");
    expect(pilotRulesYaml).toContain("runbook: docs/alert-routing-policy.md#pilot-transaction-failure-grouping");
    expect(pilotRulesYaml).toContain(">= 3");
    expect(pilotRulesYaml).toContain(">= 10");
    expect(pilotRulesYaml).toContain(">= 0.15");
  });

  it("avoids sensitive participant PII labels in alert grouping and rule annotations", () => {
    const piiPattern = /wallet_address|user_address|user_id|email|phone_number|trade_id/i;
    expect(alertmanagerYaml).not.toMatch(piiPattern);
    expect(pilotRulesYaml).not.toMatch(piiPattern);
  });

  it("documents pilot transaction failure grouping in docs/alert-routing-policy.md", () => {
    expect(policyDoc).toContain("### Pilot Transaction Failure Grouping");
    expect(policyDoc).toContain("pilot_tx_repeated_failure");
  });
});
