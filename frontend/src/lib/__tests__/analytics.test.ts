import {
  sanitizeEndpoint,
  scrubProperties,
  trackApiFailure,
  trackEvent,
} from "@/lib/analytics";

const STELLAR_WALLET = "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU";
const TRADE_UUID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

describe("analytics scrubProperties", () => {
  it("should redact sensitive keys", () => {
    const input = {
      email: "alice@example.com",
      firstName: "Alice",
      walletAddress: "0x1234567890123456789012345678901234567890",
      safeValue: "hello",
    };

    const output = scrubProperties(input);

    expect(output.email).toBe("[REDACTED]");
    expect(output.firstName).toBe("[REDACTED]");
    expect(output.walletAddress).toBe("[REDACTED]");
    expect(output.safeValue).toBe("hello");
  });

  it("should redact embedded PII patterns", () => {
    const input = {
      message: "Contact bob@domain.com for support",
      ip: "192.168.0.1",
      nested: {
        wallet: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
      },
    };

    const output = scrubProperties(input);

    expect(output.message).toBe("[REDACTED]");
    expect(output.ip).toBe("[REDACTED]");
    expect((output.nested as { wallet: string }).wallet).toBe("[REDACTED]");
  });

  it("removes wallet and trade identifier keys in all common casings", () => {
    const output = scrubProperties({
      wallet: STELLAR_WALLET,
      walletAddress: STELLAR_WALLET,
      wallet_address: STELLAR_WALLET,
      peerId: "peer-123",
      peer_id: "peer-123",
      tradeId: TRADE_UUID,
      trade_id: TRADE_UUID,
      tradeHash: "deadbeef",
      transactionHash: "deadbeef",
      userId: "user-1",
      accountId: "acct-1",
      publicKey: STELLAR_WALLET,
      amount: 250,
      status: "ok",
    });

    expect(output.wallet).toBe("[REDACTED]");
    expect(output.walletAddress).toBe("[REDACTED]");
    expect(output.wallet_address).toBe("[REDACTED]");
    expect(output.peerId).toBe("[REDACTED]");
    expect(output.peer_id).toBe("[REDACTED]");
    expect(output.tradeId).toBe("[REDACTED]");
    expect(output.trade_id).toBe("[REDACTED]");
    expect(output.tradeHash).toBe("[REDACTED]");
    expect(output.transactionHash).toBe("[REDACTED]");
    expect(output.userId).toBe("[REDACTED]");
    expect(output.accountId).toBe("[REDACTED]");
    expect(output.publicKey).toBe("[REDACTED]");
    expect(output.amount).toBe(250);
    expect(output.status).toBe("ok");
  });

  it("redacts wallet addresses, UUIDs, and identifiers nested in values or arrays", () => {
    const output = scrubProperties({
      note: `paid by ${STELLAR_WALLET}`,
      ids: [TRADE_UUID, "safe"],
      nested: { memo: "trade 7c9e6679-7425-40de-944b-e07fc1f90ae7", count: 3 },
    });

    expect(output.note).toBe("[REDACTED]");
    expect(output.ids).toEqual(["[REDACTED]", "safe"]);
    expect(output.nested).toEqual({
      memo: "[REDACTED]",
      count: 3,
    });
  });

  it("does not treat ordinary words containing 'ip' as IP addresses", () => {
    const output = scrubProperties({ description: "delivery proof", script: "ok" });
    expect(output.description).toBe("delivery proof");
    expect(output.script).toBe("ok");
  });
});

describe("sanitizeEndpoint", () => {
  it("removes trade, wallet, and numeric identifiers from paths", () => {
    expect(sanitizeEndpoint(`/trades/${TRADE_UUID}`)).toBe("/trades/:id");
    expect(sanitizeEndpoint(`/trades/${TRADE_UUID}/history`)).toBe("/trades/:id/history");
    expect(sanitizeEndpoint("/trades/123/manifest")).toBe("/trades/:id/manifest");
    expect(sanitizeEndpoint(`/disputes/${TRADE_UUID}/transition`)).toBe("/disputes/:id/transition");
    expect(sanitizeEndpoint(`/evidence/${STELLAR_WALLET}/stream`)).toBe("/evidence/:id/stream");
  });

  it("strips query strings and fragments that may carry identifiers", () => {
    expect(sanitizeEndpoint(`/trades/stats?wallet=${STELLAR_WALLET}#x`)).toBe("/trades/stats");
  });

  it("keeps static route segments", () => {
    expect(sanitizeEndpoint("/trades/stats")).toBe("/trades/stats");
    expect(sanitizeEndpoint("/admin/streams/overview")).toBe("/admin/streams/overview");
  });

  it("keeps only the origin for absolute URLs", () => {
    expect(sanitizeEndpoint(`https://api.amana.example/trades/${TRADE_UUID}?token=x`)).toBe(
      "https://api.amana.example/trades/:id",
    );
  });
});

describe("analytics tracking payloads", () => {
  const originalProvider = process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER;

  afterEach(() => {
    if (originalProvider === undefined) delete process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER;
    else process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER = originalProvider;
    delete (window as { plausible?: unknown }).plausible;
    jest.restoreAllMocks();
  });

  it("redacts wallet and trade identifiers before sending to a provider", () => {
    process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER = "plausible";
    const plausible = jest.fn();
    (window as { plausible?: unknown }).plausible = plausible;

    trackEvent("funnel_step", {
      step: "trade_page_view",
      walletAddress: STELLAR_WALLET,
      tradeId: TRADE_UUID,
      peerId: "peer-1",
      filter: "active",
    });

    expect(plausible).toHaveBeenCalledWith("funnel_step", {
      props: {
        step: "trade_page_view",
        walletAddress: "[REDACTED]",
        tradeId: "[REDACTED]",
        peerId: "[REDACTED]",
        filter: "active",
      },
    });
  });

  it("sanitizes the endpoint passed to api_failure", () => {
    process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER = "plausible";
    const plausible = jest.fn();
    (window as { plausible?: unknown }).plausible = plausible;

    trackApiFailure(`/trades/${TRADE_UUID}`, 500, {
      walletAddress: STELLAR_WALLET,
      method: "GET",
    });

    expect(plausible).toHaveBeenCalledWith("api_failure", {
      props: {
        endpoint: "/trades/:id",
        status: 500,
        walletAddress: "[REDACTED]",
        method: "GET",
      },
    });
  });
});
