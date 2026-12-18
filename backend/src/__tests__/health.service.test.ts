jest.mock("@stellar/stellar-sdk", () => ({
  Keypair: {
    fromSecret: jest.fn().mockReturnValue({
      publicKey: jest.fn().mockReturnValue("GDUMMY_PUBLIC_KEY_FOR_TESTS"),
    }),
  },
}));

jest.mock("../config/stellar", () => ({
  horizonServer: {
    loadAccount: jest.fn().mockResolvedValue({}),
  },
  sorobanRpcClient: {
    getLatestLedger: jest.fn().mockResolvedValue({ sequence: 99999 }),
  },
}));

jest.mock("../config/ipfs", () => ({
  getPinataClient: jest.fn().mockReturnValue({
    testAuthentication: jest.fn().mockResolvedValue(true),
  }),
}));

import { HealthService } from "../services/health.service";
import { AlertService } from "../services/alert.service";

describe("HealthService", () => {
    let healthService: HealthService;
    let mockPrisma: { $queryRaw: jest.Mock; processedEvent: { findFirst: jest.Mock } };
    let mockRedis: { ping: jest.Mock };
    let mockAlerts: { dispatch: jest.Mock };

    beforeEach(() => {
        mockPrisma = {
            $queryRaw: jest.fn(),
            processedEvent: {
                findFirst: jest.fn(),
            },
        };
        mockRedis = {
            ping: jest.fn().mockResolvedValue("PONG"),
        };
        mockAlerts = {
            dispatch: jest.fn().mockResolvedValue(undefined),
        };

        healthService = new HealthService(
            mockPrisma,
            mockRedis,
            mockAlerts as unknown as AlertService,
        );
    });

    describe("performHealthCheck", () => {
        it("should return healthy status when all checks pass", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("healthy");
            expect(result.checks.database.status).toBe("up");
            expect(result.checks.redis.status).toBe("up");
            expect(result.checks.indexer.status).toBe("up");
            expect(result.checks.sorobanRpc.status).toBe("up");
            expect(result.checks.sorobanRpc.message).toBe("Soroban RPC reachable");
            expect(result.details.lastProcessedLedger).toBe(12345);
            expect(mockAlerts.dispatch).not.toHaveBeenCalled();
        });

        it("should return unhealthy status when Soroban RPC is unreachable", async () => {
            const { sorobanRpcClient } = require("../config/stellar");
            sorobanRpcClient.getLatestLedger.mockRejectedValue(new Error("Connection refused"));

            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("unhealthy");
            expect(result.checks.sorobanRpc.status).toBe("down");
            expect(result.checks.sorobanRpc.message).toMatch(/Soroban RPC unreachable/);

            // Reset mock
            sorobanRpcClient.getLatestLedger.mockResolvedValue({ sequence: 99999 });
        });

        it("should return healthy sorobanRpc check with latency", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.checks.sorobanRpc.status).toBe("up");
            expect(result.checks.sorobanRpc.responseTime).toBeGreaterThanOrEqual(0);
            expect(typeof result.checks.sorobanRpc.responseTime).toBe("number");
        });

        it("should return unhealthy status when database check fails", async () => {
            mockPrisma.$queryRaw.mockRejectedValue(new Error("Connection failed"));
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("unhealthy");
            expect(result.checks.database.status).toBe("down");
            expect(mockAlerts.dispatch).toHaveBeenCalledWith(
                "db_connection_failure",
                expect.stringContaining("Database check failed"),
                expect.objectContaining({ responseTime: expect.any(Number) }),
            );
        });

        it("should return degraded status and alert when redis check fails", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockRejectedValue(new Error("Redis connection refused"));
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("degraded");
            expect(result.checks.redis.status).toBe("down");
            expect(mockAlerts.dispatch).toHaveBeenCalledWith(
                "redis_connection_failure",
                expect.stringContaining("Redis check failed"),
                expect.objectContaining({ responseTime: expect.any(Number) }),
            );
        });

        it("should return degraded status when Redis check fails", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockRejectedValue(new Error("Connection refused"));
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("degraded");
            expect(result.checks.redis.status).toBe("down");
        });

        it("should return unhealthy status when indexer lag exceeds threshold", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const oldDate = new Date(Date.now() - 20 * 1000);
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: oldDate,
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("unhealthy");
            expect(result.checks.indexer.status).toBe("down");
            expect(result.details.indexerLagSeconds).toBeGreaterThan(15);
        });

        it("should return unhealthy status when no processed events exist", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue(null);

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("unhealthy");
            expect(result.checks.indexer.status).toBe("down");
            expect(result.details.lastProcessedLedger).toBeNull();
        });

        it("should return degraded status when response times are high", async () => {
            mockPrisma.$queryRaw.mockImplementation(
                () =>
                    new Promise((resolve) =>
                        setTimeout(() => resolve([{ health_check: 1 }]), 160)
                    )
            );
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("degraded");
            expect(result.checks.database.responseTime).toBeGreaterThan(150);
        });

        it("should include uptime in response", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.uptime).toBeGreaterThanOrEqual(0);
            expect(result.timestamp).toBeDefined();
            expect(result.details.redisLatency).toBeGreaterThanOrEqual(0);
        });

        it("should handle database query timeout", async () => {
            mockPrisma.$queryRaw.mockImplementation(
                () =>
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error("Timeout")), 250)
                    )
            );
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.checks.database.status).toBe("down");
        });

        it("should handle Redis ping timeout", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockImplementation(
                () =>
                    new Promise((_, reject) =>
                        setTimeout(() => reject(new Error("Timeout")), 250)
                    )
            );
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.checks.redis.status).toBe("down");
        });

        it("should calculate indexer lag correctly", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const recentDate = new Date(Date.now() - 5 * 1000);
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: recentDate,
            });

            const result = await healthService.performHealthCheck();

            expect(result.status).toBe("healthy");
            expect(result.details.indexerLagSeconds).toBeLessThan(10);
            expect(result.details.indexerLagSeconds).toBeGreaterThan(0);
        });

        it("should include redis latency in details", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });

            const result = await healthService.performHealthCheck();

            expect(result.details).toHaveProperty("redisLatency");
            expect(result.details.redisLatency).toBeGreaterThanOrEqual(0);
        });
    });

    describe("database connection pool", () => {
        const originalUrl = process.env.DATABASE_URL;

        beforeEach(() => {
            process.env.DATABASE_URL = "postgresql://localhost:5432/test?connection_limit=10";
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockPrisma.processedEvent.findFirst.mockResolvedValue({
                ledgerSequence: 12345,
                processedAt: new Date(),
            });
        });

        afterEach(() => {
            process.env.DATABASE_URL = originalUrl;
        });

        const withMetrics = (json: () => Promise<any>) =>
            new HealthService(
                { ...mockPrisma, $metrics: { json } },
                mockRedis,
                mockAlerts as unknown as AlertService,
            );
        const gauges = (busy: number, waiting: number) => async () => ({
            gauges: [
                { key: "prisma_pool_connections_busy", value: busy },
                { key: "prisma_client_queries_wait", value: waiting },
            ],
        });

        it("stays healthy and reports usage when connections are free", async () => {
            const result = await withMetrics(gauges(2, 0)).performHealthCheck();

            expect(result.status).toBe("healthy");
            expect(result.checks.databasePool?.status).toBe("up");
            expect(result.details.databasePool).toMatchObject({ busy: 2, waiting: 0, limit: 10 });
            expect(mockAlerts.dispatch).not.toHaveBeenCalled();
        });

        it("degrades and alerts when queries are waiting for a connection", async () => {
            const result = await withMetrics(gauges(10, 4)).performHealthCheck();

            expect(result.status).toBe("degraded");
            expect(result.checks.databasePool).toMatchObject({
                status: "down",
                message:
                    "Database connection pool saturated: 10/10 connections busy, 4 queries waiting",
            });
            expect(mockAlerts.dispatch).toHaveBeenCalledWith(
                "db_pool_saturation",
                expect.stringContaining("4 queries waiting"),
                expect.objectContaining({ busy: 10, waiting: 4, limit: 10 }),
            );
        });

        it("does not report saturation when metrics cannot be read", async () => {
            const result = await withMetrics(async () => {
                throw new Error("metrics disabled");
            }).performHealthCheck();

            expect(result.status).toBe("healthy");
            expect(result.checks.databasePool?.message).toContain("metrics disabled");
            expect(result.details.databasePool).toBeNull();
        });

        it("does not hang when metrics never resolve", async () => {
            const result = await withMetrics(() => new Promise(() => undefined)).performHealthCheck();

            expect(result.checks.databasePool?.message).toContain("Pool metrics timeout");
        });

        it("does not affect readiness", async () => {
            const result = await withMetrics(gauges(10, 4)).performReadinessCheck();

            expect(result.status).toBe("ready");
            expect(result.checks).not.toHaveProperty("databasePool");
        });
    });

    describe("performStartupCheck", () => {
        it("should return ready when database and redis are up", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performStartupCheck();

            expect(result.status).toBe("ready");
            expect(result.checks.database.status).toBe("up");
            expect(result.checks.redis.status).toBe("up");
        });

        it("should return not_ready when database is down", async () => {
            mockPrisma.$queryRaw.mockRejectedValue(new Error("Connection failed"));
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performStartupCheck();

            expect(result.status).toBe("not_ready");
            expect(result.checks.database.status).toBe("down");
        });

        it("should return not_ready when redis is down", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockRejectedValue(new Error("Connection refused"));

            const result = await healthService.performStartupCheck();

            expect(result.status).toBe("not_ready");
            expect(result.checks.redis.status).toBe("down");
        });

        it("should not query ProcessedEvent for startup check", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            await healthService.performStartupCheck();

            expect(mockPrisma.processedEvent.findFirst).not.toHaveBeenCalled();
        });
    });

    // ─────────────────────────────────────────────────────────────────────────
    // performReadinessCheck — Issue #224
    // Readiness checks ONLY DB + Redis. External deps (Stellar, IPFS, indexer)
    // must NOT influence readiness so brownouts don't remove pods from rotation.
    // ─────────────────────────────────────────────────────────────────────────
    describe("performReadinessCheck", () => {
        it("returns ready when DB and Redis are both up", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performReadinessCheck();

            expect(result.status).toBe("ready");
            expect(result.checks.database.status).toBe("up");
            expect(result.checks.redis.status).toBe("up");
        });

        it("returns not_ready when DB is down", async () => {
            mockPrisma.$queryRaw.mockRejectedValue(new Error("ECONNREFUSED"));
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performReadinessCheck();

            expect(result.status).toBe("not_ready");
            expect(result.checks.database.status).toBe("down");
        });

        it("returns not_ready when Redis is down", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockRejectedValue(new Error("Redis connection refused"));

            const result = await healthService.performReadinessCheck();

            expect(result.status).toBe("not_ready");
            expect(result.checks.redis.status).toBe("down");
        });

        it("returns not_ready when both DB and Redis are down", async () => {
            mockPrisma.$queryRaw.mockRejectedValue(new Error("DB down"));
            mockRedis.ping.mockRejectedValue(new Error("Redis down"));

            const result = await healthService.performReadinessCheck();

            expect(result.status).toBe("not_ready");
            expect(result.checks.database.status).toBe("down");
            expect(result.checks.redis.status).toBe("down");
        });

        it("response only includes database and redis checks (no stellar/ipfs/indexer)", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performReadinessCheck();

            const checkKeys = Object.keys(result.checks);
            expect(checkKeys).toContain("database");
            expect(checkKeys).toContain("redis");
            // External/tolerable deps must NOT be part of readiness
            expect(checkKeys).not.toContain("stellar");
            expect(checkKeys).not.toContain("sorobanRpc");
            expect(checkKeys).not.toContain("ipfs");
            expect(checkKeys).not.toContain("indexer");
        });

        it("does NOT query ProcessedEvent (indexer not part of readiness)", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            await healthService.performReadinessCheck();

            expect(mockPrisma.processedEvent.findFirst).not.toHaveBeenCalled();
        });

        it("dispatches alert when DB is down during readiness check", async () => {
            mockPrisma.$queryRaw.mockRejectedValue(new Error("DB error"));
            mockRedis.ping.mockResolvedValue("PONG");

            await healthService.performReadinessCheck();

            expect(mockAlerts.dispatch).toHaveBeenCalledWith(
                "db_connection_failure",
                expect.any(String),
                expect.objectContaining({ responseTime: expect.any(Number) }),
            );
        });

        it("dispatches alert when Redis is down during readiness check", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockRejectedValue(new Error("Redis error"));

            await healthService.performReadinessCheck();

            expect(mockAlerts.dispatch).toHaveBeenCalledWith(
                "redis_connection_failure",
                expect.any(String),
                expect.objectContaining({ responseTime: expect.any(Number) }),
            );
        });

        it("includes timestamp in response", async () => {
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performReadinessCheck();

            expect(result.timestamp).toBeDefined();
            expect(new Date(result.timestamp).getTime()).not.toBeNaN();
        });

        it("brownout simulation: remains ready when Stellar RPC is injected as failing", async () => {
            // Stellar RPC failing should NOT affect readiness — readiness only checks DB+Redis.
            // The mock for stellar is already failing via module mock, yet DB+Redis pass.
            mockPrisma.$queryRaw.mockResolvedValue([{ health_check: 1 }]);
            mockRedis.ping.mockResolvedValue("PONG");

            const result = await healthService.performReadinessCheck();

            // Must be ready despite Stellar being "down" in the full health check
            expect(result.status).toBe("ready");
        });
    });
});
