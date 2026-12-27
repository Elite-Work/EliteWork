import { Counter, Histogram, metrics } from "@opentelemetry/api";

const METER_NAME = "amana-backend";

export type StellarTransactionOutcome =
  | "success"
  | "rpc_error"
  | "contract_panic"
  | "xdr_invalid"
  | "network_error";

export type StellarRpcMethod =
  | "sendTransaction"
  | "simulateTransaction"
  | "prepareTransaction"
  | "getAccount";

export type StellarRpcOutcome = "success" | "error";

export type SorobanRpcHealthStatus = "up" | "down";

/**
 * Outcome of an inbound webhook signature check. `verified` is the only
 * accepting outcome; every other value is a distinct rejection reason, so an
 * alert can distinguish a misconfigured provider from a forgery attempt.
 */
export type WebhookVerificationOutcome =
  | "verified"
  | "unknown_provider"
  | "missing_secret"
  | "missing_signature"
  | "missing_timestamp"
  | "malformed_timestamp"
  | "stale_timestamp"
  | "missing_raw_body"
  | "invalid_signature";

/**
 * What happened to a payout intent. `duplicate` is the one that matters
 * operationally: a non-zero rate means retries are reaching the payout path,
 * and a zero rate after a known incident means the guard was bypassed.
 */
export type PayoutIntentOutcome =
  | "claimed"
  | "duplicate"
  | "submitted"
  | "confirmed"
  | "failed";

export interface StellarMetricsRecorder {
  recordTransactionSubmission(
    operation: string,
    outcome: StellarTransactionOutcome,
    durationMs: number,
  ): void;
  recordRpcCall(
    rpcMethod: StellarRpcMethod,
    outcome: StellarRpcOutcome,
    durationMs: number,
  ): void;
  recordSorobanRpcHealth(
    status: SorobanRpcHealthStatus,
    responseTimeMs: number,
  ): void;
}

let submissionCounter: Counter | undefined;
let submissionDuration: Histogram | undefined;
let rpcDuration: Histogram | undefined;
let sorobanRpcHealthGauge: Counter | undefined;
let sorobanRpcHealthLatency: Histogram | undefined;
let webhookVerificationCounter: Counter | undefined;
let payoutIntentCounter: Counter | undefined;
let settlementRejectionCounter: Counter | undefined;
let customRecorder: StellarMetricsRecorder | null = null;

function getMeter() {
  return metrics.getMeter(METER_NAME);
}

function getSubmissionCounter(): Counter {
  if (!submissionCounter) {
    submissionCounter = getMeter().createCounter(
      "stellar_transaction_submissions_total",
      {
        description: "Total Stellar transaction submission attempts",
      },
    );
  }
  return submissionCounter;
}

function getSubmissionDuration(): Histogram {
  if (!submissionDuration) {
    submissionDuration = getMeter().createHistogram(
      "stellar_transaction_duration_ms",
      {
        description: "Stellar transaction submission latency in milliseconds",
        unit: "ms",
      },
    );
  }
  return submissionDuration;
}

function getRpcDuration(): Histogram {
  if (!rpcDuration) {
    rpcDuration = getMeter().createHistogram("stellar_rpc_duration_ms", {
      description: "Stellar Soroban RPC call latency in milliseconds",
      unit: "ms",
    });
  }
  return rpcDuration;
}

function getSorobanRpcHealthGauge(): Counter {
  if (!sorobanRpcHealthGauge) {
    sorobanRpcHealthGauge = getMeter().createCounter(
      "soroban_rpc_health_checks_total",
      {
        description: "Total Soroban RPC health check results",
      },
    );
  }
  return sorobanRpcHealthGauge;
}

function getSorobanRpcHealthLatency(): Histogram {
  if (!sorobanRpcHealthLatency) {
    sorobanRpcHealthLatency = getMeter().createHistogram(
      "soroban_rpc_health_check_duration_ms",
      {
        description: "Soroban RPC health check latency in milliseconds",
        unit: "ms",
      },
    );
  }
  return sorobanRpcHealthLatency;
}

function getWebhookVerificationCounter(): Counter {
  if (!webhookVerificationCounter) {
    webhookVerificationCounter = getMeter().createCounter(
      "webhook_signature_verifications_total",
      {
        description:
          "Inbound webhook signature verification results, labelled by provider and outcome",
      },
    );
  }
  return webhookVerificationCounter;
}

/**
 * Records one inbound webhook signature check.
 *
 * Alert on a spike in the non-`verified` outcomes: a burst of
 * `invalid_signature` is an attacker probing the endpoint, while a burst of
 * `missing_secret` means a provider was deployed without its secret.
 */
export function recordWebhookSignatureVerification(
  provider: string,
  outcome: WebhookVerificationOutcome,
): void {
  getWebhookVerificationCounter().add(1, { provider, outcome });
}

function getPayoutIntentCounter(): Counter {
  if (!payoutIntentCounter) {
    payoutIntentCounter = getMeter().createCounter("payout_intents_total", {
      description:
        "Payout intent lifecycle transitions, labelled by payout kind and outcome",
    });
  }
  return payoutIntentCounter;
}

/**
 * Records one payout intent transition.
 *
 * Alert on `outcome="duplicate"`: every count is a retry that would have been a
 * second payout without the idempotency guard.
 */
export function recordPayoutIntentOutcome(
  kind: string,
  outcome: PayoutIntentOutcome,
): void {
  getPayoutIntentCounter().add(1, { kind, outcome });
}

function getSettlementRejectionCounter(): Counter {
  if (!settlementRejectionCounter) {
    settlementRejectionCounter = getMeter().createCounter("settlement_rejections_total", {
      description: "Rejected settlement attempts, labelled by payout kind and reason code",
    });
  }
  return settlementRejectionCounter;
}

/** Records one rejected settlement attempt. */
export function recordSettlementRejection(kind: string, reasonCode: string): void {
  getSettlementRejectionCounter().add(1, { kind, reason_code: reasonCode });
}

export function recordTransactionSubmission(
  operation: string,
  outcome: StellarTransactionOutcome,
  durationMs: number,
): void {
  if (customRecorder) {
    customRecorder.recordTransactionSubmission(operation, outcome, durationMs);
    return;
  }

  const labels = { operation, outcome };
  getSubmissionCounter().add(1, labels);
  getSubmissionDuration().record(durationMs, labels);
}

export function recordRpcCall(
  rpcMethod: StellarRpcMethod,
  outcome: StellarRpcOutcome,
  durationMs: number,
): void {
  if (customRecorder) {
    customRecorder.recordRpcCall(rpcMethod, outcome, durationMs);
    return;
  }

  getRpcDuration().record(durationMs, { rpc_method: rpcMethod, outcome });
}

export function classifySubmissionError(error: unknown): StellarTransactionOutcome {
  if (!(error instanceof Error)) {
    return "network_error";
  }

  const message = error.message;
  if (/invalid transaction xdr|xdr/i.test(message)) {
    return "xdr_invalid";
  }
  if (/contract panic/i.test(message)) {
    return "contract_panic";
  }
  if (/rpc error/i.test(message)) {
    return "rpc_error";
  }
  return "network_error";
}

export async function withRpcMetrics<T>(
  rpcMethod: StellarRpcMethod,
  fn: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  try {
    const result = await fn();
    recordRpcCall(rpcMethod, "success", performance.now() - start);
    return result;
  } catch (error) {
    recordRpcCall(rpcMethod, "error", performance.now() - start);
    throw error;
  }
}

export function recordSorobanRpcHealth(
  status: SorobanRpcHealthStatus,
  responseTimeMs: number,
): void {
  if (customRecorder && typeof customRecorder.recordSorobanRpcHealth === "function") {
    customRecorder.recordSorobanRpcHealth(status, responseTimeMs);
    return;
  }

  const labels = { status };
  getSorobanRpcHealthGauge().add(1, labels);
  getSorobanRpcHealthLatency().record(responseTimeMs, labels);
}

/** Vitest/Jest-only hook to assert metric emissions without a live Prometheus endpoint. */
export function __setMetricsRecorderForTests(
  recorder: StellarMetricsRecorder | null,
): void {
  customRecorder = recorder;
}

export function __resetMetricsForTests(): void {
  customRecorder = null;
  submissionCounter = undefined;
  submissionDuration = undefined;
  rpcDuration = undefined;
  sorobanRpcHealthGauge = undefined;
  sorobanRpcHealthLatency = undefined;
  webhookVerificationCounter = undefined;
  payoutIntentCounter = undefined;
}

// ---------------------------------------------------------------------------
// Quote deviation metrics
// ---------------------------------------------------------------------------

let quoteDeviationHistogram: Histogram | undefined;

function getQuoteDeviationHistogram(): Histogram {
  if (!quoteDeviationHistogram) {
    quoteDeviationHistogram = getMeter().createHistogram(
      "path_payment_quote_deviation_bps",
      {
        description: "Deviation of cached quote vs fresh quote in basis points",
        unit: "bps",
      },
    );
  }
  return quoteDeviationHistogram;
}

export function recordQuoteDeviation(
  sourceAssetCode: string,
  deviationBps: number,
): void {
  getQuoteDeviationHistogram().record(deviationBps, { source_asset: sourceAssetCode });
}

// ---------------------------------------------------------------------------
// Reconciliation drift metrics
// ---------------------------------------------------------------------------

let reconciliationDriftCounter: Counter | undefined;
let reconciliationSweepCounter: Counter | undefined;

function getReconciliationDriftCounter(): Counter {
  if (!reconciliationDriftCounter) {
    reconciliationDriftCounter = getMeter().createCounter(
      "reconciliation_drift_total",
      {
        description: "Total number of reconciliation drift detections by severity",
      },
    );
  }
  return reconciliationDriftCounter;
}

function getReconciliationSweepCounter(): Counter {
  if (!reconciliationSweepCounter) {
    reconciliationSweepCounter = getMeter().createCounter(
      "reconciliation_sweeps_total",
      {
        description: "Total reconciliation sweeps completed",
      },
    );
  }
  return reconciliationSweepCounter;
}

export function recordReconciliationDrift(
  severity: "warning" | "critical",
): void {
  getReconciliationDriftCounter().add(1, { severity });
}

export function recordReconciliationSweep(
  outcome: "success" | "failure",
): void {
  getReconciliationSweepCounter().add(1, { outcome });
}

// ---------------------------------------------------------------------------
// Business KPI / product-funnel metrics  (#232)
//
// Tracks the escrow trade lifecycle funnel end-to-end:
//   created → funded → delivered/released → refunded/disputed
//
// Naming convention:
//   amana_trades_<event>_total  — monotonic counters (cardinality-safe labels)
//   amana_trade_time_to_<phase>_ms — histograms for time-between-state durations
//   amana_trade_gmv_usdc        — histogram approximating GMV per trade
//   amana_dispute_rate_window   — gauge fed by a sliding-window dispute-rate alert helper
// ---------------------------------------------------------------------------

export type TradeFunnelEvent =
  | "created"
  | "funded"
  | "delivered"
  | "released"
  | "refunded"
  | "disputed"
  | "expired"
  | "cancelled";

export type DisputeRateAlertOutcome = "ok" | "anomaly_detected";

// ---------------------------------------------------------------------------
// Test helpers for KPI metrics — declared early so the record functions below
// can reference customKpiRecorder (mirrors the Stellar metric test pattern).
// ---------------------------------------------------------------------------

/** Injectable recorder for unit-testing KPI metric calls without a live OTel pipeline. */
export interface KpiMetricsRecorder {
  recordTradeFunnelEvent(event: TradeFunnelEvent): void;
  recordTimeToFund(durationMs: number): void;
  recordTimeToRelease(durationMs: number, outcome: "released" | "refunded"): void;
  recordTradeGmv(amountUsdc: string, outcome: "released" | "refunded"): void;
  recordDisputeRateAnomaly(outcome: DisputeRateAlertOutcome): void;
}

let customKpiRecorder: KpiMetricsRecorder | null = null;

export function __setKpiRecorderForTests(recorder: KpiMetricsRecorder | null): void {
  customKpiRecorder = recorder;
}

// Trade funnel counter — one increment per state transition.
let tradesFunnelCounter: Counter | undefined;

function getTradesFunnelCounter(): Counter {
  if (!tradesFunnelCounter) {
    tradesFunnelCounter = getMeter().createCounter("amana_trades_total", {
      description:
        "Total trade lifecycle transitions by event type. Use to build funnel: created→funded→released/refunded.",
    });
  }
  return tradesFunnelCounter;
}

/**
 * Increment the funnel counter for a lifecycle event.
 * Call at each significant status transition in trade.service.ts / eventHandlers.ts.
 */
export function recordTradeFunnelEvent(event: TradeFunnelEvent): void {
  if (customKpiRecorder) { customKpiRecorder.recordTradeFunnelEvent(event); return; }
  getTradesFunnelCounter().add(1, { event });
}

// Time-to-fund histogram — ms from CREATED to FUNDED.
let timeToFundHistogram: Histogram | undefined;

function getTimeToFundHistogram(): Histogram {
  if (!timeToFundHistogram) {
    timeToFundHistogram = getMeter().createHistogram("amana_trade_time_to_fund_ms", {
      description: "Time from trade creation to escrow funded state, in milliseconds.",
      unit: "ms",
    });
  }
  return timeToFundHistogram;
}

export function recordTimeToFund(durationMs: number): void {
  if (customKpiRecorder) { customKpiRecorder.recordTimeToFund(durationMs); return; }
  getTimeToFundHistogram().record(durationMs);
}

// Time-to-release histogram — ms from FUNDED to COMPLETED (released or refunded).
let timeToReleaseHistogram: Histogram | undefined;

function getTimeToReleaseHistogram(): Histogram {
  if (!timeToReleaseHistogram) {
    timeToReleaseHistogram = getMeter().createHistogram("amana_trade_time_to_release_ms", {
      description:
        "Time from escrow funded to funds released or refunded, in milliseconds. Tracks median settlement speed.",
      unit: "ms",
    });
  }
  return timeToReleaseHistogram;
}

/**
 * Record the time from funding to final settlement (release or refund).
 * `outcome` distinguishes released vs refunded in dashboards.
 */
export function recordTimeToRelease(
  durationMs: number,
  outcome: "released" | "refunded",
): void {
  if (customKpiRecorder) { customKpiRecorder.recordTimeToRelease(durationMs, outcome); return; }
  getTimeToReleaseHistogram().record(durationMs, { outcome });
}

// GMV histogram — approximate gross merchandise value per completed trade (in USDC cents).
// Using integer centusdc (amount * 100) keeps the histogram bucket math integer-safe.
let tradeGmvHistogram: Histogram | undefined;

function getTradeGmvHistogram(): Histogram {
  if (!tradeGmvHistogram) {
    tradeGmvHistogram = getMeter().createHistogram("amana_trade_gmv_usdc_cents", {
      description:
        "Gross merchandise value per completed/released trade in USDC cents (amount * 100). Proxy for revenue scale.",
      unit: "1",
    });
  }
  return tradeGmvHistogram;
}

/**
 * Record the value of a completed trade.
 * @param amountUsdc — string representation from the DB (e.g. "125.50")
 * @param outcome    — whether funds were released or refunded (for label segmentation)
 */
export function recordTradeGmv(
  amountUsdc: string,
  outcome: "released" | "refunded",
): void {
  if (customKpiRecorder) { customKpiRecorder.recordTradeGmv(amountUsdc, outcome); return; }
  const cents = Math.round(parseFloat(amountUsdc) * 100);
  if (Number.isFinite(cents) && cents > 0) {
    getTradeGmvHistogram().record(cents, { outcome });
  }
}

// Dispute-spike anomaly counter — incremented whenever the rolling dispute rate
// exceeds the configured threshold (see recordDisputeRateAnomaly).
let disputeAnomalyCounter: Counter | undefined;

function getDisputeAnomalyCounter(): Counter {
  if (!disputeAnomalyCounter) {
    disputeAnomalyCounter = getMeter().createCounter("amana_dispute_rate_anomalies_total", {
      description:
        "Number of times the rolling dispute-rate window exceeded the anomaly threshold. " +
        "Pair with amana_trades_total{event='disputed'} for rate calculation.",
    });
  }
  return disputeAnomalyCounter;
}

/**
 * Call when a dispute-rate anomaly is detected (e.g. >X% of funded trades in
 * a rolling window are disputed).  The counter drives alerting in Prometheus
 * Alertmanager — a recording rule computes the rate, this counter records each
 * detection event for notification deduplication.
 */
export function recordDisputeRateAnomaly(outcome: DisputeRateAlertOutcome): void {
  if (customKpiRecorder) { customKpiRecorder.recordDisputeRateAnomaly(outcome); return; }
  getDisputeAnomalyCounter().add(1, { outcome });
}

// ---------------------------------------------------------------------------
// Reset helper for KPI metrics test teardown
// ---------------------------------------------------------------------------

export function __resetKpiMetricsForTests(): void {
  customKpiRecorder = null;
  tradesFunnelCounter = undefined;
  timeToFundHistogram = undefined;
  timeToReleaseHistogram = undefined;
  tradeGmvHistogram = undefined;
  disputeAnomalyCounter = undefined;
}

// ---------------------------------------------------------------------------
// SLO SLI metrics (#SLO)
//
// Feeds the SLO recording/alerting rules in infra/prometheus. Each metric is
// the raw numerator/denominator of an SLI; the error budget is computed from
// these in Prometheus (see docs/slo.md for the SLO policy and targets).
// ---------------------------------------------------------------------------

/**
 * Injectable recorder for unit-testing SLO metric calls without a live OTel
 * pipeline (mirrors the KPI/Stellar recorder test pattern).
 */
export interface SloMetricsRecorder {
  recordEventListenerLag(seconds: number): void;
}

let customSloRecorder: SloMetricsRecorder | null = null;

export function __setSloRecorderForTests(recorder: SloMetricsRecorder | null): void {
  customSloRecorder = recorder;
}

export function __resetSloMetricsForTests(): void {
  customSloRecorder = null;
  eventListenerLagHistogram = undefined;
}

// Histogram: how far behind the event listener is, in seconds, behind a freshly
// processed ledger. A histogram (not a gauge) so Prometheus can compute the
// p95 ("event-processing lag" SLO, target p95 < 5 min). Sampled whenever a
// health check computes indexer lag.
let eventListenerLagHistogram: Histogram | undefined;

function getEventListenerLagHistogram(): Histogram {
  if (!eventListenerLagHistogram) {
    eventListenerLagHistogram = getMeter().createHistogram(
      "event_listener_processing_lag_seconds",
      {
        description:
          "Seconds since the most recently processed escrow event was recorded. " +
          "Drives the event-processing-lag SLO (p95 < 5 min).",
        unit: "seconds",
        // `@opentelemetry/api` >=1.7 exposes bucket-boundary hints through the
        // experimental `advice` bag (top-level `explicitBucketBoundaries` was
        // removed from `MetricOptions`).
        advice: {
          explicitBucketBoundaries: [1, 5, 15, 60, 120, 300, 600, 1800, 3600],
        },
      },
    );
  }
  return eventListenerLagHistogram;
}

/**
 * Record the event-processing lag SLI: time since the latest processed event
 * was persisted. A value <= 0 (no events yet / unknown) is treated as 0 so the
 * SLI never reports a spurious negative lag.
 */
export function recordEventListenerLag(seconds: number): void {
  if (customSloRecorder) {
    customSloRecorder.recordEventListenerLag(seconds);
    return;
  }
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  getEventListenerLagHistogram().record(safeSeconds);
}

// ---------------------------------------------------------------------------
// Cooperative pilot metrics (#46)
//
// Per-cooperative / per-region / per-cohort labels for the pilot dashboard
// (infra/grafana/dashboards/pilot-cohort.json). Cardinality is bounded: the
// pilot cohort is a handful of cooperatives, and labels reuse the existing
// low-cardinality funnel event names. See ADR-009.
// ---------------------------------------------------------------------------

export type BulkImportOutcome = "succeeded" | "failed";

/** Injectable recorder for unit-testing pilot metric calls without OTel. */
export interface PilotMetricsRecorder {
  recordCooperativeTradeEvent(cooperative: string, region: string, event: TradeFunnelEvent): void;
  recordCooperativeGmv(cooperative: string, region: string, amountUsdc: string): void;
  recordBulkImport(outcome: BulkImportOutcome, count: number): void;
}

let customPilotRecorder: PilotMetricsRecorder | null = null;

export function __setPilotRecorderForTests(recorder: PilotMetricsRecorder | null): void {
  customPilotRecorder = recorder;
}

export function __resetPilotMetricsForTests(): void {
  customPilotRecorder = null;
  cooperativeTradesCounter = undefined;
  cooperativeGmvHistogram = undefined;
  bulkImportCounter = undefined;
}

let cooperativeTradesCounter: Counter | undefined;

function getCooperativeTradesCounter(): Counter {
  if (!cooperativeTradesCounter) {
    cooperativeTradesCounter = getMeter().createCounter("amana_cooperative_trades_total", {
      description:
        "Pilot trade lifecycle transitions labelled by cooperative, region and event.",
    });
  }
  return cooperativeTradesCounter;
}

/** Increment the per-cooperative funnel counter for one lifecycle event. */
export function recordCooperativeTradeEvent(
  cooperative: string,
  region: string,
  event: TradeFunnelEvent,
): void {
  if (customPilotRecorder) {
    customPilotRecorder.recordCooperativeTradeEvent(cooperative, region, event);
    return;
  }
  getCooperativeTradesCounter().add(1, { cooperative, region, event });
}

let cooperativeGmvHistogram: Histogram | undefined;

function getCooperativeGmvHistogram(): Histogram {
  if (!cooperativeGmvHistogram) {
    cooperativeGmvHistogram = getMeter().createHistogram("amana_cooperative_gmv_usdc_cents", {
      description:
        "Pilot gross merchandise value per trade in USDC cents, labelled by cooperative and region.",
      unit: "1",
    });
  }
  return cooperativeGmvHistogram;
}

/** Record the value of one pilot trade for per-region GMV panels. */
export function recordCooperativeGmv(
  cooperative: string,
  region: string,
  amountUsdc: string,
): void {
  if (customPilotRecorder) {
    customPilotRecorder.recordCooperativeGmv(cooperative, region, amountUsdc);
    return;
  }
  const cents = Math.round(parseFloat(amountUsdc) * 100);
  if (Number.isFinite(cents) && cents > 0) {
    getCooperativeGmvHistogram().record(cents, { cooperative, region });
  }
}

let bulkImportCounter: Counter | undefined;

function getBulkImportCounter(): Counter {
  if (!bulkImportCounter) {
    bulkImportCounter = getMeter().createCounter("amana_bulk_import_total", {
      description: "Bulk-import row outcomes for cooperative onboarding batches.",
    });
  }
  return bulkImportCounter;
}

/** Record how many bulk-import rows succeeded or failed validation. */
export function recordBulkImport(outcome: BulkImportOutcome, count: number): void {
  if (count <= 0) return;
  if (customPilotRecorder) {
    customPilotRecorder.recordBulkImport(outcome, count);
    return;
  }
  getBulkImportCounter().add(count, { outcome });
}

// ---------------------------------------------------------------------------
// Push notification delivery latency & provider error metrics (#852)
//
// Strictly low-cardinality, PII-free labels only (`provider`, `outcome`,
// `error_class`). Never attach userAddress, device push token, or message
// content to metric attributes.
// ---------------------------------------------------------------------------

export type PushNotificationProvider = "expo" | "fcm" | "apns" | "unknown";

export type PushNotificationOutcome =
  | "delivered"
  | "provider_error"
  | "rate_limited"
  | "timeout"
  | "invalid_token"
  | "network_error";

export type PushNotificationErrorClass =
  | "none"
  | "4xx"
  | "5xx"
  | "rate_limited"
  | "timeout"
  | "invalid_token"
  | "network_error";

export interface PushMetricsRecorder {
  recordPushNotificationDelivery(
    provider: PushNotificationProvider,
    outcome: PushNotificationOutcome,
    durationMs: number,
    errorClass: PushNotificationErrorClass,
  ): void;
}

const ALLOWED_PUSH_PROVIDERS: ReadonlySet<string> = new Set(["expo", "fcm", "apns", "unknown"]);

let customPushRecorder: PushMetricsRecorder | null = null;
let pushDeliveriesCounter: Counter | undefined;
let pushDeliveryDurationHistogram: Histogram | undefined;

export function __setPushMetricsRecorderForTests(recorder: PushMetricsRecorder | null): void {
  customPushRecorder = recorder;
}

export function __resetPushMetricsForTests(): void {
  customPushRecorder = null;
  pushDeliveriesCounter = undefined;
  pushDeliveryDurationHistogram = undefined;
}

function getPushDeliveriesCounter(): Counter {
  if (!pushDeliveriesCounter) {
    pushDeliveriesCounter = getMeter().createCounter("push_notification_deliveries_total", {
      description:
        "Push notification delivery attempts labelled by provider, outcome, and error_class.",
    });
  }
  return pushDeliveriesCounter;
}

function getPushDeliveryDurationHistogram(): Histogram {
  if (!pushDeliveryDurationHistogram) {
    pushDeliveryDurationHistogram = getMeter().createHistogram(
      "push_notification_delivery_duration_ms",
      {
        description: "Push notification provider delivery latency in milliseconds.",
        unit: "ms",
        advice: {
          explicitBucketBoundaries: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
        },
      },
    );
  }
  return pushDeliveryDurationHistogram;
}

/** Normalize an arbitrary provider label to a bounded, low-cardinality enum. */
export function normalizePushProvider(provider?: string): PushNotificationProvider {
  const normalized = (provider ?? "unknown").trim().toLowerCase();
  if (ALLOWED_PUSH_PROVIDERS.has(normalized)) {
    return normalized as PushNotificationProvider;
  }
  return "unknown";
}

/**
 * Classify a push provider failure into a bounded outcome + error class without
 * exposing raw provider payloads, device tokens, or participant identifiers.
 */
export function classifyPushProviderError(
  error: unknown,
  statusCode?: number,
): { outcome: PushNotificationOutcome; errorClass: PushNotificationErrorClass } {
  if (statusCode === 429) {
    return { outcome: "rate_limited", errorClass: "rate_limited" };
  }
  if (statusCode !== undefined && statusCode >= 500) {
    return { outcome: "provider_error", errorClass: "5xx" };
  }
  if (statusCode !== undefined && statusCode >= 400) {
    const msg = error instanceof Error ? error.message : String(error ?? "");
    if (/device\s*not\s*registered|invalid\s*token|unregistered/i.test(msg)) {
      return { outcome: "invalid_token", errorClass: "invalid_token" };
    }
    return { outcome: "provider_error", errorClass: "4xx" };
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/timeout|timed out|abort/i.test(message)) {
    return { outcome: "timeout", errorClass: "timeout" };
  }
  if (/rate\s*limit|too\s*many\s*requests|429/i.test(message)) {
    return { outcome: "rate_limited", errorClass: "rate_limited" };
  }
  if (/device\s*not\s*registered|invalid\s*token|unregistered/i.test(message)) {
    return { outcome: "invalid_token", errorClass: "invalid_token" };
  }
  return { outcome: "network_error", errorClass: "network_error" };
}

/**
 * Record one push notification delivery attempt and its end-to-end provider
 * latency. Negative or non-finite durations are clamped to 0.
 */
export function recordPushNotificationDelivery(
  provider: string | undefined,
  outcome: PushNotificationOutcome,
  durationMs: number,
  errorClass: PushNotificationErrorClass = outcome === "delivered" ? "none" : "network_error",
): void {
  const safeProvider = normalizePushProvider(provider);
  const safeDurationMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;

  if (customPushRecorder) {
    customPushRecorder.recordPushNotificationDelivery(
      safeProvider,
      outcome,
      safeDurationMs,
      errorClass,
    );
    return;
  }

  getPushDeliveriesCounter().add(1, {
    provider: safeProvider,
    outcome,
    error_class: errorClass,
  });
  getPushDeliveryDurationHistogram().record(safeDurationMs, {
    provider: safeProvider,
    outcome,
  });
}

// ---------------------------------------------------------------------------
// Path-payment quote success and slippage rejection metrics (#845)
//
// Low-cardinality payment-route telemetry labelled only by bounded source_asset
// code and outcome. Never attach participant identifiers, trade IDs, or issuers.
// ---------------------------------------------------------------------------

export type PathPaymentQuoteOutcome =
  | "success"
  | "cache_hit"
  | "empty_routes"
  | "circuit_open"
  | "error";

export type PathPaymentSlippageOutcome = "accepted" | "rejected" | "invalid";

export interface PathPaymentMetricsRecorder {
  recordPathPaymentQuoteOutcome(
    sourceAsset: string,
    outcome: PathPaymentQuoteOutcome,
    durationMs: number,
  ): void;
  recordPathPaymentSlippageCheck(
    sourceAsset: string,
    outcome: PathPaymentSlippageOutcome,
    deviationBps: number | undefined,
  ): void;
}

let customPathPaymentRecorder: PathPaymentMetricsRecorder | null = null;
let pathPaymentQuotesCounter: Counter | undefined;
let pathPaymentQuoteDurationHistogram: Histogram | undefined;
let pathPaymentSlippageCounter: Counter | undefined;

export function __setPathPaymentRecorderForTests(
  recorder: PathPaymentMetricsRecorder | null,
): void {
  customPathPaymentRecorder = recorder;
}

export function __resetPathPaymentMetricsForTests(): void {
  customPathPaymentRecorder = null;
  pathPaymentQuotesCounter = undefined;
  pathPaymentQuoteDurationHistogram = undefined;
  pathPaymentSlippageCounter = undefined;
  quoteDeviationHistogram = undefined;
}

/**
 * Bound source asset codes to Stellar-style short alphanumeric symbols (1-12 chars)
 * so malformed inputs or addresses can never leak into Prometheus labels.
 */
export function normalizeSourceAssetLabel(sourceAssetCode: string): string {
  const trimmed = sourceAssetCode.trim();
  if (/^[A-Za-z0-9]{1,12}$/.test(trimmed)) {
    return trimmed;
  }
  return "OTHER";
}

function getPathPaymentQuotesCounter(): Counter {
  if (!pathPaymentQuotesCounter) {
    pathPaymentQuotesCounter = getMeter().createCounter(
      "path_payment_quotes_total",
      {
        description:
          "Total path-payment quote attempts labelled by bounded source_asset and outcome.",
      },
    );
  }
  return pathPaymentQuotesCounter;
}

function getPathPaymentQuoteDurationHistogram(): Histogram {
  if (!pathPaymentQuoteDurationHistogram) {
    pathPaymentQuoteDurationHistogram = getMeter().createHistogram(
      "path_payment_quote_duration_ms",
      {
        description:
          "Latency of path-payment quote lookups in milliseconds, labelled by source_asset and outcome.",
        unit: "ms",
        advice: {
          explicitBucketBoundaries: [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000],
        },
      },
    );
  }
  return pathPaymentQuoteDurationHistogram;
}

function getPathPaymentSlippageCounter(): Counter {
  if (!pathPaymentSlippageCounter) {
    pathPaymentSlippageCounter = getMeter().createCounter(
      "path_payment_slippage_checks_total",
      {
        description:
          "Total path-payment slippage guard evaluations labelled by source_asset and outcome.",
      },
    );
  }
  return pathPaymentSlippageCounter;
}

export function recordPathPaymentQuoteOutcome(
  sourceAssetCode: string,
  outcome: PathPaymentQuoteOutcome,
  durationMs = 0,
): void {
  const sourceAsset = normalizeSourceAssetLabel(sourceAssetCode);
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;

  if (customPathPaymentRecorder) {
    customPathPaymentRecorder.recordPathPaymentQuoteOutcome(
      sourceAsset,
      outcome,
      safeDuration,
    );
    return;
  }

  const labels = { source_asset: sourceAsset, outcome };
  getPathPaymentQuotesCounter().add(1, labels);
  getPathPaymentQuoteDurationHistogram().record(safeDuration, labels);
}

export function recordPathPaymentSlippageCheck(
  sourceAssetCode: string,
  outcome: PathPaymentSlippageOutcome,
  deviationBps?: number,
): void {
  const sourceAsset = normalizeSourceAssetLabel(sourceAssetCode);
  const safeDeviation =
    deviationBps !== undefined && Number.isFinite(deviationBps) && deviationBps >= 0
      ? deviationBps
      : undefined;

  if (customPathPaymentRecorder) {
    customPathPaymentRecorder.recordPathPaymentSlippageCheck(
      sourceAsset,
      outcome,
      safeDeviation,
    );
    return;
  }

  getPathPaymentSlippageCounter().add(1, {
    source_asset: sourceAsset,
    outcome,
  });

  if (safeDeviation !== undefined) {
    recordQuoteDeviation(sourceAsset, safeDeviation);
  }
}

// ---------------------------------------------------------------------------
// Redis token-revocation eviction pressure metrics (#844)
//
// Monitors Redis memory saturation and eviction pressure protecting
// `revoked_jti:*`, `token_version:*`, and `admin_session:*` security keys.
// Labels carry only normalized eviction policy and pressure level; never JTIs,
// wallet addresses, or token payloads.
// ---------------------------------------------------------------------------

export const REDIS_REVOCATION_MEMORY_WARNING_RATIO = 0.75;
export const REDIS_REVOCATION_MEMORY_CRITICAL_RATIO = 0.88;
export const REDIS_REVOCATION_UNSAFE_POLICY_MEMORY_WARNING_RATIO = 0.65;
export const REDIS_REVOCATION_ENTRIES_WARNING_COUNT = 50_000;

export type RedisEvictionPolicy =
  | "noeviction"
  | "volatile-lru"
  | "allkeys-lru"
  | "volatile-lfu"
  | "allkeys-lfu"
  | "volatile-random"
  | "allkeys-random"
  | "volatile-ttl"
  | "unknown";

export type RedisRevocationPressureLevel = "ok" | "warning" | "critical";

export interface RedisRevocationPressureSample {
  /** Redis used_memory / maxmemory ratio in [0, 1]. */
  memoryUtilizationRatio: number;
  /** Number of keys evicted since the previous sample (0 if none). */
  evictedKeysDelta: number;
  /** Approximate count of active revocation / session security entries. */
  revokedEntryCount: number;
  /** Configured Redis maxmemory-policy string. */
  evictionPolicy: string;
}

export interface RedisRevocationPressureEvaluation {
  level: RedisRevocationPressureLevel;
  policy: RedisEvictionPolicy;
  memoryUtilizationRatio: number;
  evictedKeysDelta: number;
  revokedEntryCount: number;
  reason: string;
}

export interface RedisRevocationMetricsRecorder {
  recordRedisRevocationPressure(evaluation: RedisRevocationPressureEvaluation): void;
}

const KNOWN_REDIS_EVICTION_POLICIES: ReadonlySet<RedisEvictionPolicy> = new Set([
  "noeviction",
  "volatile-lru",
  "allkeys-lru",
  "volatile-lfu",
  "allkeys-lfu",
  "volatile-random",
  "allkeys-random",
  "volatile-ttl",
]);

let customRedisRevocationRecorder: RedisRevocationMetricsRecorder | null = null;
let redisRevocationMemoryHistogram: Histogram | undefined;
let redisRevocationEntriesHistogram: Histogram | undefined;
let redisRevocationPressureCounter: Counter | undefined;

export function __setRedisRevocationRecorderForTests(
  recorder: RedisRevocationMetricsRecorder | null,
): void {
  customRedisRevocationRecorder = recorder;
}

export function __resetRedisRevocationMetricsForTests(): void {
  customRedisRevocationRecorder = null;
  redisRevocationMemoryHistogram = undefined;
  redisRevocationEntriesHistogram = undefined;
  redisRevocationPressureCounter = undefined;
}

export function normalizeRedisEvictionPolicy(raw: string): RedisEvictionPolicy {
  const normalized = raw.trim().toLowerCase() as RedisEvictionPolicy;
  return KNOWN_REDIS_EVICTION_POLICIES.has(normalized) ? normalized : "unknown";
}

export function evaluateRedisRevocationPressure(
  sample: RedisRevocationPressureSample,
): RedisRevocationPressureEvaluation {
  const policy = normalizeRedisEvictionPolicy(sample.evictionPolicy);
  const memoryUtilizationRatio = Number.isFinite(sample.memoryUtilizationRatio)
    ? Math.min(1, Math.max(0, sample.memoryUtilizationRatio))
    : 0;
  const evictedKeysDelta =
    Number.isFinite(sample.evictedKeysDelta) && sample.evictedKeysDelta > 0
      ? Math.floor(sample.evictedKeysDelta)
      : 0;
  const revokedEntryCount =
    Number.isFinite(sample.revokedEntryCount) && sample.revokedEntryCount > 0
      ? Math.floor(sample.revokedEntryCount)
      : 0;

  if (evictedKeysDelta > 0 && revokedEntryCount > 0) {
    return {
      level: "critical",
      policy,
      memoryUtilizationRatio,
      evictedKeysDelta,
      revokedEntryCount,
      reason: "evictions_detected_with_active_revocations",
    };
  }

  if (memoryUtilizationRatio >= REDIS_REVOCATION_MEMORY_CRITICAL_RATIO) {
    return {
      level: "critical",
      policy,
      memoryUtilizationRatio,
      evictedKeysDelta,
      revokedEntryCount,
      reason: "memory_utilization_critical",
    };
  }

  const isEvictingPolicy = policy !== "noeviction" && policy !== "unknown";
  if (
    isEvictingPolicy &&
    memoryUtilizationRatio >= REDIS_REVOCATION_UNSAFE_POLICY_MEMORY_WARNING_RATIO
  ) {
    return {
      level: "warning",
      policy,
      memoryUtilizationRatio,
      evictedKeysDelta,
      revokedEntryCount,
      reason: "unsafe_eviction_policy_under_memory_pressure",
    };
  }

  if (memoryUtilizationRatio >= REDIS_REVOCATION_MEMORY_WARNING_RATIO) {
    return {
      level: "warning",
      policy,
      memoryUtilizationRatio,
      evictedKeysDelta,
      revokedEntryCount,
      reason: "memory_utilization_warning",
    };
  }

  if (revokedEntryCount >= REDIS_REVOCATION_ENTRIES_WARNING_COUNT) {
    return {
      level: "warning",
      policy,
      memoryUtilizationRatio,
      evictedKeysDelta,
      revokedEntryCount,
      reason: "revocation_entry_count_high",
    };
  }

  return {
    level: "ok",
    policy,
    memoryUtilizationRatio,
    evictedKeysDelta,
    revokedEntryCount,
    reason: "healthy",
  };
}

function getRedisRevocationMemoryHistogram(): Histogram {
  if (!redisRevocationMemoryHistogram) {
    redisRevocationMemoryHistogram = getMeter().createHistogram(
      "redis_token_revocation_memory_utilization_ratio",
      {
        description:
          "Redis memory utilization ratio (used/max) sampled for token-revocation eviction protection.",
        unit: "1",
        advice: {
          explicitBucketBoundaries: [0.25, 0.5, 0.65, 0.75, 0.85, 0.88, 0.95, 1.0],
        },
      },
    );
  }
  return redisRevocationMemoryHistogram;
}

function getRedisRevocationEntriesHistogram(): Histogram {
  if (!redisRevocationEntriesHistogram) {
    redisRevocationEntriesHistogram = getMeter().createHistogram(
      "redis_token_revocation_active_entries",
      {
        description:
          "Approximate count of active token-revocation entries stored in Redis.",
        unit: "1",
        advice: {
          explicitBucketBoundaries: [100, 1000, 5000, 10000, 25000, 50000, 100000],
        },
      },
    );
  }
  return redisRevocationEntriesHistogram;
}

function getRedisRevocationPressureCounter(): Counter {
  if (!redisRevocationPressureCounter) {
    redisRevocationPressureCounter = getMeter().createCounter(
      "redis_token_revocation_eviction_pressure_total",
      {
        description:
          "Token-revocation eviction pressure evaluations labelled by severity level and Redis eviction policy.",
      },
    );
  }
  return redisRevocationPressureCounter;
}

export function recordRedisRevocationPressure(
  sample: RedisRevocationPressureSample,
): RedisRevocationPressureEvaluation {
  const evaluation = evaluateRedisRevocationPressure(sample);

  if (customRedisRevocationRecorder) {
    customRedisRevocationRecorder.recordRedisRevocationPressure(evaluation);
    return evaluation;
  }

  getRedisRevocationMemoryHistogram().record(evaluation.memoryUtilizationRatio, {
    policy: evaluation.policy,
  });
  getRedisRevocationEntriesHistogram().record(evaluation.revokedEntryCount, {
    policy: evaluation.policy,
  });
  getRedisRevocationPressureCounter().add(1, {
    level: evaluation.level,
    policy: evaluation.policy,
  });

  return evaluation;
}

// ---------------------------------------------------------------------------
// IPFS evidence retrieval vs. pinning availability metrics (#843)
//
// Tracks evidence gateway retrieval separately from Pinata upload/pinning so
// gateway or CDN failures are detected even when pinning remains healthy.
// Never attach CIDs, filenames, trade IDs, or participant identifiers as labels.
// ---------------------------------------------------------------------------

export type IpfsPinningOutcome = "success" | "timeout" | "circuit_open" | "error";

export type IpfsRetrievalOutcome =
  | "success"
  | "timeout"
  | "circuit_open"
  | "gateway_error";

export type IpfsRetrievalPhase = "headers" | "body";

export interface IpfsAvailabilityMetricsRecorder {
  recordIpfsPinningAttempt(outcome: IpfsPinningOutcome, durationMs: number): void;
  recordIpfsRetrievalAttempt(
    outcome: IpfsRetrievalOutcome,
    phase: IpfsRetrievalPhase,
    durationMs: number,
  ): void;
}

let customIpfsRecorder: IpfsAvailabilityMetricsRecorder | null = null;
let ipfsPinningCounter: Counter | undefined;
let ipfsPinningDurationHistogram: Histogram | undefined;
let ipfsRetrievalCounter: Counter | undefined;
let ipfsRetrievalDurationHistogram: Histogram | undefined;

export function __setIpfsMetricsRecorderForTests(
  recorder: IpfsAvailabilityMetricsRecorder | null,
): void {
  customIpfsRecorder = recorder;
}

export function __resetIpfsMetricsForTests(): void {
  customIpfsRecorder = null;
  ipfsPinningCounter = undefined;
  ipfsPinningDurationHistogram = undefined;
  ipfsRetrievalCounter = undefined;
  ipfsRetrievalDurationHistogram = undefined;
}

function getIpfsPinningCounter(): Counter {
  if (!ipfsPinningCounter) {
    ipfsPinningCounter = getMeter().createCounter("ipfs_pinning_requests_total", {
      description:
        "Total IPFS evidence pinning (upload) attempts labelled by outcome.",
    });
  }
  return ipfsPinningCounter;
}

function getIpfsPinningDurationHistogram(): Histogram {
  if (!ipfsPinningDurationHistogram) {
    ipfsPinningDurationHistogram = getMeter().createHistogram(
      "ipfs_pinning_duration_ms",
      {
        description:
          "IPFS evidence pinning (upload) duration in milliseconds, labelled by outcome.",
        unit: "ms",
        advice: {
          explicitBucketBoundaries: [100, 250, 500, 1000, 2500, 5000, 10000, 30000],
        },
      },
    );
  }
  return ipfsPinningDurationHistogram;
}

function getIpfsRetrievalCounter(): Counter {
  if (!ipfsRetrievalCounter) {
    ipfsRetrievalCounter = getMeter().createCounter(
      "ipfs_evidence_retrieval_requests_total",
      {
        description:
          "Total IPFS evidence gateway retrieval attempts labelled by outcome and phase.",
      },
    );
  }
  return ipfsRetrievalCounter;
}

function getIpfsRetrievalDurationHistogram(): Histogram {
  if (!ipfsRetrievalDurationHistogram) {
    ipfsRetrievalDurationHistogram = getMeter().createHistogram(
      "ipfs_evidence_retrieval_duration_ms",
      {
        description:
          "IPFS evidence gateway retrieval duration in milliseconds, labelled by outcome and phase.",
        unit: "ms",
        advice: {
          explicitBucketBoundaries: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000],
        },
      },
    );
  }
  return ipfsRetrievalDurationHistogram;
}

export function recordIpfsPinningAttempt(
  outcome: IpfsPinningOutcome,
  durationMs: number,
): void {
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  if (customIpfsRecorder) {
    customIpfsRecorder.recordIpfsPinningAttempt(outcome, safeDuration);
    return;
  }
  const labels = { outcome };
  getIpfsPinningCounter().add(1, labels);
  getIpfsPinningDurationHistogram().record(safeDuration, labels);
}

export function recordIpfsRetrievalAttempt(
  outcome: IpfsRetrievalOutcome,
  phase: IpfsRetrievalPhase,
  durationMs: number,
): void {
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  if (customIpfsRecorder) {
    customIpfsRecorder.recordIpfsRetrievalAttempt(outcome, phase, safeDuration);
    return;
  }
  const labels = { outcome, phase };
  getIpfsRetrievalCounter().add(1, labels);
  getIpfsRetrievalDurationHistogram().record(safeDuration, labels);
}

// ---------------------------------------------------------------------------
// Escrow settlement confirmation latency metrics (#842)
//
// Tracks time from settlement transaction submission to on-chain confirmation
// (in seconds), labelled only by normalized payout kind and outcome. Never
// attach trade IDs, tx hashes, or participant identifiers to metric labels.
// ---------------------------------------------------------------------------

export type SettlementConfirmationOutcome = "confirmed" | "failed" | "timeout";

export interface SettlementConfirmationMetricsRecorder {
  recordEscrowSettlementConfirmationLatency(
    kind: string,
    outcome: SettlementConfirmationOutcome,
    latencySeconds: number,
  ): void;
}

let customSettlementConfirmationRecorder:
  | SettlementConfirmationMetricsRecorder
  | null = null;
let settlementConfirmationLatencyHistogram: Histogram | undefined;
let settlementConfirmationsCounter: Counter | undefined;

export function __setSettlementConfirmationRecorderForTests(
  recorder: SettlementConfirmationMetricsRecorder | null,
): void {
  customSettlementConfirmationRecorder = recorder;
}

export function __resetSettlementConfirmationMetricsForTests(): void {
  customSettlementConfirmationRecorder = null;
  settlementConfirmationLatencyHistogram = undefined;
  settlementConfirmationsCounter = undefined;
}

export function normalizeSettlementKindLabel(rawKind: string): string {
  const trimmed = rawKind.trim().toLowerCase();
  if (/^[a-z0-9_-]{1,32}$/.test(trimmed)) {
    return trimmed;
  }
  return "other";
}

function getSettlementConfirmationLatencyHistogram(): Histogram {
  if (!settlementConfirmationLatencyHistogram) {
    settlementConfirmationLatencyHistogram = getMeter().createHistogram(
      "escrow_settlement_confirmation_latency_seconds",
      {
        description:
          "Elapsed seconds from escrow settlement submission to on-chain confirmation, labelled by kind and outcome.",
        unit: "seconds",
        advice: {
          explicitBucketBoundaries: [1, 2, 5, 10, 15, 30, 60, 120, 300, 600],
        },
      },
    );
  }
  return settlementConfirmationLatencyHistogram;
}

function getSettlementConfirmationsCounter(): Counter {
  if (!settlementConfirmationsCounter) {
    settlementConfirmationsCounter = getMeter().createCounter(
      "escrow_settlement_confirmations_total",
      {
        description:
          "Total escrow settlement confirmation observations labelled by kind and outcome.",
      },
    );
  }
  return settlementConfirmationsCounter;
}

export function recordEscrowSettlementConfirmationLatency(
  kind: string,
  outcome: SettlementConfirmationOutcome,
  latencySeconds: number,
): void {
  const normalizedKind = normalizeSettlementKindLabel(kind);
  const safeLatency =
    Number.isFinite(latencySeconds) && latencySeconds > 0 ? latencySeconds : 0;

  if (customSettlementConfirmationRecorder) {
    customSettlementConfirmationRecorder.recordEscrowSettlementConfirmationLatency(
      normalizedKind,
      outcome,
      safeLatency,
    );
    return;
  }

  const labels = { kind: normalizedKind, outcome };
  getSettlementConfirmationsCounter().add(1, labels);
  getSettlementConfirmationLatencyHistogram().record(safeLatency, labels);
}
