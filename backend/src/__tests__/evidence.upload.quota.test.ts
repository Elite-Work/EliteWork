import express from "express";
import request from "supertest";
import type { PrismaClient } from "@prisma/client";
import {
    EvidenceService,
    EvidenceUploadQuotaExceededError,
    EvidenceUploadQuotaUnavailableError,
} from "../services/evidence.service";
import { createEvidenceRouter } from "../routes/evidence.routes";
import { ErrorCode } from "../errors/errorCodes";
import { appLogger } from "../middleware/logger";

jest.mock("../middleware/auth.middleware", () => ({
    authMiddleware: (req: any, _res: any, next: any) => {
        req.user = { walletAddress: req.headers["x-test-wallet"] ?? "GCBUYER" };
        next();
    },
}));

jest.mock("../middleware/idempotency", () => ({
    idempotencyMiddleware: (_req: any, _res: any, next: any) => next(),
}));

const BUYER = "GCBUYER0000000000000000000000000000000000000000000000000";
const SELLER = "GCSELLER000000000000000000000000000000000000000000000000";
const COOP_MEMBER = "GCCOOPMEMBER000000000000000000000000000000000000000000000";
const OTHER_COOP_MEMBER = "GCOTHERCOOP00000000000000000000000000000000000000000000000";
const TRADE_ID = "6f1c2c1e-1d3a-4c8e-9b6a-2f3e4d5c6b7a";
const DAY_MS = 24 * 60 * 60 * 1000;

function makeMp4Buffer() {
    return Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
}

function makeFile() {
    return {
        buffer: makeMp4Buffer(),
        originalname: "proof.mp4",
        mimetype: "video/mp4",
        size: 12,
    } as Express.Multer.File;
}

function setup(options: { accountCount?: number; cooperativeCount?: number } = {}) {
    let callIndex = 0;
    const count = jest.fn(async (_args: {
        where: { uploadedBy: { in: string[] }; createdAt?: { gte: Date } };
    }) => {
        // The first count is always the account check; later calls are cooperative.
        return callIndex++ === 0
            ? options.accountCount ?? 0
            : options.cooperativeCount ?? 0;
    });
    const prisma = {
        trade: {
            findUnique: jest.fn().mockResolvedValue({
                tradeId: TRADE_ID,
                buyerAddress: BUYER,
                sellerAddress: SELLER,
            }),
        },
        tradeEvidence: {
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: 1 }),
            count,
        },
    };
    const ipfs = {
        uploadFile: jest.fn().mockResolvedValue("bafyquota"),
        getFileUrl: jest.fn((cid: string) => `https://gateway.test/ipfs/${cid}`),
    };
    const service = new EvidenceService(
        prisma as unknown as PrismaClient,
        ipfs as any,
        { scan: jest.fn().mockResolvedValue({ clean: true }) } as any,
    );
    return { service, prisma, ipfs, count };
}

const ORIGINAL_ENV = process.env;

beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.EVIDENCE_ACCOUNT_UPLOAD_LIMIT = "2";
    process.env.EVIDENCE_COOPERATIVE_UPLOAD_LIMIT = "3";
    process.env.EVIDENCE_UPLOAD_QUOTA_WINDOW_MS = String(DAY_MS);
    delete process.env.COOPERATIVE_MEMBERS;
    delete process.env.COOPERATIVE_ADMINS;
});

afterAll(() => {
    process.env = ORIGINAL_ENV;
});

describe("evidence upload quotas by account and cooperative (#817)", () => {
    it("allows an upload below both caps", async () => {
        const { service, ipfs } = setup({ accountCount: 0, cooperativeCount: 0 });

        const res = await service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile());

        expect(res.cid).toBe("bafyquota");
        expect(ipfs.uploadFile).toHaveBeenCalledTimes(1);
    });

    it("allows the last slot immediately below the account cap", async () => {
        const { service, ipfs } = setup({ accountCount: 1 });

        await service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile());

        expect(ipfs.uploadFile).toHaveBeenCalledTimes(1);
    });

    it("denies at the account cap before contacting IPFS or writing the record", async () => {
        const { service, ipfs, prisma } = setup({ accountCount: 2 });

        const error = await service
            .uploadVideoEvidence(TRADE_ID, BUYER, makeFile())
            .catch((err) => err);

        expect(error).toBeInstanceOf(EvidenceUploadQuotaExceededError);
        expect(error).toMatchObject({ status: 429, scope: "account", limit: 2, windowMs: DAY_MS });
        expect(error.message).toBe("Evidence upload quota exceeded");
        expect(ipfs.uploadFile).not.toHaveBeenCalled();
        expect(prisma.tradeEvidence.create).not.toHaveBeenCalled();
    });

    it("counts only uploads inside the configured window for this account", async () => {
        const { service, count } = setup({ accountCount: 0 });

        await service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile());

        expect(count).toHaveBeenCalledWith({
            where: {
                uploadedBy: { in: [BUYER.toLowerCase()] },
                createdAt: { gte: expect.any(Date) },
            },
        });
        const since = count.mock.calls[0][0].where.createdAt!.gte;
        expect(Date.now() - since.getTime()).toBeGreaterThanOrEqual(DAY_MS - 1000);
        expect(Date.now() - since.getTime()).toBeLessThanOrEqual(DAY_MS + 1000);
    });

    it("denies a cooperative member when the cooperative cap is reached", async () => {
        process.env.COOPERATIVE_MEMBERS = `coop-a:${COOP_MEMBER},coop-a:${BUYER}`;
        const { service, ipfs } = setup({ accountCount: 0, cooperativeCount: 3 });

        const error = await service
            .uploadVideoEvidence(TRADE_ID, BUYER, makeFile())
            .catch((err) => err);

        expect(error).toBeInstanceOf(EvidenceUploadQuotaExceededError);
        expect(error).toMatchObject({ status: 429, scope: "cooperative", limit: 3 });
        expect(ipfs.uploadFile).not.toHaveBeenCalled();
    });

    it("allows a cooperative member below the cooperative cap", async () => {
        process.env.COOPERATIVE_MEMBERS = `coop-a:${COOP_MEMBER},coop-a:${BUYER}`;
        const { service, ipfs, count } = setup({ accountCount: 0, cooperativeCount: 2 });

        await service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile());

        expect(ipfs.uploadFile).toHaveBeenCalledTimes(1);
        // Second count call covers all cooperative members, not only the caller.
        const coopQuery = count.mock.calls.find(
            (call) => call[0].where.uploadedBy.in.length > 1,
        );
        expect(coopQuery).toBeDefined();
        expect(new Set(coopQuery![0].where.uploadedBy.in)).toEqual(
            new Set([COOP_MEMBER.toLowerCase(), BUYER.toLowerCase()]),
        );
    });

    it("counts cooperative admins as part of the cooperative cap", async () => {
        process.env.COOPERATIVE_ADMINS = `coop-a:${BUYER}`;
        const { service, ipfs } = setup({ accountCount: 0, cooperativeCount: 3 });

        await expect(
            service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile()),
        ).rejects.toBeInstanceOf(EvidenceUploadQuotaExceededError);
        expect(ipfs.uploadFile).not.toHaveBeenCalled();
    });

    it("keeps cooperative caps isolated per cooperative", async () => {
        process.env.COOPERATIVE_MEMBERS = `coop-a:${OTHER_COOP_MEMBER},coop-b:${BUYER}`;
        const { service, ipfs, count } = setup({ accountCount: 0, cooperativeCount: 0 });
        // coop-a is full but coop-b has room; caller only belongs to coop-b.
        let calls = 0;
        count.mockImplementation(async (args: any) => {
            if (calls++ === 0) return 0;
            const wallets: string[] = args.where.uploadedBy.in;
            return wallets.includes(OTHER_COOP_MEMBER.toLowerCase()) ? 999 : 0;
        });

        await service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile());
        expect(ipfs.uploadFile).toHaveBeenCalledTimes(1);
    });

    it("denies the caller if any cooperative they belong to is at its cap", async () => {
        process.env.COOPERATIVE_MEMBERS = `coop-a:${BUYER},coop-b:${BUYER}`;
        const { service, ipfs } = setup({ accountCount: 0, cooperativeCount: 3 });

        await expect(
            service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile()),
        ).rejects.toBeInstanceOf(EvidenceUploadQuotaExceededError);
        expect(ipfs.uploadFile).not.toHaveBeenCalled();
    });

    it("does not query cooperative counts for a wallet with no cooperative", async () => {
        const { service, count } = setup({ accountCount: 0 });

        await service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile());

        expect(count).toHaveBeenCalledTimes(1);
    });

    it("fails closed when the quota counter rejects", async () => {
        const { service, ipfs, prisma, count } = setup();
        count.mockRejectedValue(new Error("database down"));

        const error = await service
            .uploadVideoEvidence(TRADE_ID, BUYER, makeFile())
            .catch((err) => err);

        expect(error).toBeInstanceOf(EvidenceUploadQuotaUnavailableError);
        expect(error.status).toBe(503);
        expect(error.message).toBe("Evidence upload quota check unavailable");
        expect(ipfs.uploadFile).not.toHaveBeenCalled();
        expect(prisma.tradeEvidence.create).not.toHaveBeenCalled();
    });

    it("fails closed when the quota counter is unavailable or returns garbage", async () => {
        const { service, prisma } = setup();
        (prisma.tradeEvidence as any).count = undefined;
        await expect(
            service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile()),
        ).rejects.toBeInstanceOf(EvidenceUploadQuotaUnavailableError);

        const second = setup();
        second.count.mockResolvedValue("not-a-number" as any);
        await expect(
            second.service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile()),
        ).rejects.toBeInstanceOf(EvidenceUploadQuotaUnavailableError);
    });

    it("does not log wallet or cooperative identifiers on quota failure", async () => {
        process.env.COOPERATIVE_MEMBERS = `coop-a:${BUYER}`;
        const errorSpy = jest.spyOn(appLogger, "error").mockImplementation(() => appLogger);
        const { service, count } = setup();
        count.mockRejectedValue(new Error(`db error for ${BUYER} in coop-a`));

        await expect(
            service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile()),
        ).rejects.toBeInstanceOf(EvidenceUploadQuotaUnavailableError);

        const logged = JSON.stringify(errorSpy.mock.calls);
        expect(logged).not.toContain(BUYER);
        expect(logged).not.toContain(BUYER.toLowerCase());
        expect(logged).not.toContain("coop-a");
        expect(logged).toContain("Evidence upload quota check failed");
        errorSpy.mockRestore();
    });

    describe("HTTP boundary", () => {
        function buildApp(uploadError: Error) {
            const evidenceService = {
                uploadVideoEvidence: jest.fn().mockRejectedValue(uploadError),
            } as any;
            const app = express();
            app.use(createEvidenceRouter(evidenceService, {
                windowMs: 60_000,
                max: 100,
                message: "rate limit",
            }));
            return { app, evidenceService };
        }

        const upload = (app: express.Express) =>
            request(app)
                .post("/evidence/video")
                .set("x-test-wallet", BUYER)
                .field("tradeId", TRADE_ID)
                .attach("file", makeMp4Buffer(), { filename: "clip.mp4", contentType: "video/mp4" });

        it("maps account quota errors to 429 without leaking the wallet", async () => {
            const warn = jest.spyOn(appLogger, "warn").mockImplementation(() => appLogger);
            const { app } = buildApp(
                new EvidenceUploadQuotaExceededError("account", 2, DAY_MS),
            );

            const res = await upload(app).expect(429);

            expect(res.body).toEqual({
                code: ErrorCode.RATE_LIMIT_EXCEEDED,
                error: "Evidence upload quota exceeded",
                details: {
                    scope: "account",
                    limit: 2,
                    windowMs: DAY_MS,
                    retryAfterSeconds: 86400,
                },
            });
            expect(JSON.stringify(res.body)).not.toContain(BUYER);
            expect(JSON.stringify(warn.mock.calls)).not.toContain(BUYER);
            warn.mockRestore();
        });

        it("maps cooperative quota errors to 429 with scope only", async () => {
            const { app } = buildApp(
                new EvidenceUploadQuotaExceededError("cooperative", 3, DAY_MS),
            );

            const res = await upload(app).expect(429);

            expect(res.body.details).toMatchObject({ scope: "cooperative", limit: 3 });
            expect(JSON.stringify(res.body)).not.toContain("coop-a");
        });

        it("maps quota-store failures to a generic 503", async () => {
            const { app } = buildApp(new EvidenceUploadQuotaUnavailableError());

            const res = await upload(app).expect(503);

            expect(res.body).toEqual({ error: "Evidence upload quota check unavailable" });
        });
    });
});
