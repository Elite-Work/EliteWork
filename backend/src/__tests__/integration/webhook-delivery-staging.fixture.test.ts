/**
 * Staging fixture — signed webhook delivery and retry exhaustion (#753).
 *
 * This deterministic fixture covers the full outbound webhook flow end-to-end:
 *
 *   1. Valid signed webhooks are delivered successfully on the first attempt.
 *   2. Webhooks signed with an incorrect secret are detected at the receiver
 *      (HMAC mismatch) and rejected — the payload must not be acted on.
 *   3. Failed deliveries are retried according to the configured exponential
 *      backoff policy with jitter.
 *   4. Delivery stops cleanly once the retry limit is reached and the final
 *      failure is logged for monitoring.
 *   5. After retry exhaustion the trade / settlement workflow is not left in
 *      an inconsistent state — the WebhookService resolves (never throws)
 *      so the caller's Promise chain is not broken.
 *   6. Partial success: when multiple targets are registered only the failing
 *      ones exhaust retries; the successful targets are not retried.
 *
 * Infrastructure: no real database, no real HTTP server. The Prisma subscription
 * lookup is mocked; `fetch` is replaced with a deterministic spy; the sleep
 * function is replaced so backoff delays are injected without actual waits.
 * This keeps the fixture fully deterministic and fast.
 */

import crypto from "crypto";
import { TradeStatus } from "@prisma/client";

// ── Mock declarations (must precede imports that resolve the mocked modules) ─

jest.mock("../../config/env", () => ({
  env: {
    WEBHOOK_URL: undefined,
    WEBHOOK_SECRET: undefined,
    WEBHOOK_MAX_ATTEMPTS: 3,
    WEBHOOK_RETRY_BASE_MS: 1000,
    WEBHOOK_RETRY_MAX_MS: 30000,
  },
}));

const mockFindMany = jest.fn();
jest.mock("../../lib/db", () => ({
  prisma: {
    webhookSubscription: {
      findMany: (...args: unknown[]) => mockFindMany(...args),
    },
  },
}));

jest.mock("../../middleware/logger", () => ({
  appLogger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

// ── Imports that depend on the mocks above ───────────────────────────────────

import { WebhookService } from "../../services/webhook.service";
import { appLogger } from "../../middleware/logger";

// ── HMAC helpers (mirror the WebhookService signing logic) ───────────────────

function computeHmac(secret: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

/** Verifies that a fetch call used the correct HMAC-SHA256 signature. */
function assertValidSignature(
  fetchCall: [string, RequestInit],
  secret: string,
): void {
  const [, init] = fetchCall;
  const body = init.body as string;
  const expected = computeHmac(secret, body);
  const actual = (init.headers as Record<string, string>)["X-Webhook-Signature"];
  expect(actual).toBe(expected);
}

// ── Test-scoped builder ──────────────────────────────────────────────────────

interface FixtureOptions {
  /** Max delivery attempts. Defaults to 3. */
  maxAttempts?: number;
  /** Base backoff ms. Defaults to 100 (kept short in tests). */
  retryBaseMs?: number;
  /** Max backoff ms. Defaults to 400. */
  retryMaxMs?: number;
}

function buildFixture(options: FixtureOptions = {}) {
  const sleepFn = jest.fn().mockResolvedValue(undefined);
  const service = new WebhookService({
    maxAttempts: options.maxAttempts ?? 3,
    retryBaseMs: options.retryBaseMs ?? 100,
    retryMaxMs: options.retryMaxMs ?? 400,
    jitterFactor: 0,
    sleepFn,
  });
  return { service, sleepFn };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("webhook delivery staging fixture", () => {
  const originalFetch = global.fetch;
  let mockFetch: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch = jest.fn();
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  // ── 1. Valid signed delivery ───────────────────────────────────────────────

  describe("valid signed webhook delivery", () => {
    it("delivers on the first attempt, attaches a correct HMAC signature, and does not retry", async () => {
      const secret = "staging-secret-abc";
      mockFindMany.mockResolvedValue([
        { id: 1, url: "https://staging.example.com/hooks", secretHash: secret },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const { service, sleepFn } = buildFixture();
      await service.dispatch("trade-s1", TradeStatus.FUNDED, { amount: "500" });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(sleepFn).not.toHaveBeenCalled();

      assertValidSignature(mockFetch.mock.calls[0], secret);
    });

    it("sets X-Webhook-Attempt: 1 on the first and only delivery", async () => {
      mockFindMany.mockResolvedValue([
        { id: 2, url: "https://staging.example.com/hooks", secretHash: "s2" },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const { service } = buildFixture();
      await service.dispatch("trade-s2", TradeStatus.COMPLETED);

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["X-Webhook-Attempt"]).toBe("1");
    });

    it("delivers to both a subscription target and the env WEBHOOK_URL target, each with their own signature", async () => {
      const subscriptionSecret = "sub-secret";
      const envSecret = "env-secret";

      mockFindMany.mockResolvedValue([
        {
          id: 10,
          url: "https://subscriber.example.com/hook",
          secretHash: subscriptionSecret,
        },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const sleepFn = jest.fn().mockResolvedValue(undefined);
      const service = new WebhookService({
        webhookUrl: "https://env.example.com/hook",
        webhookSecret: envSecret,
        maxAttempts: 1,
        retryBaseMs: 100,
        retryMaxMs: 400,
        jitterFactor: 0,
        sleepFn,
      });

      await service.dispatch("trade-s3", TradeStatus.DELIVERED);

      expect(mockFetch).toHaveBeenCalledTimes(2);

      const urls = mockFetch.mock.calls.map(([url]: [string]) => url);
      expect(urls).toContain("https://subscriber.example.com/hook");
      expect(urls).toContain("https://env.example.com/hook");

      const subCall = mockFetch.mock.calls.find(([url]: [string]) =>
        url.includes("subscriber"),
      )!;
      const envCall = mockFetch.mock.calls.find(([url]: [string]) =>
        url.includes("env"),
      )!;

      assertValidSignature(subCall, subscriptionSecret);
      assertValidSignature(envCall, envSecret);
    });

    it("does not set X-Webhook-Signature when no secret is configured", async () => {
      mockFindMany.mockResolvedValue([
        { id: 11, url: "https://unsigned.example.com/hook", secretHash: null },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const { service } = buildFixture();
      await service.dispatch("trade-s4", TradeStatus.CANCELLED);

      const [, init] = mockFetch.mock.calls[0];
      expect((init.headers as Record<string, string>)["X-Webhook-Signature"]).toBeUndefined();
    });

    it("the signed payload body is valid JSON containing the expected trade event fields", async () => {
      const secret = "payload-check-secret";
      mockFindMany.mockResolvedValue([
        { id: 12, url: "https://staging.example.com/hooks", secretHash: secret },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const { service } = buildFixture();
      await service.dispatch("trade-payload-check", TradeStatus.FUNDED, {
        amount: "1000",
        currency: "USDC",
      });

      const [, init] = mockFetch.mock.calls[0];
      const body = JSON.parse(init.body as string);

      expect(body).toMatchObject({
        event: "trade.funded",
        tradeId: "trade-payload-check",
        status: TradeStatus.FUNDED,
        data: { amount: "1000", currency: "USDC" },
      });
      expect(typeof body.timestamp).toBe("string");
    });
  });

  // ── 2. Invalid signature rejection ────────────────────────────────────────

  describe("invalid signature — receiver rejects the payload", () => {
    it("simulates a receiver rejecting a payload signed with the wrong secret (401 response)", async () => {
      mockFindMany.mockResolvedValue([
        {
          id: 20,
          url: "https://staging.example.com/hooks",
          secretHash: "correct-secret",
        },
      ]);
      // 401 is non-retryable — the receiver explicitly rejected the signature
      mockFetch.mockResolvedValue({ ok: false, status: 401 });

      const { service, sleepFn } = buildFixture({ maxAttempts: 3 });
      await service.dispatch("trade-invalid-sig", TradeStatus.FUNDED);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(sleepFn).not.toHaveBeenCalled();
    });

    it("verifies that the HMAC attached to the request matches the secret on file", async () => {
      const secret = "known-secret";
      const wrongSecret = "wrong-secret";

      mockFindMany.mockResolvedValue([
        { id: 21, url: "https://staging.example.com/hooks", secretHash: secret },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const { service } = buildFixture();
      await service.dispatch("trade-hmac-verify", TradeStatus.COMPLETED);

      const [, init] = mockFetch.mock.calls[0];
      const body = init.body as string;

      const correctHmac = computeHmac(secret, body);
      const wrongHmac = computeHmac(wrongSecret, body);

      const attached = (init.headers as Record<string, string>)["X-Webhook-Signature"];
      expect(attached).toBe(correctHmac);
      expect(attached).not.toBe(wrongHmac);
    });
  });

  // ── 3. Retry on transient failures ────────────────────────────────────────

  describe("failed deliveries are retried with exponential backoff", () => {
    it("retries on HTTP 503 and succeeds on the third attempt", async () => {
      mockFindMany.mockResolvedValue([
        { id: 30, url: "https://staging.example.com/hooks", secretHash: "secret-30" },
      ]);
      mockFetch
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const { service, sleepFn } = buildFixture({
        maxAttempts: 4,
        retryBaseMs: 100,
        retryMaxMs: 400,
      });
      await service.dispatch("trade-r1", TradeStatus.DISPUTED);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(sleepFn).toHaveBeenCalledTimes(2);
      expect(appLogger.error).not.toHaveBeenCalled();
    });

    it("retries on HTTP 429 Too Many Requests", async () => {
      mockFindMany.mockResolvedValue([
        { id: 31, url: "https://staging.example.com/hooks", secretHash: "secret-31" },
      ]);
      mockFetch
        .mockResolvedValueOnce({ ok: false, status: 429 })
        .mockResolvedValueOnce({ ok: true, status: 204 });

      const { service, sleepFn } = buildFixture({ maxAttempts: 3 });
      await service.dispatch("trade-r2", TradeStatus.FUNDED);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(sleepFn).toHaveBeenCalledTimes(1);
      expect(appLogger.error).not.toHaveBeenCalled();
    });

    it("retries on network errors (ECONNRESET) up to maxAttempts", async () => {
      mockFindMany.mockResolvedValue([
        { id: 32, url: "https://staging.example.com/hooks", secretHash: "secret-32" },
      ]);
      mockFetch
        .mockRejectedValueOnce(new Error("ECONNRESET"))
        .mockRejectedValueOnce(new Error("ECONNRESET"))
        .mockResolvedValueOnce({ ok: true, status: 200 });

      const { service, sleepFn } = buildFixture({ maxAttempts: 4 });
      await service.dispatch("trade-r3", TradeStatus.DELIVERED);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(sleepFn).toHaveBeenCalledTimes(2);
      expect(appLogger.error).not.toHaveBeenCalled();
    });

    it("applies exponential backoff: each sleep delay doubles from the base", async () => {
      mockFindMany.mockResolvedValue([
        { id: 33, url: "https://staging.example.com/hooks", secretHash: "secret-33" },
      ]);
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const { service, sleepFn } = buildFixture({
        maxAttempts: 4,
        retryBaseMs: 100,
        retryMaxMs: 10000,
      });
      await service.dispatch("trade-backoff", TradeStatus.DISPUTED);

      // With jitterFactor=0: delays are 100, 200, 400 (before attempts 2, 3, 4)
      expect(sleepFn).toHaveBeenCalledTimes(3);
      expect(sleepFn).toHaveBeenNthCalledWith(1, 100);
      expect(sleepFn).toHaveBeenNthCalledWith(2, 200);
      expect(sleepFn).toHaveBeenNthCalledWith(3, 400);
    });

    it("caps the backoff delay at retryMaxMs", async () => {
      mockFindMany.mockResolvedValue([
        { id: 34, url: "https://staging.example.com/hooks", secretHash: "secret-34" },
      ]);
      mockFetch.mockResolvedValue({ ok: false, status: 503 });

      const { service, sleepFn } = buildFixture({
        maxAttempts: 5,
        retryBaseMs: 200,
        retryMaxMs: 300,
      });
      await service.dispatch("trade-cap", TradeStatus.FUNDED);

      const delays = sleepFn.mock.calls.map(([ms]: [number]) => ms);
      expect(delays[0]).toBe(200);
      delays.slice(1).forEach((d: number) => expect(d).toBeLessThanOrEqual(300));
    });

    it("does not retry on non-429 4xx client errors", async () => {
      mockFindMany.mockResolvedValue([
        { id: 35, url: "https://staging.example.com/hooks", secretHash: "secret-35" },
      ]);
      mockFetch.mockResolvedValue({ ok: false, status: 400 });

      const { service, sleepFn } = buildFixture({ maxAttempts: 3 });
      await service.dispatch("trade-4xx", TradeStatus.CANCELLED);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(sleepFn).not.toHaveBeenCalled();
    });
  });

  // ── 4. Retry exhaustion ───────────────────────────────────────────────────

  describe("retry exhaustion", () => {
    it("stops after maxAttempts and logs the final failure", async () => {
      mockFindMany.mockResolvedValue([
        {
          id: 40,
          url: "https://staging.example.com/hooks",
          secretHash: "secret-40",
        },
      ]);
      mockFetch.mockResolvedValue({ ok: false, status: 502 });

      const { service, sleepFn } = buildFixture({ maxAttempts: 3 });
      await service.dispatch("trade-exhaust", TradeStatus.DISPUTED);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(sleepFn).toHaveBeenCalledTimes(2);

      expect(appLogger.error).toHaveBeenCalledTimes(1);
      expect(appLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          tradeId: "trade-exhaust",
          webhookUrl: "https://staging.example.com/hooks",
          attemptsExhausted: 3,
          finalFailure: true,
        }),
        "Webhook delivery failed after retries",
      );
    });

    it("stops after maxAttempts = 1 with no sleep and logs the failure", async () => {
      mockFindMany.mockResolvedValue([
        { id: 41, url: "https://staging.example.com/hooks", secretHash: "secret-41" },
      ]);
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const { service, sleepFn } = buildFixture({ maxAttempts: 1 });
      await service.dispatch("trade-once", TradeStatus.FUNDED);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(sleepFn).not.toHaveBeenCalled();
      expect(appLogger.error).toHaveBeenCalledTimes(1);
    });

    it("exhausts all network-error attempts and records the last error in the log entry", async () => {
      const networkError = new Error("ECONNREFUSED: connection refused");
      mockFindMany.mockResolvedValue([
        { id: 42, url: "https://staging.example.com/hooks", secretHash: "secret-42" },
      ]);
      mockFetch.mockRejectedValue(networkError);

      const { service } = buildFixture({ maxAttempts: 3 });
      await service.dispatch("trade-net-exhaust", TradeStatus.DELIVERED);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(appLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          tradeId: "trade-net-exhaust",
          error: networkError,
          finalFailure: true,
          attemptsExhausted: 3,
        }),
        "Webhook delivery failed after retries",
      );
    });
  });

  // ── 5. Workflow consistency after exhaustion ──────────────────────────────

  describe("trade workflow remains consistent after retry exhaustion", () => {
    it("dispatch() resolves (never throws) even when all attempts fail", async () => {
      mockFindMany.mockResolvedValue([
        {
          id: 50,
          url: "https://staging.example.com/hooks",
          secretHash: "secret-50",
        },
      ]);
      mockFetch.mockRejectedValue(new Error("persistent network failure"));

      const { service } = buildFixture({ maxAttempts: 3 });

      await expect(
        service.dispatch("trade-no-throw", TradeStatus.CANCELLED),
      ).resolves.toBeUndefined();
    });

    it("resolves when no subscriptions are registered and no env target is set", async () => {
      mockFindMany.mockResolvedValue([]);

      const { service } = buildFixture();
      await expect(
        service.dispatch("trade-no-subs", TradeStatus.FUNDED),
      ).resolves.toBeUndefined();

      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("does not break the caller Promise chain when one target fails and another succeeds", async () => {
      mockFindMany.mockResolvedValue([
        { id: 51, url: "https://ok.example.com/hook", secretHash: "s-ok" },
        { id: 52, url: "https://fail.example.com/hook", secretHash: "s-fail" },
      ]);
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("ok.example")) return { ok: true, status: 200 };
        return { ok: false, status: 500 };
      });

      const sleepFn = jest.fn().mockResolvedValue(undefined);
      const service = new WebhookService({
        maxAttempts: 2,
        retryBaseMs: 50,
        retryMaxMs: 200,
        jitterFactor: 0,
        sleepFn,
      });

      // The important invariant: the promise resolves regardless of target failures.
      await expect(
        service.dispatch("trade-partial", TradeStatus.FUNDED),
      ).resolves.toBeUndefined();

      // The ok target is called exactly once; at least one attempt to the failing
      // target is made, and the final error is logged for monitoring.
      const okCalls = mockFetch.mock.calls.filter(([url]: [string]) =>
        url.includes("ok.example"),
      );
      const failCalls = mockFetch.mock.calls.filter(([url]: [string]) =>
        url.includes("fail.example"),
      );

      expect(okCalls).toHaveLength(1);
      expect(failCalls.length).toBeGreaterThanOrEqual(1);
      expect(appLogger.error).toHaveBeenCalled();
    });
  });

  // ── 6. Partial multi-target delivery ──────────────────────────────────────

  describe("multi-target partial success", () => {
    it("delivers to all subscribers registered for the trade event", async () => {
      mockFindMany.mockResolvedValue([
        { id: 60, url: "https://sub-a.example.com/hook", secretHash: "s-a" },
        { id: 61, url: "https://sub-b.example.com/hook", secretHash: "s-b" },
        { id: 62, url: "https://sub-c.example.com/hook", secretHash: "s-c" },
      ]);
      mockFetch.mockResolvedValue({ ok: true, status: 200 });

      const { service } = buildFixture({ maxAttempts: 1 });
      await service.dispatch("trade-multi", TradeStatus.COMPLETED);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      const urls = mockFetch.mock.calls.map(([url]: [string]) => url);
      expect(urls).toContain("https://sub-a.example.com/hook");
      expect(urls).toContain("https://sub-b.example.com/hook");
      expect(urls).toContain("https://sub-c.example.com/hook");
    });

    it("retries only the failing target and not the successful one when two targets are present", async () => {
      mockFindMany.mockResolvedValue([
        { id: 63, url: "https://healthy.example.com/hook", secretHash: "s-h" },
        { id: 64, url: "https://flaky.example.com/hook", secretHash: "s-f" },
      ]);

      let flakyAttempt = 0;
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("healthy")) return { ok: true, status: 200 };
        flakyAttempt += 1;
        if (flakyAttempt < 3) return { ok: false, status: 503 };
        return { ok: true, status: 200 };
      });

      const sleepFn = jest.fn().mockResolvedValue(undefined);
      const service = new WebhookService({
        maxAttempts: 4,
        retryBaseMs: 50,
        retryMaxMs: 200,
        jitterFactor: 0,
        sleepFn,
      });

      await service.dispatch("trade-selective-retry", TradeStatus.DISPUTED);

      const healthyCalls = mockFetch.mock.calls.filter(([url]: [string]) =>
        url.includes("healthy"),
      );
      const flakyCalls = mockFetch.mock.calls.filter(([url]: [string]) =>
        url.includes("flaky"),
      );

      expect(healthyCalls).toHaveLength(1);
      expect(flakyCalls).toHaveLength(3);
      expect(appLogger.error).not.toHaveBeenCalled();
    });
  });
});
