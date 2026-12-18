import os from "node:os";
import { readDbPoolStats, resolvePoolLimit } from "../dbPoolHealth";

const URL_WITH_LIMIT = "postgresql://u:p@localhost:5432/amana?connection_limit=10";

const metrics = (busy: number, waiting: number) => ({
  json: async () => ({
    gauges: [
      { key: "prisma_pool_connections_busy", value: busy },
      { key: "prisma_client_queries_wait", value: waiting },
    ],
  }),
});

describe("resolvePoolLimit", () => {
  it("reads connection_limit from the connection string", () => {
    expect(resolvePoolLimit(URL_WITH_LIMIT)).toEqual({ limit: 10, limitSource: "configured" });
  });

  it.each([
    ["no connection_limit", "postgresql://localhost:5432/amana"],
    ["a zero limit", "postgresql://localhost:5432/amana?connection_limit=0"],
    ["a non-numeric limit", "postgresql://localhost:5432/amana?connection_limit=many"],
    ["an unparseable URL", "not a url"],
    ["no URL", undefined],
  ])("estimates Prisma's default for %s", (_label, url) => {
    expect(resolvePoolLimit(url)).toEqual({
      limit: os.cpus().length * 2 + 1,
      limitSource: "estimated",
    });
  });
});

describe("readDbPoolStats", () => {
  it.each([
    ["idle", 0, 0, false],
    ["just below the threshold", 8, 0, false],
    ["exactly at the threshold", 9, 0, true],
    ["full", 10, 0, true],
    ["queueing below the threshold", 5, 1, true],
  ])("%s: busy=%i waiting=%i → saturated=%s", async (_label, busy, waiting, saturated) => {
    const stats = await readDbPoolStats(metrics(busy, waiting), URL_WITH_LIMIT, 0.9);

    expect(stats).toEqual({
      busy,
      waiting,
      limit: 10,
      limitSource: "configured",
      utilization: busy / 10,
      saturated,
    });
  });

  it("throws when a gauge is missing instead of reporting a healthy pool", async () => {
    await expect(
      readDbPoolStats({ json: async () => ({ gauges: [] }) }, URL_WITH_LIMIT, 0.9),
    ).rejects.toThrow("prisma_pool_connections_busy");
  });
});
