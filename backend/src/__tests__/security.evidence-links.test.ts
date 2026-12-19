import { EvidenceService } from "../services/evidence.service";
import { IPFSService, MAX_EVIDENCE_DOWNLOAD_TTL_SECONDS } from "../services/ipfs.service";

const BUYER = "gc-buyer-address";
const SELLER = "gc-seller-address";
const STRANGER = "gc-stranger-address";
const CID = "bafy-evidence-link-test";

function setup() {
  const record = {
    id: 1,
    tradeId: "trade-1",
    cid: CID,
    filename: "proof.mp4",
    mimeType: "video/mp4",
    uploadedBy: BUYER,
    createdAt: new Date(),
  };
  const prisma = {
    trade: {
      findUnique: jest.fn().mockResolvedValue({
        tradeId: "trade-1",
        buyerAddress: BUYER,
        sellerAddress: SELLER,
        status: "DISPUTED",
      }),
    },
    tradeEvidence: {
      findMany: jest.fn().mockResolvedValue([record]),
      create: jest.fn(),
    },
  };
  const ipfs = new IPFSService();
  const service = new EvidenceService(prisma as never, ipfs);
  return { record, prisma, ipfs, service };
}

beforeEach(() => {
  process.env.IPFS_URL_SIGNING_SECRET = "evidence-signing-secret-at-least-32-chars!";
  process.env.IPFS_GATEWAY_URL = "https://gateway.example/ipfs";
  process.env.EVIDENCE_METADATA_RETENTION_DAYS = "90";
});

afterEach(() => {
  delete process.env.IPFS_URL_SIGNING_SECRET;
  delete process.env.IPFS_GATEWAY_URL;
  delete process.env.EVIDENCE_METADATA_RETENTION_DAYS;
});

describe("evidence download links (#810)", () => {
  it("issues a short-lived link bound to the authenticated participant", async () => {
    const { service, ipfs } = setup();
    const [item] = await service.getEvidenceByTradeId("trade-1", BUYER);

    expect(item.url).toBeTruthy();
    const url = new URL(item.url as string);
    expect(url.searchParams.get("participant")).toBe(BUYER);
    expect(url.searchParams.get("expires")).toBeTruthy();
    expect(url.searchParams.get("signature")).toBeTruthy();
    expect(item.expiresAt).toBeInstanceOf(Date);
    const ttlMs = (item.expiresAt as Date).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(0);
    expect(ttlMs).toBeLessThanOrEqual(MAX_EVIDENCE_DOWNLOAD_TTL_SECONDS * 1000);

    expect(ipfs.verifySignedFileUrl(item.url as string, BUYER)).toMatchObject({
      valid: true,
      participant: BUYER,
    });
  });

  it("denies a link when verified for a different participant", async () => {
    const { service, ipfs } = setup();
    const [item] = await service.getEvidenceByTradeId("trade-1", BUYER);

    expect(ipfs.verifySignedFileUrl(item.url as string, SELLER)).toMatchObject({
      valid: false,
      reason: "wrong_participant",
    });
  });

  it("denies a tampered link and an expired link", async () => {
    const { service, ipfs } = setup();
    const [item] = await service.getEvidenceByTradeId("trade-1", BUYER);
    const url = new URL(item.url as string);

    url.searchParams.set("expires", String(Number(url.searchParams.get("expires")) + 60));
    expect(ipfs.verifySignedFileUrl(url.toString(), BUYER)).toMatchObject({
      valid: false,
      reason: "invalid_signature",
    });

    expect(
      ipfs.verifySignedFileUrl(item.url as string, BUYER, (item.expiresAt as Date).getTime() + 1),
    ).toMatchObject({ valid: false, reason: "expired" });
  });

  it("caps the lifetime even when a longer TTL is requested", () => {
    const ipfs = new IPFSService();
    const before = Date.now();
    const signed = ipfs.getSignedFileUrl(CID, 86_400, BUYER);
    expect(signed.expiresAt.getTime() - before).toBeLessThanOrEqual(
      MAX_EVIDENCE_DOWNLOAD_TTL_SECONDS * 1000 + 1000,
    );
  });

  it("rejects strangers before issuing any download link", async () => {
    const { service } = setup();
    await expect(service.getEvidenceByTradeId("trade-1", STRANGER)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("does not issue a link for retention-expired evidence", async () => {
    const { service, prisma, ipfs } = setup();
    prisma.tradeEvidence.findMany.mockResolvedValue([
      {
        id: 1,
        tradeId: "trade-1",
        cid: CID,
        filename: "proof.mp4",
        mimeType: "video/mp4",
        uploadedBy: BUYER,
        createdAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000),
      },
    ]);
    const spy = jest.spyOn(ipfs, "getSignedFileUrl");
    const [item] = await service.getEvidenceByTradeId("trade-1", BUYER);
    expect(item.url).toBeNull();
    expect(item.cid).toBe("redacted");
    expect(spy).not.toHaveBeenCalled();
  });
});
