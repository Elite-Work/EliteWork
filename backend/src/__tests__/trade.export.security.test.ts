import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { PrismaClient, Trade, TradeStatus } from "@prisma/client";
import { createTradeExportRouter } from "../routes/trade.export.routes";
import { AuthService } from "../services/auth.service";
import { errorHandler } from "../middleware/errorHandler";

jest.mock("../services/auth.service", () => ({
  AuthService: {
    validateToken: jest.fn(async (token: string) => require("jsonwebtoken").decode(token)),
    isTokenRevoked: jest.fn().mockResolvedValue(false),
  },
}));

describe("trade archive scoping and audit (#821)", () => {
  const participant = StellarSdk.Keypair.random().publicKey();
  const outsider = StellarSdk.Keypair.random().publicKey();
  const counterparty = StellarSdk.Keypair.random().publicKey();
  let token: string;

  const trade = {
    id: 1,
    tradeId: "1001",
    buyerAddress: participant.toLowerCase(),
    sellerAddress: counterparty.toLowerCase(),
    amountUsdc: "100",
    commodity: null,
    buyerLossBps: 5000,
    sellerLossBps: 5000,
    version: 0,
    status: TradeStatus.COMPLETED,
    fundedAt: null,
    deliveredAt: null,
    completedAt: null,
    expiresAt: null,
    expiredAt: null,
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
    updatedAt: new Date("2026-06-02T00:00:00.000Z"),
  } as Trade;

  function makeApp(auditCreate = jest.fn().mockResolvedValue({})) {
    const prisma = {
      trade: {
        findMany: jest.fn().mockResolvedValue([trade]),
        count: jest.fn().mockResolvedValue(1),
        findFirst: jest.fn().mockResolvedValue(trade),
      },
      adminActionAudit: { create: auditCreate },
    };
    const app = express();
    app.use(express.json());
    app.use("/trades", createTradeExportRouter(prisma as unknown as PrismaClient));
    app.use(errorHandler);
    return { app, prisma, auditCreate };
  }

  beforeAll(() => {
    const now = Math.floor(Date.now() / 1000);
    token = jwt.sign(
      {
        walletAddress: participant,
        jti: "archive-jti",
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
  });

  it("denies unauthenticated archive downloads", async () => {
    const { app, prisma } = makeApp();
    const res = await request(app).get("/trades/export?format=csv");
    expect(res.status).toBe(401);
    expect(prisma.trade.findMany).not.toHaveBeenCalled();
  });

  it("scopes the export query to the caller as buyer or seller only", async () => {
    const { app, prisma } = makeApp();
    const res = await request(app)
      .get("/trades/export?format=json")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(prisma.trade.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { buyerAddress: participant.toLowerCase() },
            { sellerAddress: participant.toLowerCase() },
          ],
        }),
      }),
    );
  });

  it("does not let a non-participant retrieve a PDF receipt", async () => {
    const { app, prisma } = makeApp();
    prisma.trade.findFirst.mockResolvedValueOnce(null);
    const outsiderToken = jwt.sign(
      {
        walletAddress: outsider,
        jti: "outsider-jti",
        iss: process.env.JWT_ISSUER,
        aud: process.env.JWT_AUDIENCE,
        nbf: Math.floor(Date.now() / 1000) - 1,
      },
      process.env.JWT_SECRET!,
      { algorithm: "HS256" },
    );

    const res = await request(app)
      .get("/trades/export?format=pdf&tradeId=1001")
      .set("Authorization", `Bearer ${outsiderToken}`);

    expect(res.status).toBe(404);
    expect(prisma.trade.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tradeId: "1001",
        OR: [{ buyerAddress: outsider.toLowerCase() }, { sellerAddress: outsider.toLowerCase() }],
      }),
    });
  });

  it("writes an audit record for each archive download without storing PII in logs", async () => {
    const { app, auditCreate } = makeApp();
    const res = await request(app)
      .get("/trades/export?format=csv")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "TRADE_ARCHIVE_DOWNLOAD",
        actorAddress: participant.toLowerCase(),
        targetReference: "trades-archive:csv",
      }),
    });
  });

  it("fails closed when the audit record cannot be written", async () => {
    const failingAudit = jest.fn().mockRejectedValue(new Error("audit storage unavailable"));
    const { app } = makeApp(failingAudit);
    const res = await request(app)
      .get("/trades/export?format=json")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(500);
    expect(res.body.items).toBeUndefined();
  });
});
