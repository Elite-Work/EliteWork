# Push Notification Delivery Latency & Provider Errors Runbook

Operational runbook for diagnosing and remediating degraded mobile push
notification delivery (`expo`, `fcm`, `apns`) monitored by
[`infra/prometheus/push-notification-rules.yml`](../../infra/prometheus/push-notification-rules.yml)
and instrumented in [`backend/src/lib/metrics.ts`](../../backend/src/lib/metrics.ts).

## Ownership & Escalation

- **Primary Owner**: Platform Ops / Backend On-Call (`owner: backend-oncall`, `team: platform-ops`)
- **Secondary / Escalation**: Follow the escalation matrix in [incident-response.md](./incident-response.md#escalation-matrix).

## Signals & Thresholds

| Alert | Metric / Expression | Threshold | For | Routing | Action |
|---|---|---|---|---|---|
| `PushNotificationLatencyHigh` | `push:delivery_latency_ms:p95_5m` | `> 5000ms` (with `>= 10` attempts/5m) | `10m` | `ticket` | Inspect provider status and BullMQ worker backlog. |
| `PushNotificationLatencyCritical` | `push:delivery_latency_ms:p95_5m` | `> 15000ms` (with `>= 10` attempts/5m) | `10m` | `page` | Immediate triage; verify SMS fallback for rural pilot cohorts. |
| `PushNotificationProviderErrorRateHigh` | `push:provider_error_rate:ratio_rate5m` | `> 5%` (with `>= 10` attempts/5m) | `10m` | `ticket` | Break down by `error_class` (`4xx`, `5xx`, `timeout`, `invalid_token`). |
| `PushNotificationProviderErrorRateCritical` | `push:provider_error_rate:ratio_rate5m` | `> 20%` (with `>= 10` attempts/5m) | `5m` | `page` | Check provider outage, rotated credentials, or egress firewall block. |
| `PushNotificationProviderRateLimited` | `push:provider_rate_limit_rate:rate5m` | `> 0.1/s` | `5m` | `ticket` | Throttle BullMQ notification concurrency or inspect retry storms. |

## Privacy & Data Hygiene

Metrics, Prometheus alerts, and worker logs **must never** contain participant
wallet addresses, device push tokens, phone numbers, emails, or notification
message bodies. Only bounded labels (`provider`, `outcome`, `error_class`) and
opaque `jobId` values are permitted.

## Triage Steps

1. **Identify the failing dimension**:
   ```promql
   sum by (provider, outcome, error_class) (
     rate(push_notification_deliveries_total[5m])
   )
   ```
2. **Classify root cause by `error_class`**:
   - **`5xx` or `timeout`**: Check upstream provider status page (Expo Push,
     Firebase Cloud Messaging, APNs). Verify outbound egress connectivity from
     the backend cluster (`infra/k8s/backend-egress-network-policy.yaml`).
   - **`4xx`**: Check push provider credentials/certificates for expiry or
     misconfiguration after a secret rotation.
   - **`rate_limited`**: Inspect the `notifications` BullMQ queue depth and
     dead-letter queue (`backend/src/jobs/deadLetter.ts`) for retry amplification.
   - **`invalid_token`**: Expected at low volume when users uninstall the app;
     if spiking abruptly, verify mobile token registration payload formatting.
3. **Verify trade-critical fallback**:
   - Confirm in-app notifications (`InAppNotification` table) and SMS fallback
     (`backend/src/services/sms.service.ts`) are still delivering for active
     pilot escrow transitions.
4. **Recover & close**:
   - After provider recovery or credential update, monitor
     `push:delivery_latency_ms:p95_5m` and `push:provider_error_rate:ratio_rate5m`
     for at least 15 minutes until both return below warning thresholds.
