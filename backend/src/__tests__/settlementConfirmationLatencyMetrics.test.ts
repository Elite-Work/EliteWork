import {
  __resetSettlementConfirmationMetricsForTests,
  __setSettlementConfirmationRecorderForTests,
  normalizeSettlementKindLabel,
  recordEscrowSettlementConfirmationLatency,
  type SettlementConfirmationOutcome,
} from "../lib/metrics";

describe("escrow settlement confirmation latency metrics (#842)", () => {
  const samples: Array<{
    kind: string;
    outcome: SettlementConfirmationOutcome;
    latencySeconds: number;
  }> = [];

  beforeEach(() => {
    samples.length = 0;
    __resetSettlementConfirmationMetricsForTests();
    __setSettlementConfirmationRecorderForTests({
      recordEscrowSettlementConfirmationLatency(kind, outcome, latencySeconds) {
        samples.push({ kind, outcome, latencySeconds });
      },
    });
  });

  afterAll(() => {
    __resetSettlementConfirmationMetricsForTests();
  });

  it("normalizes settlement kind labels and collapses unsafe values to other", () => {
    expect(normalizeSettlementKindLabel("RELEASE")).toBe("release");
    expect(normalizeSettlementKindLabel("MILESTONE_RELEASE")).toBe("milestone_release");
    expect(
      normalizeSettlementKindLabel(
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      ),
    ).toBe("other");
    expect(normalizeSettlementKindLabel("trade:12345 user@example.com")).toBe("other");
  });

  it("records confirmation latency samples and clamps negative or non-finite values to 0", () => {
    recordEscrowSettlementConfirmationLatency("RELEASE", "confirmed", 12.4);
    recordEscrowSettlementConfirmationLatency("REFUND", "failed", -3);
    recordEscrowSettlementConfirmationLatency("CLAWBACK", "timeout", Number.NaN);

    expect(samples).toEqual([
      { kind: "release", outcome: "confirmed", latencySeconds: 12.4 },
      { kind: "refund", outcome: "failed", latencySeconds: 0 },
      { kind: "clawback", outcome: "timeout", latencySeconds: 0 },
    ]);
  });

  it("records to default OTel instruments without throwing when no test recorder is set", () => {
    __setSettlementConfirmationRecorderForTests(null);
    expect(() =>
      recordEscrowSettlementConfirmationLatency("RELEASE", "confirmed", 45.2),
    ).not.toThrow();
  });
});
