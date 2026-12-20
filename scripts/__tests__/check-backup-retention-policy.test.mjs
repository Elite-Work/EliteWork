/**
 * Deterministic tests for scripts/check-backup-retention-policy.mjs,
 * docs/backup-retention-policy.md, and infra/prometheus/backup-retention-rules.yml
 * (Issue #851).
 */

import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { evaluateBackupRetentionPolicy } from "../check-backup-retention-policy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..", "..");

describe("backup retention policy review (#851)", () => {
  it("validates that the current repository configuration complies with policy", () => {
    const backupScript = readFileSync(join(ROOT_DIR, "scripts", "db-backup.sh"), "utf8");
    const cronjobYaml = readFileSync(
      join(ROOT_DIR, "infra", "k8s", "cronjob-backup.yaml"),
      "utf8",
    );
    const prodTerraform = readFileSync(
      join(ROOT_DIR, "infra", "terraform", "environments", "production", "main.tf"),
      "utf8",
    );

    const result = evaluateBackupRetentionPolicy({
      backupScript,
      cronjobYaml,
      prodTerraform,
    });

    expect(result.compliant).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.summary).toEqual({
      dailyKeep: 7,
      weeklyKeep: 4,
      monthlyKeep: 12,
      rdsRetentionDays: 35,
    });
  });

  it("flags retention drift, missing encryption, or disabled production safety flags", () => {
    const result = evaluateBackupRetentionPolicy({
      backupScript: "declare -A KEEP=([daily]=3 [weekly]=2 [monthly]=6)",
      cronjobYaml: "name: db-backup-daily",
      prodTerraform:
        "backup_retention_period = 7\ndeletion_protection = false\nskip_final_snapshot = true",
    });

    expect(result.compliant).toBe(false);
    expect(result.violations.length).toBeGreaterThanOrEqual(7);
  });

  it("keeps policy documentation and Prometheus alerting rules in sync without PII labels", () => {
    const policyPath = join(ROOT_DIR, "docs", "backup-retention-policy.md");
    const rulesPath = join(ROOT_DIR, "infra", "prometheus", "backup-retention-rules.yml");

    expect(existsSync(policyPath)).toBe(true);
    expect(existsSync(rulesPath)).toBe(true);

    const policy = readFileSync(policyPath, "utf8");
    const rules = readFileSync(rulesPath, "utf8");

    expect(policy).toContain("check-backup-retention-policy.mjs");
    expect(policy).toContain("backup-retention-rules.yml");
    expect(rules).toContain("BackupDailyStale");
    expect(rules).toContain("BackupRetentionBelowPolicy");
    expect(rules).toContain("runbook: docs/backup-retention-policy.md");
    expect(rules).not.toMatch(/wallet_?address|email|phone|DATABASE_URL/i);
  });
});
