# Database Replication Lag vs. Trade-Write Volume Runbook

Use this runbook when Prometheus alerts fire from
[`infra/prometheus/db-replication-lag-rules.yml`](../../infra/prometheus/db-replication-lag-rules.yml)
or when read replicas fall behind primary trade writes.

## Ownership and Escalation

| Role | Responsibility |
|---|---|
| **Primary Owner** | Platform / Database On-Call (`platform-db-oncall`) |
| **Secondary Owner** | Backend Reliability Lead |
| **Escalation** | Incident Commander (see [incident-response.md](./incident-response.md#escalation-matrix)) |

## Signals and Thresholds

| Alert | Condition | Duration | Routing | Meaning |
|---|---|---|---|---|
| `DBReplicationLagWarning` | `db:replication_lag_seconds:max > 5` and `db:trade_write_rate:rate5m > 0` | `5m` | `ticket` | Replica lag is elevated during active trade writes |
| `DBReplicationLagCritical` | `db:replication_lag_seconds:max > 30` OR (`> 15` with `db:trade_write_rate:rate5m > 5`) | `2m` | `page` | Stale reads and elevated failover RPO risk |
| `DBReplicationLagPerWriteSpike` | `db:replication_lag_seconds:max > 2` and `db:replication_lag_per_trade_write:ratio5m > 10` | `10m` | `ticket` | Lag is high relative to write rate — likely replica stall or heavy read query |

## Privacy and Telemetry Hygiene

- All replication lag metrics (`db_replication_lag_seconds`,
  `db_trade_write_rate_per_second`, and `postgres_exporter` series) use only
  infrastructure labels (`replica_role`, instance/cluster).
- Never include wallet addresses, user emails, trade IDs, or query parameter
  literals in metric labels, alert annotations, or incident notes.

## Triage Steps

1. **Correlate lag against trade-write volume**:
   - Inspect `db:replication_lag_seconds:max`, `db:trade_write_rate:rate5m`, and
     `db:replication_lag_per_trade_write:ratio5m` in Grafana.
   - **High write rate + proportional lag**: likely a bulk cooperative import
     or settlement burst. Check `amana_bulk_import_total` and writer IOPS.
   - **Low write rate + high lag (`DBReplicationLagPerWriteSpike`)**: inspect
     long-running read queries or vacuum/checkpoint contention on the reader.
2. **Check reader health and Aurora/PostgreSQL telemetry**:
   - Inspect AWS CloudWatch `AuroraReplicaLag`, `CPUUtilization`,
     `FreeableMemory`, and `ReadIOPS` for the affected reader.
   - Check `pg_stat_activity` on the reader for long-running analytical queries
     blocking WAL replay (`state = 'active'` with old `xact_start`).
3. **Mitigate**:
   - Cancel runaway read-only reporting queries on the reader if they are
     blocking replay (`pg_cancel_backend`).
   - Temporarily throttle non-critical bulk imports or batch exports if write
     volume exceeds reader apply capacity.
   - Scale reader instance class or add a reader in
     `infra/terraform/environments/production/main.tf` if sustained traffic
     exceeds capacity.
4. **If lag crosses `30s` and failover is needed**:
   - Do **not** promote a lagging reader without checking RPO impact; follow
     [rds-primary-failover.md](./rds-primary-failover.md) and, if any trades
     are missing post-failover,
     [restore-trade-mirrors-soroban.md](./restore-trade-mirrors-soroban.md).
