type AnalyticsPayload = Record<string, unknown>;

type AnalyticsEvent = {
  eventName: string;
  payload?: AnalyticsPayload;
};

const REDACTED = "[REDACTED]";

// Key fragments are compared against the normalized key (lowercase, no
// separators) so `tradeId`, `trade_id`, and `trade-id` are all covered.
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
];
const SENSITIVE_EXACT_KEYS = new Set(["ip"]);

const EMAIL_REGEX = /\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/;
const IP_REGEX = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
const WALLET_REGEX =
  /\b0x[a-fA-F0-9]{40}\b|\b[GS][A-Z2-7]{55}\b|\b[46][a-zA-Z0-9]{48,56}\b/;
const UUID_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SENSITIVE_EXACT_KEYS.has(normalized) || normalized.endsWith("ip")) {
    return true;
  }
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function containsSensitiveValue(value: string): boolean {
  return (
    EMAIL_REGEX.test(value) ||
    IP_REGEX.test(value) ||
    WALLET_REGEX.test(value) ||
    UUID_REGEX.test(value)
  );
}

function scrubValue(value: unknown): unknown {
  if (typeof value === "string") {
    return containsSensitiveValue(value) ? REDACTED : value;
  }

  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(scrubValue);
  }

  if (typeof value === "object") {
    return scrubProperties(value as AnalyticsPayload);
  }

  return REDACTED;
}

export function scrubProperties(payload: AnalyticsPayload): AnalyticsPayload {
  return Object.entries(payload).reduce<AnalyticsPayload>((acc, [key, value]) => {
    if (isSensitiveKey(key)) {
      acc[key] = REDACTED;
    } else {
      acc[key] = scrubValue(value);
    }
    return acc;
  }, {});
}

const ID_PARENT_SEGMENTS = new Set([
  "trades",
  "disputes",
  "evidence",
  "streams",
  "webhooks",
  "goals",
  "vaults",
  "users",
  "cooperatives",
  "manifests",
  "manifest",
]);
const STATIC_SEGMENTS = new Set([
  "stats",
  "bulk",
  "search",
  "history",
  "bulk-import",
  "preview",
  "clawback",
  "audit",
  "pilot-register",
  "health",
  "balance",
  "quote",
  "transition",
  "notes",
  "watchlist",
  "export",
  "import",
  "list",
  "create",
  "overview",
]);

/**
 * Remove query strings and identifier-shaped path segments from an API
 * endpoint before it is attached to an analytics event.
 */
export function sanitizeEndpoint(endpoint: string): string {
  let origin = "";
  let path = endpoint;
  if (/^https?:\/\//i.test(endpoint)) {
    try {
      const parsed = new URL(endpoint);
      origin = parsed.origin;
      path = parsed.pathname;
    } catch {
      return REDACTED;
    }
  }
  path = path.split(/[?#]/)[0] || "/";
  const parts = path.split("/");
  const sanitized = parts.map((segment, index) => {
    if (!segment) return segment;
    if (
      UUID_REGEX.test(segment) ||
      WALLET_REGEX.test(segment) ||
      /^\d+$/.test(segment) ||
      segment.length >= 20
    ) {
      return ":id";
    }
    const parent = (parts[index - 1] ?? "").toLowerCase();
    if (ID_PARENT_SEGMENTS.has(parent) && !STATIC_SEGMENTS.has(segment.toLowerCase())) {
      return ":id";
    }
    return segment;
  });
  return `${origin}${sanitized.join("/")}`;
}

function getAnalyticsProvider(): "plausible" | "custom" | "noop" {
  const provider = process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER;
  if (provider === "plausible") return "plausible";
  if (provider === "custom") return "custom";
  return "noop";
}

function getAnalyticsEndpoint(): string | undefined {
  return process.env.NEXT_PUBLIC_ANALYTICS_ENDPOINT;
}

function sendToPlausible(eventName: string, payload: AnalyticsPayload) {
  if (typeof window === "undefined" || typeof window.plausible !== "function") {
    return;
  }

  window.plausible(eventName, {
    props: scrubProperties(payload),
  });
}

function sendToCustomEndpoint(eventName: string, payload: AnalyticsPayload) {
  const endpoint = getAnalyticsEndpoint();
  if (typeof navigator === "undefined" || typeof endpoint !== "string" || !endpoint) {
    return;
  }

  const payloadString = JSON.stringify({ eventName, payload: scrubProperties(payload), timestamp: new Date().toISOString() });
  const blob = new Blob([payloadString], { type: "application/json" });

  if (!navigator.sendBeacon(endpoint, blob)) {
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payloadString,
      keepalive: true,
    }).catch(() => {
      /* best effort only */
    });
  }
}

function publishEvent(event: AnalyticsEvent): void {
  const payload = event.payload ?? {};
  const provider = getAnalyticsProvider();

  if (provider === "plausible") {
    sendToPlausible(event.eventName, payload);
    return;
  }

  if (provider === "custom") {
    sendToCustomEndpoint(event.eventName, payload);
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    console.debug("Analytics event:", event.eventName, scrubProperties(payload));
  }
}

export function trackEvent(eventName: string, payload: AnalyticsPayload = {}): void {
  publishEvent({ eventName, payload });
}

export function trackFunnelStep(step: string, metadata: AnalyticsPayload = {}): void {
  trackEvent("funnel_step", { step, ...metadata });
}

export function trackFailure(errorType: string, metadata: AnalyticsPayload = {}): void {
  const safeMetadata = scrubProperties(metadata);
  trackEvent("ui_failure", { type: errorType, ...safeMetadata });
}

export function trackApiFailure(endpoint: string, status: number, metadata: AnalyticsPayload = {}): void {
  trackEvent("api_failure", {
    endpoint: sanitizeEndpoint(endpoint),
    status,
    ...scrubProperties(metadata),
  });
}

export function trackAuthEvent(step: string, status: "started" | "success" | "failed", metadata: AnalyticsPayload = {}): void {
  trackEvent("auth_event", { step, status, ...scrubProperties(metadata) });
}

export function trackAdminEvent(action: string, status: "viewed" | "success" | "failed", metadata: AnalyticsPayload = {}): void {
  trackEvent("admin_action", { action, status, ...scrubProperties(metadata) });
}
/**
 * Privacy-Safe Analytics Utility
 *
 * This utility provides a privacy-first analytics layer that ensures no personally
 * identifiable information (PII) is sent to analytics providers. All data is
 * anonymized and aggregated to protect user privacy.
 */

export interface AnalyticsServiceEvent {
  name: string;
  properties?: Record<string, unknown>;
  timestamp?: number;
}

export interface AnalyticsConfig {
  provider: 'plausible' | 'custom';
  domain?: string;
  apiEndpoint?: string;
  enabled: boolean;
}

class AnalyticsService {
  private config: AnalyticsConfig;
  private queue: AnalyticsServiceEvent[] = [];
  private isInitialized = false;

  constructor(config: AnalyticsConfig) {
    this.config = config;
    this.initialize();
  }

  private initialize() {
    if (!this.config.enabled || typeof window === 'undefined') {
      return;
    }

    if (this.config.provider === 'plausible' && this.config.domain) {
      // Load Plausible script
      const script = document.createElement('script');
      script.src = 'https://plausible.io/js/script.js';
      script.defer = true;
      script.setAttribute('data-domain', this.config.domain);
      document.head.appendChild(script);
      this.isInitialized = true;
    }
  }

  /**
   * Track a funnel transition event
   */
  trackFunnel(step: string, from?: string, to?: string) {
    this.track('funnel_transition', {
      step: this.maskString(step),
      from: from ? this.maskString(from) : undefined,
      to: to ? this.maskString(to) : undefined,
    });
  }

  /**
   * Track a failure event (UI exceptions or API errors)
   */
  trackFailure(type: 'ui_error' | 'api_error', error: string, context?: Record<string, unknown>) {
    this.track('failure', {
      type,
      error: this.maskString(error),
      context: context ? this.maskObject(context) : undefined,
    });
  }

  /**
   * Track a custom event
   */
  track(eventName: string, properties?: Record<string, unknown>) {
    if (!this.config.enabled) return;

    const event: AnalyticsServiceEvent = {
      name: eventName,
      properties: properties ? this.maskObject(properties) : undefined,
      timestamp: Date.now(),
    };

    if (this.isInitialized) {
      this.sendEvent(event);
    } else {
      this.queue.push(event);
    }
  }

  private sendEvent(event: AnalyticsServiceEvent) {
    if (this.config.provider === 'plausible') {
      // Plausible automatically handles privacy
      if (window.plausible) {
        window.plausible(event.name, { props: event.properties });
      }
    } else if (this.config.provider === 'custom' && this.config.apiEndpoint) {
      // Custom provider - ensure privacy
      fetch(this.config.apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      }).catch(() => {
        // Silently fail to avoid affecting user experience
      });
    }
  }

  /**
   * Mask sensitive strings to prevent PII/identifier leakage.
   */
  private maskString(str: string): string {
    if (containsSensitiveValue(str)) {
      return REDACTED;
    }
    if (/\b\d{10,}\b/.test(str)) {
      return '[PHONE_MASKED]';
    }
    if (str.length > 100) {
      return str.substring(0, 50) + '...[TRUNCATED]';
    }
    return str;
  }

  /**
   * Recursively scrub sensitive keys and identifier-shaped values.
   */
  private maskObject(obj: Record<string, unknown>): Record<string, unknown> {
    return scrubProperties(obj);
  }

  /**
   * Flush queued events (called after initialization)
   */
  flushQueue() {
    while (this.queue.length > 0) {
      const event = this.queue.shift();
      if (event) this.sendEvent(event);
    }
  }
}

// Global analytics instance
let analyticsInstance: AnalyticsService | null = null;

export function initAnalytics(config: AnalyticsConfig) {
  analyticsInstance = new AnalyticsService(config);
  // Flush any queued events after a short delay
  setTimeout(() => analyticsInstance?.flushQueue(), 1000);
}

export function getAnalytics(): AnalyticsService | null {
  return analyticsInstance;
}

// React hook for analytics
export function useAnalytics() {
  return {
    track: (eventName: string, properties?: Record<string, unknown>) => {
      analyticsInstance?.track(eventName, properties);
    },
    trackFunnel: (step: string, from?: string, to?: string) => {
      analyticsInstance?.trackFunnel(step, from, to);
    },
    trackFailure: (type: 'ui_error' | 'api_error', error: string, context?: Record<string, unknown>) => {
      analyticsInstance?.trackFailure(type, error, context);
    },
  };
}

// Type declarations for Plausible
declare global {
  interface Window {
    plausible?: (event: string, options?: { props?: Record<string, unknown> }) => void;
  }
}