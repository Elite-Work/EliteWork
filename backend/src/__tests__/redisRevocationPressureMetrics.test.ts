import {
  __resetRedisRevocationMetricsForTests,
  __setRedisRevocationRecorderForTests,
  evaluateRedisRevocationPressure,
  normalizeRedisEvictionPolicy,
  recordRedisRevocationPressure,
  REDIS_REVOCATION_ENTRIES_WARNING_COUNT,
  REDIS_REVOCATION_MEMORY_CRITICAL_RATIO,
  REDIS_REVOCATION_MEMORY_WARNING_RATIO,
  type RedisRevocationPressureEvaluation,
} from "../lib/metrics";

describe("Redis token-revocation eviction pressure metrics (#844)", () => {
  const recorded: RedisRevocationPressureEvaluation[] = [];

  beforeEach(() => {
    recorded.length = 0;
    __resetRedisRevocationMetricsForTests();
    __setRedisRevocationRecorderForTests({
      recordRedisRevocationPressure(evaluation) {
        recorded.push(evaluation);
      },
    });
  });

  afterAll(() => {
    __resetRedisRevocationMetricsForTests();
  });

  it("normalizes Redis eviction policies safely", () => {
    expect(normalizeRedisEvictionPolicy("noeviction")).toBe("noeviction");
    expect(normalizeRedisEvictionPolicy("  VOLATILE-LRU ")).toBe("volatile-lru");
    expect(normalizeRedisEvictionPolicy("allkeys-lfu")).toBe("allkeys-lfu");
    expect(normalizeRedisEvictionPolicy("custom-unsafe-string")).toBe("unknown");
  });

  it("classifies healthy, warning, and critical eviction pressure deterministically", () => {
    expect(
      evaluateRedisRevocationPressure({
        memoryUtilizationRatio: 0.4,
        evictedKeysDelta: 0,
        revokedEntryCount: 500,
        evictionPolicy: "noeviction",
      }).level,
    ).toBe("ok");

    expect(
      evaluateRedisRevocationPressure({
        memoryUtilizationRatio: REDIS_REVOCATION_MEMORY_WARNING_RATIO,
        evictedKeysDelta: 0,
        revokedEntryCount: 500,
        evictionPolicy: "noeviction",
      }),
    ).toMatchObject({ level: "warning", reason: "memory_utilization_warning" });

    expect(
      evaluateRedisRevocationPressure({
        memoryUtilizationRatio: 0.66,
        evictedKeysDelta: 0,
        revokedEntryCount: 100,
        evictionPolicy: "volatile-lru",
      }),
    ).toMatchObject({
      level: "warning",
      reason: "unsafe_eviction_policy_under_memory_pressure",
    });

    expect(
      evaluateRedisRevocationPressure({
        memoryUtilizationRatio: 0.3,
        evictedKeysDelta: 0,
        revokedEntryCount: REDIS_REVOCATION_ENTRIES_WARNING_COUNT,
        evictionPolicy: "noeviction",
      }),
    ).toMatchObject({ level: "warning", reason: "revocation_entry_count_high" });

    expect(
      evaluateRedisRevocationPressure({
        memoryUtilizationRatio: REDIS_REVOCATION_MEMORY_CRITICAL_RATIO,
        evictedKeysDelta: 0,
        revokedEntryCount: 100,
        evictionPolicy: "noeviction",
      }),
    ).toMatchObject({ level: "critical", reason: "memory_utilization_critical" });

    expect(
      evaluateRedisRevocationPressure({
        memoryUtilizationRatio: 0.5,
        evictedKeysDelta: 3,
        revokedEntryCount: 20,
        evictionPolicy: "allkeys-lru",
      }),
    ).toMatchObject({
      level: "critical",
      reason: "evictions_detected_with_active_revocations",
    });
  });

  it("clamps out-of-range inputs and emits evaluations to the recorder", () => {
    const result = recordRedisRevocationPressure({
      memoryUtilizationRatio: 1.5,
      evictedKeysDelta: -5,
      revokedEntryCount: Number.NaN,
      evictionPolicy: "noeviction",
    });

    expect(result.memoryUtilizationRatio).toBe(1);
    expect(result.evictedKeysDelta).toBe(0);
    expect(result.revokedEntryCount).toBe(0);
    expect(result.level).toBe("critical");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toEqual(result);
  });

  it("records to default OTel instruments without throwing when no test recorder is set", () => {
    __setRedisRevocationRecorderForTests(null);
    expect(() =>
      recordRedisRevocationPressure({
        memoryUtilizationRatio: 0.8,
        evictedKeysDelta: 0,
        revokedEntryCount: 1200,
        evictionPolicy: "noeviction",
      }),
    ).not.toThrow();
  });
});
