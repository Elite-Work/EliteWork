import os from "node:os";

/** The part of Prisma's `$metrics.json()` output this module reads. */
export interface PoolMetricsSource {
  json(): Promise<{ gauges: Array<{ key: string; value: number }> }>;
}

export interface DbPoolStats {
  /** Connections currently running a query. */
  busy: number;
  /** Queries queued because no connection was free. */
  waiting: number;
  /** Maximum connections this instance may open. */
  limit: number;
  /** `estimated` when DATABASE_URL has no `connection_limit`. */
  limitSource: "configured" | "estimated";
  /** busy / limit, rounded to two decimals. */
  utilization: number;
  saturated: boolean;
}

/**
 * Pool size for this instance: `connection_limit` from the connection string,
 * or Prisma's documented default of `num_cpus * 2 + 1`.
 *
 * Prisma counts physical CPUs while Node reports logical ones, so the fallback
 * can be too high. Set `connection_limit` for an exact utilization figure; the
 * waiting-queries signal is accurate either way.
 */
export function resolvePoolLimit(
  databaseUrl: string | undefined,
): Pick<DbPoolStats, "limit" | "limitSource"> {
  try {
    const configured = Number(new URL(databaseUrl ?? "").searchParams.get("connection_limit"));
    if (Number.isInteger(configured) && configured > 0) {
      return { limit: configured, limitSource: "configured" };
    }
  } catch {
    // Not a parseable URL: fall through to the default.
  }
  return { limit: os.cpus().length * 2 + 1, limitSource: "estimated" };
}

/**
 * Reads the pool gauges and decides whether the pool is saturated: either
 * queries are already queueing, or usage has reached `threshold`.
 */
export async function readDbPoolStats(
  metrics: PoolMetricsSource,
  databaseUrl: string | undefined,
  threshold: number,
): Promise<DbPoolStats> {
  const { gauges } = await metrics.json();
  const gauge = (key: string): number => {
    const value = gauges.find((entry) => entry.key === key)?.value;
    if (value === undefined) throw new Error(`Prisma metric ${key} is missing`);
    return value;
  };

  const busy = gauge("prisma_pool_connections_busy");
  const waiting = gauge("prisma_client_queries_wait");
  const { limit, limitSource } = resolvePoolLimit(databaseUrl);

  return {
    busy,
    waiting,
    limit,
    limitSource,
    utilization: Math.round((busy / limit) * 100) / 100,
    saturated: waiting > 0 || busy / limit >= threshold,
  };
}
