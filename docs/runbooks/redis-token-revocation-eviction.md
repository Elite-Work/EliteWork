# Redis Token-Revocation Eviction Pressure Runbook

Use this runbook when Prometheus alerts fire from
[`infra/prometheus/redis-token-revocation-eviction-rules.yml`](../../infra/prometheus/redis-token-revocation-eviction-rules.yml)
or when `redis_token_revocation_eviction_pressure` is dispatched via `AlertService`.

## Why This Matters (Security Impact)

Amana stores JWT revocation and session-security keys in Redis (`backend/src/services/auth.service.ts` and `backend/src/services/adminSession.service.ts`):

- `revoked_jti:<jti>` — denylist entries with TTL matching remaining token lifetime.
- `token_version:<wallet>` — per-wallet generation counters for bulk revocation.
- `admin_session:<jti>` / `admin_sessions:<wallet>` — device-bound admin sessions.

If Redis reaches `maxmemory` under an evicting policy (`volatile-lru`, `allkeys-lru`, `volatile-ttl`, etc.), **evicting a `revoked_jti:*` entry silently re-enables a revoked JWT** until its original `exp` timestamp. Under `noeviction`, writes fail and auth fails closed with `503` (safe, but availability-impacting).

## Ownership and Escalation

| Role | Responsibility |
| --- | --- |
| **Primary Owner** | Security & Platform On-Call (`security-platform-oncall`) |
| **Secondary Owner** | Backend Reliability Lead |
| **Escalation** | Incident Commander (see [incident-response.md](./incident-response.md#escalation-matrix)) |

## Signals and Thresholds

| Alert | Condition | Duration | Routing | Meaning |
| --- | --- | --- | --- | --- |
| `RedisTokenRevocationMemoryWarning` | `redis:memory_utilization:ratio >= 0.75` | `5m` | `ticket` | Redis approaching memory pressure; audit keyspace growth |
| `RedisTokenRevocationMemoryCritical` | `redis:memory_utilization:ratio >= 0.88` | `2m` | `page` | Imminent OOM or eviction risk for token-revocation keys |
| `RedisTokenRevocationEvictionDetected` | `redis:evicted_keys:rate5m > 0` OR critical pressure counter > 0 | `1m` | `page` | Active key eviction detected — potential revocation bypass |

## Privacy and Telemetry Hygiene

- All revocation-pressure metrics (`redis_token_revocation_memory_utilization_ratio`, `redis_token_revocation_active_entries`, `redis_token_revocation_eviction_pressure_total`) carry only low-cardinality labels (`policy`, `level`).
- Never log or attach raw JWTs, `jti` values, wallet addresses, or user emails in alerts, metrics, or incident tickets.

## Triage Steps

1. **Inspect Redis memory and eviction policy**:
   ```bash
   redis-cli -h <primary_endpoint> INFO memory
   redis-cli -h <primary_endpoint> INFO stats | grep -E "evicted_keys|expired_keys"
   redis-cli -h <primary_endpoint> CONFIG GET maxmemory-policy
   ```
   - Confirm `maxmemory-policy` is `noeviction` on instances holding `revoked_jti:*` and `token_version:*`.
2. **Identify which key prefixes consume memory (without dumping values)**:
   ```bash
   redis-cli -h <primary_endpoint> --memkeys --samples 1000
   ```
   - Check whether non-security caches (`quote:path:*`, `cache:*`, `idempotency:*`) or stuck BullMQ queues (`bull:*`) are crowding out auth revocation keys.
3. **Mitigate memory pressure**:
   - Flush **only** non-critical cache prefixes (e.g., `quote:path:*`) — **never** run `FLUSHDB`/`FLUSHALL` or delete `revoked_jti:*`, `token_version:*`, `admin_session:*`, or `clawback:lock:*`.
   - Scale Redis memory limit in `infra/k8s/redis-deployment.yaml` or ElastiCache node type in `infra/terraform/modules/redis/main.tf`.
   - For long-term isolation, separate security auth state (`revoked_jti:*`, `token_version:*`, `admin_session:*`) onto a dedicated `noeviction` Redis instance.
4. **If `RedisTokenRevocationEvictionDetected` fired with `evicted_keys > 0`**:
   - Treat as a **security incident**: check if any admin or high-risk revocations occurred in the last 24h via `AdminActionAudit`.
   - Use `POST /api/admin/sessions/revoke-all` (`AuthService.bumpTokenVersion`) for affected wallets after memory headroom is restored, because `token_version:*` invalidates all prior tokens regardless of individual `revoked_jti:*` entries.
   - If Redis becomes unreachable during mitigation, follow [redis-outage-active-settlement.md](./redis-outage-active-settlement.md).
