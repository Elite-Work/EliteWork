import type { PrismaClient } from "@prisma/client";

jest.mock("../../lib/db", () => ({ prisma: {} }));
jest.mock("../../lib/metrics", () => ({ recordSettlementRejection: jest.fn() }));
jest.mock("../../middleware/logger", () => ({
  appLogger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { recordSettlementRejection } from "../../lib/metrics";
import { appLogger } from "../../middleware/logger";
import { SettlementRejectionService } from "../settlementRejection.service";

describe("SettlementRejectionService", () => {
  const table = { create: jest.fn(), findMany: jest.fn() };
  const service = new SettlementRejectionService({
    settlementRejection: table,
  } as unknown as PrismaClient);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("logs, counts and stores the structured reason", async () => {
    await service.record({
      tradeId: "trade-1",
      kind: "MILESTONE_RELEASE",
      milestoneIndex: 0,
      reasonCode: "MILESTONE_NOT_DUE",
      message: "Milestone is not due yet",
      requestedBy: "GBUYER",
      details: { dueAt: "2027-01-01T00:00:00.000Z" },
    });

    expect(table.create).toHaveBeenCalledWith({
      data: {
        tradeId: "trade-1",
        kind: "MILESTONE_RELEASE",
        milestoneIndex: 0,
        reasonCode: "MILESTONE_NOT_DUE",
        message: "Milestone is not due yet",
        retryable: true,
        requestedBy: "GBUYER",
        idempotencyKey: null,
        details: { dueAt: "2027-01-01T00:00:00.000Z" },
      },
    });
    expect(recordSettlementRejection).toHaveBeenCalledWith("MILESTONE_RELEASE", "MILESTONE_NOT_DUE");
    expect(appLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tradeId: "trade-1", reasonCode: "MILESTONE_NOT_DUE" }),
      "Settlement attempt rejected",
    );
  });

  it("truncates values that would not fit their column", async () => {
    await service.record({
      tradeId: "trade-1",
      kind: "RELEASE",
      reasonCode: "TX_BUILD_FAILED",
      message: "x".repeat(5000),
      idempotencyKey: "k".repeat(300),
    });

    const { data } = table.create.mock.calls[0][0];
    expect(data.message).toHaveLength(2000);
    expect(data.idempotencyKey).toHaveLength(255);
  });

  it("never throws when the database is unavailable", async () => {
    table.create.mockRejectedValue(new Error("db down"));

    await expect(
      service.record({
        tradeId: "trade-1",
        kind: "RELEASE",
        reasonCode: "CALLER_NOT_AUTHORIZED",
        message: "no",
      }),
    ).resolves.toBeUndefined();

    expect(appLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ tradeId: "trade-1", reasonCode: "CALLER_NOT_AUTHORIZED" }),
      "Failed to persist settlement rejection",
    );
  });

  it("lists newest first with a default limit", async () => {
    table.findMany.mockResolvedValue([]);

    await service.list({ tradeId: "trade-1" });

    expect(table.findMany).toHaveBeenCalledWith({
      where: { tradeId: "trade-1", reasonCode: undefined },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    });
  });
});
