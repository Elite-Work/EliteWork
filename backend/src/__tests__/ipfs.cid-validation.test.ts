import express from "express";
import request from "supertest";
import { isValidIpfsCid } from "../lib/ipfsCid";
import { EvidenceService, EvidenceValidationError } from "../services/evidence.service";
import { createEvidenceRouter } from "../routes/evidence.routes";

jest.mock("../middleware/auth.middleware", () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { walletAddress: "GBUYER000000000000000000000000000000000000000000000000000" };
    next();
  },
}));

function createMockPrisma() {
  return {
    trade: { findUnique: jest.fn() },
    tradeEvidence: { findMany: jest.fn(), create: jest.fn() },
  };
}

describe("IPFS CID validation (#819)", () => {
  it.each([
    "QmYwAPJzv5CZsnAzt8auVZRnGiVYwK5Yx5Q8Z5Q5Z5Q5Z5",
    "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    "bafyvalidcid",
    "zQmYwAPJzv5CZsnAzt8auVZRnGiVYwK5Yx5Q8Z5Q5Z5Q5",
    "k2j6v9q3r8s4t1u5",
  ])("accepts canonical CID %s", (cid) => {
    expect(isValidIpfsCid(cid)).toBe(true);
  });

  it.each([
    "../admin",
    "bafy@127.0.0.1",
    "bafy?redirect=http://127.0.0.1",
    "bafy#fragment",
    "bafy/child",
    "bafy\\child",
    "bafy%2fadmin",
    " bafyvalidcid",
    "bafyvalidcid ",
    "",
    "a".repeat(129),
    "bafy valid",
    "bafy\u0000id",
    "not-a-cid",
  ])("rejects unsafe CID payload %p", (cid) => {
    expect(isValidIpfsCid(cid)).toBe(false);
  });

  it("rejects malformed CIDs with 400 before querying the database or gateway", async () => {
    const prisma = createMockPrisma();
    const service = new EvidenceService(prisma as any);
    const authorizeSpy = jest.spyOn(service, "authorizeEvidenceAccess");
    const streamSpy = jest.spyOn(service, "streamFromIPFS");
    const app = express();
    app.use(createEvidenceRouter(service));

    const res = await request(app).get("/evidence/..%2fadmin/stream");

    expect(res.status).toBe(400);
    expect(prisma.tradeEvidence.findMany).not.toHaveBeenCalled();
    expect(authorizeSpy).not.toHaveBeenCalled();
    expect(streamSpy).not.toHaveBeenCalled();
  });

  it("rejects an invalid CID inside authorizeEvidenceAccess before any lookup", async () => {
    const prisma = createMockPrisma();
    const service = new EvidenceService(prisma as any);

    await expect(service.authorizeEvidenceAccess("../admin", "GWALLET")).rejects.toBeInstanceOf(
      EvidenceValidationError,
    );
    expect(prisma.tradeEvidence.findMany).not.toHaveBeenCalled();
  });
});
