import { readFileSync } from "fs";
import { resolve } from "path";
import {
  __resetPushMetricsForTests,
  __setPushMetricsRecorderForTests,
  classifyPushProviderError,
  normalizePushProvider,
  recordPushNotificationDelivery,
  type PushMetricsRecorder,
} from "../lib/metrics";

describe("Push notification delivery monitoring (#852)", () => {
  afterEach(() => {
    __resetPushMetricsForTests();
  });

  it("records bounded, PII-free push delivery metrics via the recorder hook", () => {
    const calls: Array<Parameters<PushMetricsRecorder["recordPushNotificationDelivery"]>> = [];
    __setPushMetricsRecorderForTests({
      recordPushNotificationDelivery: (...args) => {
        calls.push(args);
      },
    });

    recordPushNotificationDelivery("EXPO", "delivered", 142.5, "none");
    recordPushNotificationDelivery("untrusted-provider-with-pii-user@example.com", "provider_error", -20, "5xx");

    expect(calls).toEqual([
      ["expo", "delivered", 142.5, "none"],
      ["unknown", "provider_error", 0, "5xx"],
    ]);
  });

  it("normalizes unknown or empty providers to 'unknown'", () => {
    expect(normalizePushProvider("fcm")).toBe("fcm");
    expect(normalizePushProvider(" APNS ")).toBe("apns");
    expect(normalizePushProvider(undefined)).toBe("unknown");
    expect(normalizePushProvider("GABC1234567890")).toBe("unknown");
  });

  it("classifies provider errors deterministically without leaking payloads", () => {
    expect(classifyPushProviderError(new Error("Too Many Requests"), 429)).toEqual({
      outcome: "rate_limited",
      errorClass: "rate_limited",
    });
    expect(classifyPushProviderError(new Error("Upstream 503"), 503)).toEqual({
      outcome: "provider_error",
      errorClass: "5xx",
    });
    expect(classifyPushProviderError(new Error("DeviceNotRegistered"), 400)).toEqual({
      outcome: "invalid_token",
      errorClass: "invalid_token",
    });
    expect(classifyPushProviderError(new Error("Request timed out"))).toEqual({
      outcome: "timeout",
      errorClass: "timeout",
    });
    expect(classifyPushProviderError(new Error("ECONNRESET"))).toEqual({
      outcome: "network_error",
      errorClass: "network_error",
    });
  });

  it("defines Prometheus alerting rules with clear thresholds, ownership, and no PII labels", () => {
    const rulesPath = resolve(__dirname, "../../../infra/prometheus/push-notification-rules.yml");
    const yaml = readFileSync(rulesPath, "utf8");

    expect(yaml).toContain("PushNotificationLatencyHigh");
    expect(yaml).toContain("PushNotificationLatencyCritical");
    expect(yaml).toContain("PushNotificationProviderErrorRateHigh");
    expect(yaml).toContain("PushNotificationProviderErrorRateCritical");
    expect(yaml).toContain("PushNotificationProviderRateLimited");
    expect(yaml).toContain("owner: backend-oncall");
    expect(yaml).toContain("runbook: docs/runbooks/push-notification-delivery.md");

    // Ensure no participant PII labels appear in rules
    expect(yaml).not.toMatch(/userAddress|deviceToken|phoneNumber|wallet_address|email/i);
  });
});
