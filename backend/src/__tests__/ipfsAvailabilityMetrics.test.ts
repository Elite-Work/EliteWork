import {
  __resetIpfsMetricsForTests,
  __setIpfsMetricsRecorderForTests,
  recordIpfsPinningAttempt,
  recordIpfsRetrievalAttempt,
  type IpfsPinningOutcome,
  type IpfsRetrievalOutcome,
  type IpfsRetrievalPhase,
} from "../lib/metrics";

describe("IPFS evidence retrieval vs. pinning availability metrics (#843)", () => {
  const pinningEvents: Array<{ outcome: IpfsPinningOutcome; durationMs: number }> = [];
  const retrievalEvents: Array<{
    outcome: IpfsRetrievalOutcome;
    phase: IpfsRetrievalPhase;
    durationMs: number;
  }> = [];

  beforeEach(() => {
    pinningEvents.length = 0;
    retrievalEvents.length = 0;
    __resetIpfsMetricsForTests();
    __setIpfsMetricsRecorderForTests({
      recordIpfsPinningAttempt(outcome, durationMs) {
        pinningEvents.push({ outcome, durationMs });
      },
      recordIpfsRetrievalAttempt(outcome, phase, durationMs) {
        retrievalEvents.push({ outcome, phase, durationMs });
      },
    });
  });

  afterAll(() => {
    __resetIpfsMetricsForTests();
  });

  it("tracks pinning outcomes independently from retrieval outcomes", () => {
    recordIpfsPinningAttempt("success", 420);
    recordIpfsPinningAttempt("timeout", 10_000);
    recordIpfsPinningAttempt("circuit_open", -5);

    recordIpfsRetrievalAttempt("success", "headers", 180);
    recordIpfsRetrievalAttempt("gateway_error", "headers", 950);
    recordIpfsRetrievalAttempt("timeout", "body", 15_000);
    recordIpfsRetrievalAttempt("circuit_open", "headers", Number.NaN);

    expect(pinningEvents).toEqual([
      { outcome: "success", durationMs: 420 },
      { outcome: "timeout", durationMs: 10_000 },
      { outcome: "circuit_open", durationMs: 0 },
    ]);

    expect(retrievalEvents).toEqual([
      { outcome: "success", phase: "headers", durationMs: 180 },
      { outcome: "gateway_error", phase: "headers", durationMs: 950 },
      { outcome: "timeout", phase: "body", durationMs: 15_000 },
      { outcome: "circuit_open", phase: "headers", durationMs: 0 },
    ]);
  });

  it("records to default OTel instruments without throwing when no test recorder is set", () => {
    __setIpfsMetricsRecorderForTests(null);
    expect(() => recordIpfsPinningAttempt("success", 250)).not.toThrow();
    expect(() => recordIpfsRetrievalAttempt("gateway_error", "headers", 500)).not.toThrow();
  });
});
