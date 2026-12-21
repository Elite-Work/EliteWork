#!/usr/bin/env node
/**
 * check-backup-retention-policy.mjs
 *
 * Deterministically validates that backup scripts, Kubernetes CronJobs, and
 * production RDS Terraform settings comply with docs/backup-retention-policy.md
 * (Issue #851).
 *
 * Emits only non-sensitive policy compliance metadata (never reads secrets or
 * participant data).
 */

import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(HERE, "..");

export const RETENTION_POLICY = {
  dailyMinKeep: 7,
  weeklyMinKeep: 4,
  monthlyMinKeep: 12,
  prodRdsRetentionMinDays: 30,
  prodRdsRetentionMaxDays: 35,
};

/**
 * Evaluate backup retention compliance against raw file contents.
 * Exported as a pure function for deterministic unit testing.
 */
export function evaluateBackupRetentionPolicy({
  backupScript,
  cronjobYaml,
  prodTerraform,
}) {
  const violations = [];

  const dailyMatch = backupScript.match(/\[daily\]=(\d+)/);
  const weeklyMatch = backupScript.match(/\[weekly\]=(\d+)/);
  const monthlyMatch = backupScript.match(/\[monthly\]=(\d+)/);

  const dailyKeep = dailyMatch ? Number(dailyMatch[1]) : 0;
  const weeklyKeep = weeklyMatch ? Number(weeklyMatch[1]) : 0;
  const monthlyKeep = monthlyMatch ? Number(monthlyMatch[1]) : 0;

  if (dailyKeep < RETENTION_POLICY.dailyMinKeep) {
    violations.push(
      `db-backup.sh daily retention (${dailyKeep}) is below policy minimum (${RETENTION_POLICY.dailyMinKeep})`,
    );
  }
  if (weeklyKeep < RETENTION_POLICY.weeklyMinKeep) {
    violations.push(
      `db-backup.sh weekly retention (${weeklyKeep}) is below policy minimum (${RETENTION_POLICY.weeklyMinKeep})`,
    );
  }
  if (monthlyKeep < RETENTION_POLICY.monthlyMinKeep) {
    violations.push(
      `db-backup.sh monthly retention (${monthlyKeep}) is below policy minimum (${RETENTION_POLICY.monthlyMinKeep})`,
    );
  }
  if (!/gpg\s+--batch[\s\S]*--encrypt/.test(backupScript)) {
    violations.push("db-backup.sh must GPG-encrypt dumps before S3 upload");
  }

  for (const tier of ["daily", "weekly", "monthly"]) {
    if (!cronjobYaml.includes(`name: db-backup-${tier}`)) {
      violations.push(
        `cronjob-backup.yaml is missing CronJob definition for db-backup-${tier}`,
      );
    }
  }

  const rdsRetentionMatch = prodTerraform.match(
    /backup_retention_period\s*=\s*(\d+)/,
  );
  const rdsRetentionDays = rdsRetentionMatch ? Number(rdsRetentionMatch[1]) : 0;
  if (
    rdsRetentionDays < RETENTION_POLICY.prodRdsRetentionMinDays ||
    rdsRetentionDays > RETENTION_POLICY.prodRdsRetentionMaxDays
  ) {
    violations.push(
      `production RDS backup_retention_period (${rdsRetentionDays}d) must be between ${RETENTION_POLICY.prodRdsRetentionMinDays}d and ${RETENTION_POLICY.prodRdsRetentionMaxDays}d`,
    );
  }
  if (!/deletion_protection\s*=\s*true/.test(prodTerraform)) {
    violations.push(
      "production RDS must keep deletion_protection = true",
    );
  }
  if (!/skip_final_snapshot\s*=\s*false/.test(prodTerraform)) {
    violations.push(
      "production RDS must keep skip_final_snapshot = false",
    );
  }

  return {
    compliant: violations.length === 0,
    summary: {
      dailyKeep,
      weeklyKeep,
      monthlyKeep,
      rdsRetentionDays,
    },
    violations,
  };
}

function main() {
  const backupScript = readFileSync(
    join(ROOT_DIR, "scripts", "db-backup.sh"),
    "utf8",
  );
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

  if (!result.compliant) {
    console.error("[backup-retention-policy] Policy violations detected:");
    for (const v of result.violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log(
    `[backup-retention-policy] Compliant (daily=${result.summary.dailyKeep}, weekly=${result.summary.weeklyKeep}, monthly=${result.summary.monthlyKeep}, prod_rds_pitr=${result.summary.rdsRetentionDays}d)`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
