import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createEscrowReleaseRouter } from "../routes/escrow.release.routes";
import { AuthService } from "../services/auth.service";
import { errorHandler } from "../middleware/errorHandler";
import { DuplicatePayoutError } from "../services/payoutIntent.service";

jest.mock("../services/auth.service", () => ({
  AuthService: {
    validateToken: jest.fn(async (token: string) => {
      const jwt = require("jsonwebtoken");
      return jwt.decode(token);
    }),
    isTokenRevoked: jest.fn().mockResolvedValue(false),
  },
}));

describe("Escrow milestone release route", () => {
  const buyerAddress = StellarSdk.Keypair.random().publicKey();
  const sellerAddress = StellarSdk.Keypair.random().publicKey();
  let token: string;

  const mockPrisma = {
    trade: { findFirst: jest.fn() },
    escrowReleaseMilestone: { findMany: jest.fn() },
  } as any;
  const contractService = {
    buildReleaseMilestoneTx: jest.fn(),
  };
  // Issue #179: the route claims a payout intent before building anything, so
  // the release path needs one injected rather than the live service.
  const payoutIntents = {
    claim: jest.fn(),
  };
  const rejections = { record: jest.fn().mockResolvedValue(undefined) };

  const app = express();
  app.use(express.json());
  app.use(
    "/trades",
    createEscrowReleaseRouter(
      mockPrisma,
      contractService as any,
      payoutIntents as any,
      rejections,
    ),
  );
  app.use(errorHandler);

  beforeAll(() => {
    const now = Math.floor(Date.now() / 1000);
    token = jwt.sign(
      {
        walletAddress: buyerAddress,
        jti: "escrow-release-jti",
        iss: process.env.JWT_ISSUER,
        aud: process.env.JWT_AUDIENCE,
        nbf: now - 1,
      },
      process.env.JWT_SECRET!,
      { algorithm: "HS256" },
    );
  });

  beforeEach(() => {
    jest.spyOn(AuthService, "isTokenRevoked").mockResolvedValue(false);
    jest.clearAllMocks();
    mockPrisma.trade.findFirst.mockResolvedValue({
      tradeId: "4294967297",
      buyerAddress,
      sellerAddress,
      status: "FUNDED",
    });
    payoutIntents.claim.mockResolvedValue({
      intent: { idempotencyKey: "intent-key-1", status: "PENDING", txHash: null },
      duplicate: false,
    });
  });

  it("returns unsigned XDR for a due milestone", async () => {
    mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([
      {
        milestoneIndex: 0,
        amountUsdc: "100.0000000",
        dueAt: new Date(Date.now() - 60_000),
        releasedAt: null,
      },
    ]);
    contractService.buildReleaseMilestoneTx.mockResolvedValue({ unsignedXdr: "AAAA-partial-xdr" });

    const res = await request(app)
      .post("/trades/4294967297/release/milestone")
      .set("Authorization", `Bearer ${token}`)
      .send({ milestoneIndex: 0 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      unsignedXdr: "AAAA-partial-xdr",
      idempotencyKey: "intent-key-1",
    });
    expect(contractService.buildReleaseMilestoneTx).toHaveBeenCalledWith({
      tradeId: "4294967297",
      sourceAddress: buyerAddress,
      milestoneIndex: 0,
    });
  });

  it("rejects an early milestone with a clear error", async () => {
    mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([
      {
        milestoneIndex: 0,
        amountUsdc: "100.0000000",
        dueAt: new Date(Date.now() + 60_000),
        releasedAt: null,
      },
    ]);

    const res = await request(app)
      .post("/trades/4294967297/release/milestone")
      .set("Authorization", `Bearer ${token}`)
      .send({ milestoneIndex: 0 });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Milestone is not due yet");
    expect(contractService.buildReleaseMilestoneTx).not.toHaveBeenCalled();
  });

  it("does not build a second transaction when an intent is already in flight", async () => {
    mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([
      {
        milestoneIndex: 0,
        amountUsdc: "100.0000000",
        dueAt: new Date(Date.now() - 60_000),
        releasedAt: null,
      },
    ]);
    payoutIntents.claim.mockResolvedValue({
      intent: { idempotencyKey: "intent-key-1", status: "SUBMITTED", txHash: "tx-1" },
      duplicate: true,
    });

    const res = await request(app)
      .post("/trades/4294967297/release/milestone")
      .set("Authorization", `Bearer ${token}`)
      .send({ milestoneIndex: 0 });

    expect(res.status).toBe(409);
    expect(res.body.txHash).toBe("tx-1");
    expect(contractService.buildReleaseMilestoneTx).not.toHaveBeenCalled();
  });

  it("refuses a retry for a milestone that already settled on-chain", async () => {
    mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([
      {
        milestoneIndex: 0,
        amountUsdc: "100.0000000",
        dueAt: new Date(Date.now() - 60_000),
        releasedAt: null,
      },
    ]);
    payoutIntents.claim.mockRejectedValue(
      new DuplicatePayoutError({
        idempotencyKey: "intent-key-1",
        txHash: "tx-1",
      } as never),
    );

    const res = await request(app)
      .post("/trades/4294967297/release/milestone")
      .set("Authorization", `Bearer ${token}`)
      .send({ milestoneIndex: 0 });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("This milestone has already been released");
    expect(contractService.buildReleaseMilestoneTx).not.toHaveBeenCalled();
  });

  it("passes a caller-supplied Idempotency-Key through to the claim", async () => {
    mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([
      {
        milestoneIndex: 0,
        amountUsdc: "100.0000000",
        dueAt: new Date(Date.now() - 60_000),
        releasedAt: null,
      },
    ]);
    contractService.buildReleaseMilestoneTx.mockResolvedValue({ unsignedXdr: "x" });

    await request(app)
      .post("/trades/4294967297/release/milestone")
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "client-supplied-key")
      .send({ milestoneIndex: 0 });

    expect(payoutIntents.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: "client-supplied-key",
        kind: "MILESTONE_RELEASE",
        tradeId: "4294967297",
        milestoneIndex: 0,
        amountUsdc: "100.0000000",
        destination: sellerAddress,
      }),
    );
  });

  it("rejects a completed schedule", async () => {
    mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([
      {
        milestoneIndex: 0,
        dueAt: new Date(Date.now() - 60_000),
        releasedAt: new Date(),
      },
      {
        milestoneIndex: 1,
        dueAt: new Date(Date.now() - 60_000),
        releasedAt: new Date(),
      },
    ]);

    const res = await request(app)
      .post("/trades/4294967297/release/milestone")
      .set("Authorization", `Bearer ${token}`)
      .send({ milestoneIndex: 1 });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Release schedule is already completed");
    expect(contractService.buildReleaseMilestoneTx).not.toHaveBeenCalled();
  });

  describe("structured rejection reasons (issue #702)", () => {
    const DAY = 86_400_000;
    const milestone = (overrides: Record<string, unknown> = {}) => ({
      milestoneIndex: 0,
      amountUsdc: "100.0000000",
      dueAt: new Date(Date.now() - DAY),
      releasedAt: null,
      ...overrides,
    });
    const release = (body: Record<string, unknown> = { milestoneIndex: 0 }) =>
      request(app)
        .post("/trades/4294967297/release/milestone")
        .set("Authorization", `Bearer ${token}`)
        .send(body);

    it("records nothing for a successful release", async () => {
      mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([milestone()]);
      contractService.buildReleaseMilestoneTx.mockResolvedValue({ unsignedXdr: "x" });

      expect((await release()).status).toBe(200);
      expect(rejections.record).not.toHaveBeenCalled();
    });

    it("records nothing for a trade that does not exist", async () => {
      mockPrisma.trade.findFirst.mockResolvedValue(null);

      expect((await release()).status).toBe(404);
      expect(rejections.record).not.toHaveBeenCalled();
    });

    it("records the trade status when it does not allow a release", async () => {
      mockPrisma.trade.findFirst.mockResolvedValue({
        tradeId: "4294967297",
        buyerAddress,
        sellerAddress,
        status: "DISPUTED",
      });

      expect((await release()).status).toBe(400);
      expect(rejections.record).toHaveBeenCalledWith(
        expect.objectContaining({
          tradeId: "4294967297",
          kind: "MILESTONE_RELEASE",
          milestoneIndex: 0,
          requestedBy: buyerAddress,
          reasonCode: "INVALID_TRADE_STATUS",
          details: { currentStatus: "DISPUTED" },
        }),
      );
    });

    it("records an unauthorized caller", async () => {
      mockPrisma.trade.findFirst.mockResolvedValue({
        tradeId: "4294967297",
        buyerAddress: sellerAddress,
        sellerAddress,
        status: "FUNDED",
      });

      expect((await release()).status).toBe(403);
      expect(rejections.record).toHaveBeenCalledWith(
        expect.objectContaining({ reasonCode: "CALLER_NOT_AUTHORIZED" }),
      );
    });

    it.each([
      ["RELEASE_SCHEDULE_NOT_FOUND", 404, () => [], 0],
      [
        "RELEASE_SCHEDULE_COMPLETED",
        409,
        () => [milestone({ releasedAt: new Date() })],
        0,
      ],
      ["MILESTONE_OUT_OF_RANGE", 400, () => [milestone()], 7],
      [
        "MILESTONE_ALREADY_RELEASED",
        409,
        () => [milestone({ releasedAt: new Date() }), milestone({ milestoneIndex: 1 })],
        0,
      ],
      [
        "MILESTONE_NOT_DUE",
        400,
        () => [milestone({ dueAt: new Date(Date.now() + DAY) })],
        0,
      ],
    ])("records %s with HTTP %i", async (reasonCode, status, schedule, milestoneIndex) => {
      mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue(schedule());

      const res = await release({ milestoneIndex });

      expect(res.status).toBe(status);
      expect(rejections.record).toHaveBeenCalledTimes(1);
      expect(rejections.record).toHaveBeenCalledWith(
        expect.objectContaining({ reasonCode, milestoneIndex, message: res.body.error }),
      );
    });

    it("records a duplicate of an unresolved payout with its intent", async () => {
      mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([milestone()]);
      payoutIntents.claim.mockResolvedValue({
        intent: { idempotencyKey: "intent-key-1", status: "SUBMITTED", txHash: "tx-1" },
        duplicate: true,
      });

      expect((await release()).status).toBe(409);
      expect(rejections.record).toHaveBeenCalledWith(
        expect.objectContaining({
          reasonCode: "PAYOUT_IN_PROGRESS",
          idempotencyKey: "intent-key-1",
          details: { intentStatus: "SUBMITTED", txHash: "tx-1" },
        }),
      );
    });

    it("records a retry of a settled payout", async () => {
      mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([milestone()]);
      payoutIntents.claim.mockRejectedValue(
        new DuplicatePayoutError({ idempotencyKey: "intent-key-1", txHash: "tx-1" } as never),
      );

      expect((await release()).status).toBe(409);
      expect(rejections.record).toHaveBeenCalledWith(
        expect.objectContaining({ reasonCode: "PAYOUT_ALREADY_SETTLED", details: { txHash: "tx-1" } }),
      );
    });

    it("records a failed transaction build and still returns the error", async () => {
      mockPrisma.escrowReleaseMilestone.findMany.mockResolvedValue([milestone()]);
      contractService.buildReleaseMilestoneTx.mockRejectedValue(new Error("simulation failed"));

      expect((await release()).status).toBe(500);
      expect(rejections.record).toHaveBeenCalledWith(
        expect.objectContaining({
          reasonCode: "TX_BUILD_FAILED",
          message: "simulation failed",
          idempotencyKey: "intent-key-1",
        }),
      );
    });
  });
});
