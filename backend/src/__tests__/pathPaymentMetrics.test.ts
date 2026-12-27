import {
  __resetPathPaymentMetricsForTests,
  __setPathPaymentRecorderForTests,
  normalizeSourceAssetLabel,
  recordPathPaymentQuoteOutcome,
  recordPathPaymentSlippageCheck,
  type PathPaymentQuoteOutcome,
  type PathPaymentSlippageOutcome,
} from "../lib/metrics";
import { isQuoteWithinSlippage, type CachedQuote } from "../services/quoteCache.service";

describe("path-payment quote & slippage metrics (#845)", () => {
  const quoteEvents: Array<{
    sourceAsset: string;
    outcome: PathPaymentQuoteOutcome;
    durationMs: number;
  }> = [];
  const slippageEvents: Array<{
    sourceAsset: string;
    outcome: PathPaymentSlippageOutcome;
    deviationBps: number | undefined;
  }> = [];

  beforeEach(() => {
    quoteEvents.length = 0;
    slippageEvents.length = 0;
    __resetPathPaymentMetricsForTests();
    __setPathPaymentRecorderForTests({
      recordPathPaymentQuoteOutcome(sourceAsset, outcome, durationMs) {
        quoteEvents.push({ sourceAsset, outcome, durationMs });
      },
      recordPathPaymentSlippageCheck(sourceAsset, outcome, deviationBps) {
        slippageEvents.push({ sourceAsset, outcome, deviationBps });
      },
    });
  });

  afterAll(() => {
    __resetPathPaymentMetricsForTests();
  });

  it("sanitizes source_asset labels to prevent cardinality explosion and PII leakage", () => {
    expect(normalizeSourceAssetLabel("NGN")).toBe("NGN");
    expect(normalizeSourceAssetLabel("cNGN")).toBe("cNGN");
    expect(normalizeSourceAssetLabel("XLM")).toBe("XLM");
    // Stellar public keys / emails / arbitrary strings collapse to OTHER
    expect(
      normalizeSourceAssetLabel("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"),
    ).toBe("OTHER");
    expect(normalizeSourceAssetLabel("user@example.com")).toBe("OTHER");
    expect(normalizeSourceAssetLabel("")).toBe("OTHER");
  });

  it("records quote outcomes and clamps invalid durations to 0", () => {
    recordPathPaymentQuoteOutcome("NGN", "success", 142);
    recordPathPaymentQuoteOutcome("XLM", "circuit_open", -10);
    recordPathPaymentQuoteOutcome("user@example.com", "error", Number.NaN);

    expect(quoteEvents).toEqual([
      { sourceAsset: "NGN", outcome: "success", durationMs: 142 },
      { sourceAsset: "XLM", outcome: "circuit_open", durationMs: 0 },
      { sourceAsset: "OTHER", outcome: "error", durationMs: 0 },
    ]);
  });

  it("records accepted, rejected, and invalid slippage checks from isQuoteWithinSlippage", () => {
    const cached: CachedQuote = {
      sourceAssetCode: "NGN",
      sourceAmount: "100000",
      quotedAt: new Date().toISOString(),
      freshnessMs: 1000,
      quotes: [
        {
          source_amount: "100000",
          source_asset_type: "credit_alphanum4",
          source_asset_code: "NGN",
          destination_amount: "10500",
          destination_asset_type: "credit_alphanum4",
          destination_asset_code: "USDC",
          path: [],
        },
      ],
    };

    expect(isQuoteWithinSlippage(cached, "10000", 500)).toBe(true);
    expect(isQuoteWithinSlippage(cached, "9999", 500)).toBe(false);
    expect(isQuoteWithinSlippage({ ...cached, quotes: [] }, "10000", 500)).toBe(false);
    expect(isQuoteWithinSlippage(cached, "0", 500)).toBe(false);

    expect(slippageEvents).toEqual([
      { sourceAsset: "NGN", outcome: "accepted", deviationBps: 500 },
      { sourceAsset: "NGN", outcome: "rejected", deviationBps: 501 },
      { sourceAsset: "NGN", outcome: "invalid", deviationBps: undefined },
      { sourceAsset: "NGN", outcome: "invalid", deviationBps: undefined },
    ]);
  });

  it("records to default OTel instruments without throwing when no test recorder is set", () => {
    __setPathPaymentRecorderForTests(null);
    expect(() => recordPathPaymentQuoteOutcome("NGN", "success", 50)).not.toThrow();
    expect(() => recordPathPaymentSlippageCheck("NGN", "rejected", 750)).not.toThrow();
  });
});
