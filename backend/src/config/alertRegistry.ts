import type { AlertType } from "../services/alert.service";

/**
 * Routing class for an alert:
 *  - "page"   — wakes on-call immediately (production impact or fund risk).
 *  - "ticket" — filed for same/next-business-day triage, no page.
 *
 * See docs/alert-routing-policy.md for the full severity rubric.
 */
export type AlertRouting = "page" | "ticket";

export interface AlertRegistryEntry {
  routing: AlertRouting;
  /** Runbook every recipient of this alert can open immediately. */
  runbookUrl: string;
  description: string;
  /**
   * Per-alert-type dedupe/grouping window, in ms. Falls back to the
   * service-wide `ALERT_COOLDOWN_MS` when omitted — most alert classes don't
   * need a bespoke window, only the noisy or slow-moving ones do.
   */
  dedupeWindowMs?: number;
}

/**
 * `Record<AlertType, ...>` makes this exhaustive at compile time: adding a
 * new AlertType without a registry entry fails the backend build. A runtime
 * test (`alertRegistry.test.ts`) checks the *content* of every entry
 * (non-empty runbook link, valid routing) so the "no alert ships without a
 * runbook" rule from docs/alert-routing-policy.md holds in CI too.
 */
export const ALERT_REGISTRY: Record<AlertType, AlertRegistryEntry> = {
  db_connection_failure: {
    routing: "page",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "Primary database is unreachable or the connection pool is exhausted.",
  },
  db_pool_saturation: {
    routing: "ticket",
    runbookUrl: "docs/backend.md#5-observability",
    description: "An instance's Prisma connection pool is full or queueing queries; requests may soon fail with P2024.",
  },
  redis_connection_failure: {
    routing: "page",
    runbookUrl: "docs/runbooks/redis-outage-active-settlement.md",
    description:
      "Redis is unreachable, failing auth/settlement paths closed and degrading caching, queues, and rate limiting.",
  },
  redis_token_revocation_eviction_pressure: {
    routing: "page",
    runbookUrl: "docs/runbooks/redis-token-revocation-eviction.md",
    description:
      "Redis memory or eviction pressure threatens token-revocation denylist entries (revoked_jti:*).",
    dedupeWindowMs: 10 * 60_000,
  },
  cache_unavailable: {
    routing: "ticket",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "Cache layer is degraded but the app is serving requests via fallback paths.",
  },
  reconciliation_drift_warning: {
    routing: "ticket",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "On-chain vs. off-chain balance reconciliation drifted past the warning threshold.",
  },
  reconciliation_drift_critical: {
    routing: "page",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "Reconciliation drift crossed the critical threshold — possible fund-accounting bug.",
  },
  reconciliation_job_failure: {
    routing: "page",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "The scheduled reconciliation job itself failed to run or complete.",
  },
  admin_soroban_tx_failure: {
    routing: "page",
    runbookUrl: "docs/admin-tx-failure-alerting.md",
    description: "Admin Soroban submissions are failing repeatedly (bad key, RPC outage, invalid XDR).",
  },
  stellar_fee_congestion: {
    routing: "ticket",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "Stellar network fee estimation detected sustained ledger congestion.",
    // Congestion tends to persist for a while once detected; avoid re-ticketing
    // on every request during the same episode.
    dedupeWindowMs: 15 * 60_000,
  },
  job_missed_heartbeat: {
    routing: "ticket",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "A monitored background job has not reported a heartbeat within its expected interval.",
  },
  job_repeated_failures: {
    routing: "page",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "A background job has failed repeatedly across consecutive runs.",
  },
  job_failure_rate_high: {
    routing: "page",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "A background job's failure rate crossed the alerting threshold.",
  },
  outbox_critical_gaps: {
    routing: "page",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "The outbox scanner found unpublished events past the critical-gap threshold — possible missed settlement actions.",
  },
  outbox_scan_failed: {
    routing: "ticket",
    runbookUrl: "docs/runbooks/incident-response.md#severity-levels",
    description: "The outbox completeness scan itself failed to run or complete.",
  },
  synthetic_probe_failure: {
    routing: "page",
    runbookUrl: "docs/synthetic-probes-policy.md#failure-triage",
    description: "A scheduled staging synthetic probe (auth -> create -> deposit -> release) failed.",
    // Probes run hourly; a 15-minute dedupe window avoids re-paging on
    // every subsequent run while the same underlying break is being fixed.
    dedupeWindowMs: 15 * 60_000,
  },
  evidence_mediator_probe_failure: {
    routing: "page",
    runbookUrl: "docs/synthetic-probes-policy.md#evidence-retrieval-and-mediator-review-probe",
    description:
      "The scheduled evidence retrieval and mediator review synthetic probe failed (dispute queue, evidence metadata, or IPFS range stream).",
    dedupeWindowMs: 15 * 60_000,
  },
  pii_log_leak_detected: {
    routing: "ticket",
    runbookUrl: "docs/pii-log-scanning.md#responding-to-a-scanner-alert",
    description: "The PII log scanner found emails/phone numbers/secrets that survived log redaction.",
    // The scanner runs weekly; suppress repeat pages for the same
    // underlying gap until someone's had a chance to patch the denylist.
    dedupeWindowMs: 24 * 60 * 60_000,
  },
  push_provider_degraded: {
    routing: "ticket",
    runbookUrl: "docs/runbooks/push-notification-delivery.md",
    description: "Push notification delivery latency or provider error rate exceeded threshold.",
    dedupeWindowMs: 15 * 60_000,
  },
  pilot_tx_repeated_failure: {
    routing: "page",
    runbookUrl: "docs/alert-routing-policy.md#pilot-transaction-failure-grouping",
    description: "Repeated pilot transaction failures detected for a cooperative/operation group.",
    // Group bursts per (cooperative, operation, error_class) using details.groupKey
    // and suppress duplicate pages for 10 minutes.
    dedupeWindowMs: 10 * 60_000,
  },
};

export function getAlertRegistryEntry(type: AlertType): AlertRegistryEntry {
  return ALERT_REGISTRY[type];
}
