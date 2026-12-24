# Escrow Settlement Confirmation Latency Runbook

Use this runbook when Prometheus alerts fire from
[`infra/prometheus/escrow-settlement-latency-rules.yml`](../../infra/prometheus/escrow-settlement-latency-rules.yml)
indicating elevated delay between escrow settlement submission (`PayoutIntent`
`submittedAt`) and on-chain confirmation (`confirmedAt`).

## Ownership and Escalation

| Role | Responsibility |
| --- | --- |
| **Primary Owner** | Settlements & Stellar Ops On-Call (`settlements-oncall`) |
| **Secondary Owner** | Backend Reliability Lead |
| **Escalation** | Incident Commander (see [incident-response.md](./incident-response.md#escalation-matrix)) |

## Signals and Thresholds

| Alert | Condition | Duration | Routing | Meaning |
| --- | --- | --- | --- | --- |
| `EscrowSettlementConfirmationLatencyWarning` | `escrow:settlement_confirmation_latency_p95:seconds5m > 30` | `5m` | `ticket` | Confirmation p95 exceeds normal Stellar ledger closure budget |
| `EscrowSettlementConfirmationLatencyCritical` | `escrow:settlement_confirmation_latency_p95:seconds5m > 120` | `2m` | `page` | Severe confirmation delay impacting active escrow payouts |
| `EscrowSettlementConfirmationP99Spike` | `escrow:settlement_confirmation_latency_p99:seconds5m > 300` | `5m` | `ticket` | Tail settlements stalling or awaiting reconciliation |

## Privacy and Telemetry Hygiene

- Settlement confirmation metrics
  (`escrow_settlement_confirmation_latency_seconds`,
  `escrow_settlement_confirmations_total`) carry only bounded `kind` and
  `outcome` labels.
- Never attach trade IDs, transaction hashes, wallet addresses, or user emails
  to metric labels or alert annotations.

## Triage Steps

1. **Correlate with Stellar network and RPC telemetry**:
   - Check `stellar_rpc_duration_ms`, `soroban_rpc_health_checks_total`, and
     `stellar_fee_congestion` alerts in Grafana.
   - Check `event_listener_processing_lag_seconds` (`S4` SLO) to see whether
     on-chain confirmations are succeeding quickly while the indexer is lagging.
2. **Inspect unresolved `PayoutIntent` rows (read-only)**:
   ```sql
   SELECT kind, status, COUNT(*), MIN("submittedAt") AS oldest_submitted
   FROM "PayoutIntent"
   WHERE status IN ('PENDING', 'SUBMITTED')
   GROUP BY kind, status;
   ```
   - **Never re-submit** an intent that already has a `txHash` without querying
     the chain first — re-submission risks a duplicate payout.
3. **Mitigate**:
   - If Soroban RPC is slow or degraded, switch `STELLAR_RPC_URL` to the
     secondary RPC provider and roll backend pods.
   - If Stellar base fees surged, confirm dynamic fee bumping is active and not
     capped below network inclusion fees.
   - If confirmations landed on-chain but `PayoutIntent` rows remain
     `SUBMITTED`, trigger the idempotent reconciliation sweep:
     ```bash
     curl -sf -X POST https://<backend>/api/admin/payouts/reconcile \
       -H "Authorization: Bearer <admin-token>"
     ```
   - If the event listener fell behind, follow
     [stale-event-ingestion.md](./stale-event-ingestion.md).
