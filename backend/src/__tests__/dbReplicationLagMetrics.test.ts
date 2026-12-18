import {
  __resetDbReplicationMetricsForTests,
  __setDbReplicationRecorderForTests,
  recordDbReplicationLag,
  type DbReplicaRole,
} from "../lib/metrics";

describe("recordDbReplicationLag (#849)", () => {
  afterEach(() => {
    __resetDbReplicationMetricsForTests();
  });

  it("records sanitized lag seconds and trade write rate with low-cardinality replica role", () => {
    const samples: Array<{
      replicaRole: DbReplicaRole;
      lagSeconds: number;
      tradeWriteRatePerSec: number;
    }> = [];

    __setDbReplicationRecorderForTests({
      recordDbReplicationLag(replicaRole, lagSeconds, tradeWriteRatePerSec) {
        samples.push({ replicaRole, lagSeconds, tradeWriteRatePerSec });
      },
    });

    recordDbReplicationLag("reader", 3.25, 12.5);
    recordDbReplicationLag("standby", 0.4, 2.0);

    expect(samples).toEqual([
      { replicaRole: "reader", lagSeconds: 3.25, tradeWriteRatePerSec: 12.5 },
      { replicaRole: "standby", lagSeconds: 0.4, tradeWriteRatePerSec: 2.0 },
    ]);
  });

  it("clamps negative and non-finite readings to zero", () => {
    const samples: Array<{
      replicaRole: DbReplicaRole;
      lagSeconds: number;
      tradeWriteRatePerSec: number;
    }> = [];

    __setDbReplicationRecorderForTests({
      recordDbReplicationLag(replicaRole, lagSeconds, tradeWriteRatePerSec) {
        samples.push({ replicaRole, lagSeconds, tradeWriteRatePerSec });
      },
    });

    recordDbReplicationLag("reader", -5, Number.NaN);
    recordDbReplicationLag("standby", Number.POSITIVE_INFINITY, -1);

    expect(samples).toEqual([
      { replicaRole: "reader", lagSeconds: 0, tradeWriteRatePerSec: 0 },
      { replicaRole: "standby", lagSeconds: 0, tradeWriteRatePerSec: 0 },
    ]);
  });
});
