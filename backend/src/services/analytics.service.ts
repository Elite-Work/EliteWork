import { appLogger } from "../middleware/logger";

export type AnalyticsEventName =
  | "trade.created"
  | "trade.funded"
  | "trade.confirmed"
  | "trade.disputed"
  | "trade.resolved"
  | "trade.cancelled"
  | "user.registered"
  | "user.connected_wallet";

export interface AnalyticsEvent {
  event: AnalyticsEventName;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

const REDACTED = "[REDACTED]";

const SENSITIVE_KEY_FRAGMENTS = [
  "email",
  "name",
  "firstname",
  "lastname",
  "address",
  "phone",
  "wallet",
  "token",
  "jwt",
  "session",
  "tradeid",
  "tradehash",
  "tradereference",
  "tradesignature",
  "peerid",
  "peerwallet",
  "userid",
  "accountid",
  "publickey",
  "privatekey",
  "seedphrase",
  "mnemonic",
  "txhash",
  "transactionhash",
  "escrowid",
  "orderid",
  "authorization",
  "password",
  "ip",
];

const WALLET_PATTERN = /\b0x[a-fA-F0-9]{40}\b|\b[GS][A-Z2-7]{55}\b|\b[46][a-zA-Z0-9]{48,56}\b/;
const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const EMAIL_PATTERN = /\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (normalized === "ip" || normalized.endsWith("clientip") || normalized.endsWith("remoteip")) {
    return true;
  }
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (
      WALLET_PATTERN.test(value) ||
      UUID_PATTERN.test(value) ||
      EMAIL_PATTERN.test(value)
    ) {
      return REDACTED;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value !== null && typeof value === "object") {
    return sanitizeAnalyticsMetadata(value as Record<string, unknown>);
  }
  return value;
}

/**
 * Remove wallet, account, peer, and trade identifiers from metadata.
 * Sensitive keys are replaced with a fixed marker; identifier-shaped values
 * embedded in otherwise-safe fields are redacted too.
 */
export function sanitizeAnalyticsMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    safe[key] = isSensitiveKey(key) ? REDACTED : sanitizeValue(value);
  }
  return safe;
}

export class AnalyticsService {
  /**
   * Fire-and-forget event tracking. Never throws — errors are logged only.
   *
   * `userId` and `tradeId` remain in the signature for call-site compatibility
   * but are intentionally NOT included in the emitted payload or persisted
   * event (issue #816). Analytics events are keyed by event name and optional
   * non-identifying metadata only.
   */
  track(
    event: AnalyticsEventName,
    _userId?: string,
    _tradeId?: string,
    metadata?: Record<string, unknown>,
  ): void {
    const safeMetadata = metadata ? sanitizeAnalyticsMetadata(metadata) : undefined;
    const payload: AnalyticsEvent = {
      event,
      timestamp: new Date().toISOString(),
      ...(safeMetadata !== undefined && { metadata: safeMetadata }),
    };

    // Structured log — picked up by any log aggregator
    appLogger.info({ analytics: payload }, "analytics_event");

    // Optional Postgres persistence (best-effort, override persistEvent to enable)
    this.persistEvent(payload).catch((err: unknown) =>
      appLogger.warn({ err, event }, "analytics_event: db write failed"),
    );
  }

  /**
   * Override in production to persist to Postgres once an AnalyticsEvent
   * table exists in the schema. The default is a no-op so the service works
   * without a DB migration.
   */
  protected async persistEvent(_event: AnalyticsEvent): Promise<void> {
    // no-op by default
  }
}

export const analyticsService = new AnalyticsService();
