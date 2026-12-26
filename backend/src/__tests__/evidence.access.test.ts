import { Readable } from "node:stream";
import express, { NextFunction, Request, Response } from "express";
import request from "supertest";
import { DisputeStatus, TradeStatus } from "@prisma/client";
import { createEvidenceRouter } from "../routes/evidence.routes";
import { EvidenceService } from "../services/evidence.service";
import {
  DisputeEvidenceAccessDeniedError,
  TradeEvidenceListService,
} from "../services/trade.evidence.service";
import { IPFSService } from "../services/ipfs.service";
import { envSchema } from "../config/env";
import { evaluateEvidenceRetention } from "../lib/evidenceRetention";

const BUYER = "GCBUYER0000000000000000000000000000000000000000000000000";
const SELLER = "GCSELLER000000000000000000000000000000000000000000000000";
const MEDIATOR = "GCMEDIATOR0000000000000000000000000000000000000000000000";
const STRANGER = "GCSTRANGER00000000000000000000000000000000000000000000000";
const CID = "bafyevidence";
const DAY_MS = 24 * 60 * 60 * 1000;

// The wallet is taken from a header so one test can act as several users.
jest.mock("../middleware/auth.middleware", () => ({
  authMiddleware: (
    req: Request & { user?: { walletAddress: string } },
    _res: Response,
    next: NextFunction,
  ) => {
    req.user = { walletAddress: String(req.headers["x-test-wallet"]) };
    next();
  },
}));

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

function evidenceRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    tradeId: "trade-1",
    cid: CID,
    filename: "proof.mp4",
    mimeType: "video/mp4",
    uploadedBy: BUYER,
    createdAt: daysAgo(1),
    trade: {
      buyerAddress: BUYER,
      sellerAddress: SELLER,
      status: TradeStatus.DISPUTED as TradeStatus,
      dispute: { status: DisputeStatus.OPEN as DisputeStatus } as { status: DisputeStatus } | null,
    },
    ...overrides,
  };
}

const settledTrade = {
  buyerAddress: BUYER,
  sellerAddress: SELLER,
  status: TradeStatus.COMPLETED,
  dispute: { status: DisputeStatus.RESOLVED },
};

beforeEach(() => {
  process.env.ADMIN_STELLAR_PUBKEYS = MEDIATOR;
  process.env.EVIDENCE_METADATA_RETENTION_DAYS = "90";
});

afterEach(() => {
  delete process.env.ADMIN_STELLAR_PUBKEYS;
  delete process.env.EVIDENCE_METADATA_RETENTION_DAYS;
});

describe("GET /evidence/:cid/stream access", () => {
  function setup(records: unknown[]) {
    const prisma = {
      trade: { findUnique: jest.fn() },
      tradeEvidence: { findMany: jest.fn().mockResolvedValue(records), create: jest.fn() },
    };
    const service = new EvidenceService(
      prisma as unknown as ConstructorParameters<typeof EvidenceService>[0],
    );
    const streamSpy = jest.spyOn(service, "streamFromIPFS").mockImplementation((async () => ({
      status: 200,
      headers: { "content-type": "video/mp4" },
      data: Readable.from(Buffer.from("ok")),
    })) as unknown as typeof service.streamFromIPFS);
    const app = express();
    app.use(createEvidenceRouter(service));
    const stream = (wallet: string) =>
      request(app).get(`/evidence/${CID}/stream`).set("x-test-wallet", wallet);
    return { stream, streamSpy };
  }

  it.each([
    ["buyer", BUYER],
    ["seller", SELLER],
    ["buyer with different letter case", BUYER.toLowerCase()],
    ["mediator", MEDIATOR],
  ])("streams to the %s", async (_role, wallet) => {
    const { stream, streamSpy } = setup([evidenceRecord()]);
    await stream(wallet).expect(200);
    expect(streamSpy).toHaveBeenCalledWith(CID, undefined);
  });

  it("returns 403 to a stranger without contacting the gateway", async () => {
    const { stream, streamSpy } = setup([evidenceRecord()]);
    const res = await stream(STRANGER).expect(403);
    expect(res.body).toEqual({ error: "Access denied: you are not a party to this trade" });
    expect(streamSpy).not.toHaveBeenCalled();
  });

  it("returns 404 for a CID that is not recorded as evidence, even to a mediator", async () => {
    const { stream, streamSpy } = setup([]);
    const res = await stream(MEDIATOR).expect(404);
    expect(res.body).toEqual({ error: "Evidence not found" });
    expect(streamSpy).not.toHaveBeenCalled();
  });

  it("allows a party when the same file is attached to several trades", async () => {
    const other = { ...settledTrade, buyerAddress: STRANGER, sellerAddress: STRANGER };
    const { stream } = setup([evidenceRecord({ trade: other }), evidenceRecord()]);
    await stream(BUYER).expect(200);
  });

  it("returns 410 with the policy details once retention has ended", async () => {
    const createdAt = daysAgo(91);
    const { stream, streamSpy } = setup([evidenceRecord({ createdAt, trade: settledTrade })]);
    const res = await stream(BUYER).expect(410);
    expect(res.body).toEqual({
      error: "Evidence is no longer available: the retention period has ended",
      details: {
        retentionDays: 90,
        expiredAt: new Date(createdAt.getTime() + 90 * DAY_MS).toISOString(),
      },
    });
    expect(streamSpy).not.toHaveBeenCalled();
  });

  it("does not let another trade's unexpired record extend a party's access", async () => {
    const other = { ...settledTrade, buyerAddress: STRANGER, sellerAddress: STRANGER };
    const { stream } = setup([
      evidenceRecord({ createdAt: daysAgo(91), trade: settledTrade }),
      evidenceRecord({ trade: other }),
    ]);
    await stream(BUYER).expect(410);
  });

  it("keeps old evidence available while the dispute is active", async () => {
    const { stream } = setup([evidenceRecord({ createdAt: daysAgo(365) })]);
    await stream(MEDIATOR).expect(200);
  });
});

describe("evidence retention policy", () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");
  const expiry = createdAt.getTime() + 90 * DAY_MS;

  it("expires only after the full window has elapsed", () => {
    expect(evaluateEvidenceRetention(createdAt, false, expiry).expired).toBe(false);
    expect(evaluateEvidenceRetention(createdAt, false, expiry + 1).expired).toBe(true);
  });

  it("reports a hold instead of expiry during an active dispute", () => {
    expect(evaluateEvidenceRetention(createdAt, true, expiry + 1)).toMatchObject({
      expired: false,
      held: true,
      retentionDays: 90,
    });
  });

  it("rejects a retention window that would expire evidence on upload", () => {
    const schema = envSchema.shape.EVIDENCE_METADATA_RETENTION_DAYS;
    expect(schema.safeParse("1").success).toBe(true);
    for (const invalid of ["0", "-1", "", "ninety"]) {
      expect(schema.safeParse(invalid).success).toBe(false);
    }
  });
});

describe("dispute evidence listing", () => {
  function setup(record: ReturnType<typeof evidenceRecord>) {
    const { trade } = record;
    const prisma = {
      trade: { findUnique: jest.fn().mockResolvedValue(trade) },
      dispute: { findUnique: jest.fn().mockResolvedValue(trade.dispute) },
      tradeEvidence: {
        findMany: jest.fn().mockResolvedValue([record]),
        count: jest.fn().mockResolvedValue(1),
      },
      deliveryManifest: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const ipfs = {
      getSignedFileUrl: jest.fn(() => ({ url: "https://gateway.test/signed", expiresAt: new Date() })),
    };
    const service = new TradeEvidenceListService(
      prisma as unknown as ConstructorParameters<typeof TradeEvidenceListService>[0],
      ipfs as unknown as IPFSService,
    );
    return { service, prisma, ipfs };
  }

  const options = { type: "video" as const, page: 1, limit: 20 };

  it.each([BUYER, SELLER, MEDIATOR])("lists evidence for %s", async (wallet) => {
    const { service } = setup(evidenceRecord());
    const { items } = await service.list("trade-1", wallet, options);
    expect(items[0]).toMatchObject({ cid: CID, retentionExpired: false });
  });

  it("denies a stranger before reading any evidence", async () => {
    const { service, prisma } = setup(evidenceRecord());
    await expect(service.list("trade-1", STRANGER, options)).rejects.toBeInstanceOf(
      DisputeEvidenceAccessDeniedError,
    );
    expect(prisma.tradeEvidence.findMany).not.toHaveBeenCalled();
  });

  it("redacts expired evidence and issues no download URL", async () => {
    const record = evidenceRecord({ createdAt: daysAgo(91), trade: settledTrade });
    const { service, ipfs } = setup(record);

    const asBuyer = await service.list("trade-1", BUYER, options);
    expect(asBuyer.items[0]).toMatchObject({
      cid: "redacted",
      filename: "redacted",
      uploadedBy: "redacted",
      downloadUrl: null,
      retentionExpired: true,
    });

    const asMediator = await service.list("trade-1", MEDIATOR, options);
    expect(asMediator.items[0]).toMatchObject({ cid: "redacted", uploadedBy: BUYER });
    expect(ipfs.getSignedFileUrl).not.toHaveBeenCalled();
  });

  it("does not redact old evidence during an active dispute", async () => {
    const { service } = setup(evidenceRecord({ createdAt: daysAgo(365) }));
    const { items } = await service.list("trade-1", MEDIATOR, options);
    expect(items[0]).toMatchObject({ cid: CID, retentionExpired: false });
  });
});
