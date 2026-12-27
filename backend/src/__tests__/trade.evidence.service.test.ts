import { PrismaClient, TradeStatus, DisputeStatus } from "@prisma/client";
import { TradeEvidenceListService } from "../services/trade.evidence.service";
import { IPFSService } from "../services/ipfs.service";

describe("TradeEvidenceListService", () => {
  const now = new Date("2026-06-24T12:00:00.000Z");
  const trade = {
    id: 1,
    tradeId: "trade-1",
    buyerAddress: "g-buyer",
    sellerAddress: "g-seller",
    amountUsdc: "100",
    commodity: null,
    buyerLossBps: 5000,
    sellerLossBps: 5000,
    version: 0,
    status: TradeStatus.DISPUTED,
    fundedAt: null,
    deliveredAt: null,
    completedAt: null,
    expiresAt: null,
    expiredAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const dispute = {
    id: 1,
    tradeId: "trade-1",
    initiator: "g-buyer",
    reason: "test",
    status: DisputeStatus.OPEN,
    categoryId: null,
    createdAt: now,
    resolvedAt: null,
  };
  const video = {
    id: 7,
    tradeId: "trade-1",
    cid: "bafy-video",
    filename: "proof.mp4",
    mimeType: "video/mp4",
    uploadedBy: "g-buyer",
    createdAt: now,
  };
  const prisma = {
    trade: { findUnique: jest.fn() },
    dispute: { findUnique: jest.fn() },
    tradeEvidence: { findMany: jest.fn(), count: jest.fn() },
    deliveryManifest: { findUnique: jest.fn() },
  };
  const ipfs = { getSignedFileUrl: jest.fn() };
  const service = new TradeEvidenceListService(
    prisma as unknown as Pick<PrismaClient, "trade" | "dispute" | "tradeEvidence" | "deliveryManifest">,
    ipfs as unknown as IPFSService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.trade.findUnique.mockResolvedValue(trade);
    prisma.dispute.findUnique.mockResolvedValue(dispute);
    ipfs.getSignedFileUrl.mockReturnValue({
      url: "https://gateway.example/ipfs/bafy-video?expires=1&signature=sig&participant=g-buyer",
      expiresAt: new Date(now.getTime() + 300000),
    });
  });

  it("returns signed, expiring video URLs with pagination", async () => {
    prisma.tradeEvidence.findMany.mockResolvedValue([video]);
    prisma.tradeEvidence.count.mockResolvedValue(1);
    const result = await service.list("trade-1", "g-buyer", { type: "video", page: 1, limit: 1 });
    expect(result.items[0]).toEqual(expect.objectContaining({
      type: "video",
      downloadUrl: expect.stringContaining("signature=sig"),
      expiresAt: expect.any(Date),
    }));
    expect(result.pagination).toEqual({ page: 1, limit: 1, total: 1, totalPages: 1 });
    expect(ipfs.getSignedFileUrl).toHaveBeenCalledWith("bafy-video", undefined, "g-buyer");
  });

  it("binds download links to the caller participant", async () => {
    prisma.tradeEvidence.findMany.mockResolvedValue([video]);
    prisma.tradeEvidence.count.mockResolvedValue(1);
    await service.list("trade-1", "g-seller", { type: "video", page: 1, limit: 20 });
    expect(ipfs.getSignedFileUrl).toHaveBeenCalledWith("bafy-video", undefined, "g-seller");
  });

  it("filters to the manifest and handles a dispute with no evidence", async () => {
    prisma.deliveryManifest.findUnique.mockResolvedValue(null);
    await expect(service.list("trade-1", "g-buyer", { type: "manifest", page: 1, limit: 20 }))
      .resolves.toMatchObject({ items: [], pagination: { total: 0 } });
  });
});
