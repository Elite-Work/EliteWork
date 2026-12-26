import { AnalyticsService, AnalyticsEventName, sanitizeAnalyticsMetadata } from "../analytics.service";
import { appLogger } from "../../middleware/logger";

jest.mock("../../middleware/logger", () => ({
  appLogger: {
    info: jest.fn(),
    warn: jest.fn(),
  },
}));

const mockLogger = appLogger as unknown as { info: jest.Mock; warn: jest.Mock };

const STELLAR_WALLET = "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU";
const TRADE_UUID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

// Subclass that lets tests control the DB persistence path
class TestAnalyticsService extends AnalyticsService {
  persistResult: Promise<void> = Promise.resolve();
  persistCalled = false;
  persistedEvent: unknown;

  protected async persistEvent(event: unknown): Promise<void> {
    this.persistCalled = true;
    this.persistedEvent = event;
    return this.persistResult;
  }
}

describe("AnalyticsService", () => {
  let service: TestAnalyticsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TestAnalyticsService();
  });

  const allEvents: AnalyticsEventName[] = [
    "trade.created",
    "trade.funded",
    "trade.confirmed",
    "trade.disputed",
    "trade.resolved",
    "trade.cancelled",
    "user.registered",
    "user.connected_wallet",
  ];

  it.each(allEvents)("emits %s via appLogger.info", async (event) => {
    service.track(event, "user-1");

    expect(mockLogger.info).toHaveBeenCalledTimes(1);
    const [logObj, msg] = mockLogger.info.mock.calls[0];
    expect(msg).toBe("analytics_event");
    expect(logObj.analytics.event).toBe(event);

    await Promise.resolve();
  });

  it("omits userId, tradeId, and wallet identifiers from the payload", () => {
    service.track("trade.created", "user-42", "trade-99", {
      amount: 100,
      walletAddress: STELLAR_WALLET,
      tradeId: TRADE_UUID,
      peerId: "peer-7",
    });

    const [logObj] = mockLogger.info.mock.calls[0];
    expect(logObj.analytics).toMatchObject({
      event: "trade.created",
    });
    expect(logObj.analytics).not.toHaveProperty("userId");
    expect(logObj.analytics).not.toHaveProperty("tradeId");
    expect(logObj.analytics.metadata).toEqual({
      amount: 100,
      walletAddress: "[REDACTED]",
      tradeId: "[REDACTED]",
      peerId: "[REDACTED]",
    });
    expect(JSON.stringify(logObj.analytics)).not.toContain("user-42");
    expect(JSON.stringify(logObj.analytics)).not.toContain("trade-99");
    expect(JSON.stringify(logObj.analytics)).not.toContain(STELLAR_WALLET);
    expect(JSON.stringify(logObj.analytics)).not.toContain(TRADE_UUID);
    expect(typeof logObj.analytics.timestamp).toBe("string");
  });

  it("redacts identifiers embedded in metadata values and arrays", () => {
    service.track("trade.created", "user-1", undefined, {
      note: `wallet ${STELLAR_WALLET} opened ${TRADE_UUID}`,
      ids: [TRADE_UUID, "ok"],
      nested: { peerId: "peer-1", status: "funded" },
    });

    const [logObj] = mockLogger.info.mock.calls[0];
    expect(logObj.analytics.metadata).toEqual({
      note: "[REDACTED]",
      ids: ["[REDACTED]", "ok"],
      nested: { peerId: "[REDACTED]", status: "funded" },
    });
  });

  it("omits tradeId and metadata when not provided", () => {
    service.track("user.registered", "user-1");

    const [logObj] = mockLogger.info.mock.calls[0];
    expect(logObj.analytics).not.toHaveProperty("tradeId");
    expect(logObj.analytics).not.toHaveProperty("metadata");
    expect(logObj.analytics).not.toHaveProperty("userId");
  });

  it("persists only sanitized events without identifiers", async () => {
    service.track("trade.funded", STELLAR_WALLET, TRADE_UUID, {
      walletAddress: STELLAR_WALLET,
      amount: 5,
    });
    await Promise.resolve();

    expect(service.persistedEvent).toEqual({
      event: "trade.funded",
      timestamp: expect.any(String),
      metadata: { walletAddress: "[REDACTED]", amount: 5 },
    });
    expect(JSON.stringify(service.persistedEvent)).not.toContain(STELLAR_WALLET);
    expect(JSON.stringify(service.persistedEvent)).not.toContain(TRADE_UUID);
  });

  it("calls persistEvent", async () => {
    service.track("trade.funded", "user-1");
    await Promise.resolve();
    expect(service.persistCalled).toBe(true);
  });

  it("does not throw when persistEvent rejects (fire-and-forget)", async () => {
    service.persistResult = Promise.reject(new Error("db down"));

    expect(() => service.track("trade.disputed", "user-1")).not.toThrow();

    // flush multiple microtask ticks so the .catch handler runs
    await new Promise(process.nextTick);

    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: "trade.disputed" }),
      "analytics_event: db write failed",
    );
  });

  it("track returns void synchronously", () => {
    const result = service.track("trade.cancelled", "user-1");
    expect(result).toBeUndefined();
  });

  it("sanitizeAnalyticsMetadata is exported and strips identifier keys", () => {
    expect(
      sanitizeAnalyticsMetadata({
        walletAddress: STELLAR_WALLET,
        trade_id: TRADE_UUID,
        publicKey: STELLAR_WALLET,
        count: 2,
      }),
    ).toEqual({
      walletAddress: "[REDACTED]",
      trade_id: "[REDACTED]",
      publicKey: "[REDACTED]",
      count: 2,
    });
  });
});
