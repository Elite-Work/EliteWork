# Backup Retention Review & Policy (Evidence and Trade Records)

This document records the operational review of database and off-cluster backup
retention settings against EliteWork (Amana) **trade-record auditability**,
**dispute evidence availability**, and **participant PII minimization**
policies.

## Ownership and Review Cadence

| Role | Responsibility |
|---|---|
| **Primary Owner** | Infrastructure / Database Owner (`platform-db-oncall`) |
| **Compliance & Security Reviewer** | Security & Operations Lead |
| **Review Cadence** | Quarterly (or before any change to `db-backup.sh`, `cronjob-backup.yaml`, or production RDS Terraform) |

## Retention Alignment Matrix

| Data Class | Governing Policy | Current Configuration | Source of Truth | Status |
|---|---|---|---|---|
| **Aurora PostgreSQL PITR (Production)** | >= 30 days continuous PITR to cover active dispute windows & operational recovery | `backup_retention_period = 35` days (AWS Aurora max), `deletion_protection = true`, `skip_final_snapshot = false` | [`infra/terraform/environments/production/main.tf`](../infra/terraform/environments/production/main.tf) | **Compliant** |
| **Off-Cluster S3 Daily Logical Backups** | >= 7 daily snapshots, GPG-encrypted at rest | `daily = 7` (`0 2 * * *`), `gpg --encrypt`, `STANDARD_IA` | [`scripts/db-backup.sh`](../scripts/db-backup.sh), [`infra/k8s/cronjob-backup.yaml`](../infra/k8s/cronjob-backup.yaml) | **Compliant** |
| **Off-Cluster S3 Weekly Logical Backups** | >= 4 weekly snapshots (1-month rolling) | `weekly = 4` (`0 3 * * 0`) | [`scripts/db-backup.sh`](../scripts/db-backup.sh), [`infra/k8s/cronjob-backup.yaml`](../infra/k8s/cronjob-backup.yaml) | **Compliant** |
| **Off-Cluster S3 Monthly Logical Backups** | >= 12 monthly snapshots (365-day trade-record audit window) | `monthly = 12` (`0 4 1 * *`) | [`scripts/db-backup.sh`](../scripts/db-backup.sh), [`infra/k8s/cronjob-backup.yaml`](../infra/k8s/cronjob-backup.yaml) | **Compliant** |
| **Dispute Evidence Media (IPFS)** | Retained and pinned while trade is `FUNDED` / `DISPUTED` / `UNDER_REVIEW` and through post-resolution appeal window (minimum 90 days) | Content-addressed CIDs stored in DB `Evidence` table; media bytes stored outside PostgreSQL on IPFS | `backend/src/services/evidence.service.ts` | **Compliant** (metadata covered by 365-day monthly backups; media unpinned only after appeal window) |
| **Trade Records (On-Chain + Mirror)** | Immutable financial ledger + 12-month off-chain mirror backups | On-chain Soroban ledger is authoritative; off-chain DB mirror restorable via [restore-trade-mirrors-soroban.md](./runbooks/restore-trade-mirrors-soroban.md) | `contracts/amana_escrow`, `scripts/db-backup.sh` | **Compliant** |

## PII and Sensitive Participant Data Handling in Backups

- **Encryption**: All off-cluster S3 dumps are encrypted with GPG
  (`scripts/db-backup.sh`) prior to upload; Aurora volumes and snapshots use
  AWS KMS encryption at rest.
- **PII Segregation & Erasure**: Sensitive user fields follow
  [pii-encryption.md](./pii-encryption.md) and the participant export/erasure
  lifecycle in [participant-data-lifecycle.md](./participant-data-lifecycle.md). When a participant invokes erasure
  (`privacy.routes.ts`), live off-chain user and trade rows are erased transactionally while
  immutable audit trails and on-chain Soroban ledger state remain permanent. Historical backups expire
  automatically under the bounded `7d / 4w / 12m` rotation schedule; any
  restore from an older backup must re-apply the erasure log before serving
  traffic.
- **Telemetry & Logs**: Backup jobs, policy checks
  (`scripts/check-backup-retention-policy.mjs`), and Prometheus alerts
  (`infra/prometheus/backup-retention-rules.yml`) emit only aggregate counts,
  tier names (`daily` / `weekly` / `monthly`), and timestamps — never
  `DATABASE_URL` credentials, wallet addresses, emails, or trade payloads.

## Actionable Thresholds and Alerting

Prometheus alerting rules are defined in
[`infra/prometheus/backup-retention-rules.yml`](../infra/prometheus/backup-retention-rules.yml):

| Alert | Threshold | Severity | Action |
|---|---|---|---|
| `BackupDailyStale` | Time since last successful daily backup > `26h` | `page` | Inspect `db-backup-daily` CronJob logs and S3 credentials; trigger manual backup |
| `BackupWeeklyStale` | Time since last successful weekly backup > `8d` | `ticket` | Inspect `db-backup-weekly` CronJob and GPG key expiry |
| `BackupMonthlyStale` | Time since last successful monthly backup > `32d` | `ticket` | Inspect `db-backup-monthly` CronJob; verify 12-month trade-record audit coverage |
| `BackupRetentionBelowPolicy` | Retained backups below minimum (`daily < 7`, `weekly < 4`, `monthly < 12`) | `ticket` | Audit S3 lifecycle rules and `db-backup.sh` retention pruning |

## Automated Policy Verification

Run the deterministic retention checker in CI or before infrastructure changes:

```bash
node scripts/check-backup-retention-policy.mjs
```

The checker verifies that `scripts/db-backup.sh`,
`infra/k8s/cronjob-backup.yaml`, and
`infra/terraform/environments/production/main.tf` satisfy all minimum retention
and safety-flag requirements without accessing live secrets or production data.
