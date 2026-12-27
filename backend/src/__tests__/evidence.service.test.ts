import { PrismaClient } from "@prisma/client";
import {
    EvidenceService,
    EvidenceAccessDeniedError,
    EvidenceTradeNotFoundError,
    EvidenceScanError,
    EvidenceValidationError,
    sanitizeEvidenceFilename,
} from "../services/evidence.service";
import { IPFSService } from "../services/ipfs.service";
import { __setPinataClientForTests, __resetPinataClient } from "../config/ipfs";
import { appLogger } from "../middleware/logger";

const BUYER = "GCBUYER0000000000000000000000000000000000000000000000000";
const SELLER = "GCSELLER000000000000000000000000000000000000000000000000";
const STRANGER = "GCSTRANGER00000000000000000000000000000000000000000000000";
const TRADE_ID = "trade-001";

function createMockPrisma() {
    return {
        trade: { findUnique: jest.fn() },
        tradeEvidence: {
            findMany: jest.fn(),
            create: jest.fn(),
            count: jest.fn().mockResolvedValue(0),
        },
    } as unknown as PrismaClient;
}

const mockTrade = {
    tradeId: TRADE_ID,
    buyerAddress: BUYER,
    sellerAddress: SELLER,
};

const mockEvidence = [
    {
        id: 1,
        tradeId: TRADE_ID,
        cid: "bafybeiabc123",
        filename: "video.mp4",
        mimeType: "video/mp4",
        uploadedBy: BUYER,
        createdAt: new Date(),
    },
];

describe("EvidenceService", () => {
    let prisma: ReturnType<typeof createMockPrisma>;
    let service: EvidenceService;

    beforeEach(() => {
        prisma = createMockPrisma();
        service = new EvidenceService(prisma, {
            uploadFile: jest.fn(),
            getFileUrl: jest.fn((cid: string) => `https://ipfs.example/${cid}`),
        } as any, {
            scan: jest.fn().mockResolvedValue({ clean: true }),
        } as any);
    });

    afterEach(() => {
        delete process.env.ADMIN_STELLAR_PUBKEYS;
        delete process.env.EVIDENCE_METADATA_RETENTION_DAYS;
        delete process.env.EVIDENCE_SCAN_REQUIRED;
    });

    const makeMp4Buffer = () =>
        Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

    const makeWebmBuffer = () =>
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x86, 0x81, 0x01]);

    describe("uploadVideoEvidence validation and access", () => {
        it("accepts mp4 and creates record", async () => {
            prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
            const created = { id: 42 } as any;
            prisma.tradeEvidence.create = jest.fn().mockResolvedValue(created);

            const mockIpfs = {
                uploadFile: jest.fn().mockResolvedValue("bafycid"),
                getFileUrl: (cid: string) => `https://gateway.test/ipfs/${cid}`,
            } as any;
            service = new EvidenceService(prisma, mockIpfs);

            const file = {
                buffer: makeMp4Buffer(),
                originalname: "video.mp4",
                mimetype: "video/mp4",
                size: 10,
            } as unknown as Express.Multer.File;

            const res = await service.uploadVideoEvidence("trade-001", BUYER, file);
            expect(res.cid).toBe("bafycid");
            expect(prisma.tradeEvidence.create).toHaveBeenCalled();
        });

        it("rejects unsupported file types", async () => {
            prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
            const file = {
                buffer: Buffer.from("x"),
                originalname: "malware.exe",
                mimetype: "application/octet-stream",
                size: 10,
            } as unknown as Express.Multer.File;

            await expect(
                service.uploadVideoEvidence("trade-001", BUYER, file)
            ).rejects.toBeInstanceOf(EvidenceValidationError);
        });

        it("rejects files larger than 50MB", async () => {
            prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
            const file = {
                buffer: Buffer.alloc(51 * 1024 * 1024),
                originalname: "big.mp4",
                mimetype: "video/mp4",
                size: 51 * 1024 * 1024,
            } as unknown as Express.Multer.File;

            await expect(
                service.uploadVideoEvidence("trade-001", BUYER, file)
            ).rejects.toBeInstanceOf(EvidenceValidationError);
        });

        it("blocks unauthorized uploader", async () => {
            prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
            const file = {
                buffer: makeMp4Buffer(),
                originalname: "video.mp4",
                mimetype: "video/mp4",
                size: 10,
            } as unknown as Express.Multer.File;

            await expect(
                service.uploadVideoEvidence("trade-001", STRANGER, file)
            ).rejects.toBeInstanceOf(EvidenceAccessDeniedError);
        });
    });

    it("returns all evidence records for an authorized buyer", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        prisma.tradeEvidence.findMany = jest.fn().mockResolvedValue(mockEvidence);

        const result = await service.getEvidenceByTradeId(TRADE_ID, BUYER);

        expect(result).toHaveLength(1);
        expect(result[0].cid).toBe("bafybeiabc123");
        expect(result[0].url).toContain("bafybeiabc123");
    });

    it("returns all evidence records for an authorized seller", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        prisma.tradeEvidence.findMany = jest.fn().mockResolvedValue(mockEvidence);

        const result = await service.getEvidenceByTradeId(TRADE_ID, SELLER);
        expect(result).toHaveLength(1);
    });

    it("throws EvidenceAccessDeniedError for unrelated user", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);

        await expect(
            service.getEvidenceByTradeId(TRADE_ID, STRANGER)
        ).rejects.toBeInstanceOf(EvidenceAccessDeniedError);
    });

    it("allows admin caller to list trade evidence", async () => {
        const ADMIN = "GCADMIN0000000000000000000000000000000000000000000000000";
        process.env.ADMIN_STELLAR_PUBKEYS = ADMIN;
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        prisma.tradeEvidence.findMany = jest.fn().mockResolvedValue(mockEvidence);

        const result = await service.getEvidenceByTradeId(TRADE_ID, ADMIN);
        expect(result).toHaveLength(1);
        delete process.env.ADMIN_STELLAR_PUBKEYS;
    });

    it("redacts stale evidence metadata outside retention window", async () => {
        process.env.EVIDENCE_METADATA_RETENTION_DAYS = "1";
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        prisma.tradeEvidence.findMany = jest.fn().mockResolvedValue([
            {
                id: 99,
                tradeId: TRADE_ID,
                cid: "bafyold",
                filename: "old-proof.mp4",
                mimeType: "video/mp4",
                uploadedBy: BUYER,
                createdAt: new Date("2024-01-01T00:00:00.000Z"),
            },
        ]);

        const listed = await service.getEvidenceByTradeId(TRADE_ID, BUYER);
        expect(listed[0].cid).toBe("redacted");
        expect(listed[0].filename).toBe("redacted");
        expect(listed[0].uploadedBy).toBe("redacted");
        expect(listed[0].retentionExpired).toBe(true);
        delete process.env.EVIDENCE_METADATA_RETENTION_DAYS;
    });

    it("throws EvidenceTradeNotFoundError when trade does not exist", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(null);

        await expect(
            service.getEvidenceByTradeId(TRADE_ID, BUYER)
        ).rejects.toBeInstanceOf(EvidenceTradeNotFoundError);
    });

    it("allows two concurrent evidence uploads and both are visible in list", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        (service as any).ipfs.uploadFile = jest
            .fn()
            .mockResolvedValueOnce("bafybeicid-1")
            .mockResolvedValueOnce("bafybeicid-2");
        prisma.tradeEvidence.create = jest
            .fn()
            .mockResolvedValueOnce({
                id: 11,
                tradeId: TRADE_ID,
                cid: "bafybeicid-1",
                filename: "proof-1.mp4",
                mimeType: "video/mp4",
                uploadedBy: BUYER.toLowerCase(),
                createdAt: new Date(),
            })
            .mockResolvedValueOnce({
                id: 12,
                tradeId: TRADE_ID,
                cid: "bafybeicid-2",
                filename: "proof-2.mp4",
                mimeType: "video/mp4",
                uploadedBy: SELLER.toLowerCase(),
                createdAt: new Date(Date.now() + 1),
            });
        prisma.tradeEvidence.findMany = jest.fn().mockResolvedValue([
            {
                id: 11,
                tradeId: TRADE_ID,
                cid: "bafybeicid-1",
                filename: "proof-1.mp4",
                mimeType: "video/mp4",
                uploadedBy: BUYER.toLowerCase(),
                createdAt: new Date(),
            },
            {
                id: 12,
                tradeId: TRADE_ID,
                cid: "bafybeicid-2",
                filename: "proof-2.mp4",
                mimeType: "video/mp4",
                uploadedBy: SELLER.toLowerCase(),
                createdAt: new Date(Date.now() + 1),
            },
        ]);

        const makeFile = (name: string) => ({
            originalname: name,
            mimetype: "video/mp4",
            buffer: makeMp4Buffer(),
        }) as Express.Multer.File;

        const [first, second] = await Promise.all([
            service.uploadVideoEvidence(TRADE_ID, BUYER, makeFile("proof-1.mp4")),
            service.uploadVideoEvidence(TRADE_ID, SELLER, makeFile("proof-2.mp4")),
        ]);

        expect(first.evidenceId).toBe(11);
        expect(second.evidenceId).toBe(12);

        const listed = await service.getEvidenceByTradeId(TRADE_ID, BUYER);
        expect(listed).toHaveLength(2);
        expect(listed.map((item) => item.cid)).toEqual([
            "bafybeicid-1",
            "bafybeicid-2",
        ]);
    });

    it("rejects spoofed mime type when file bytes do not match", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        const file = {
            buffer: makeWebmBuffer(),
            originalname: "video.mp4",
            mimetype: "video/mp4",
            size: 16,
        } as unknown as Express.Multer.File;

        await expect(
            service.uploadVideoEvidence("trade-001", BUYER, file)
        ).rejects.toBeInstanceOf(EvidenceValidationError);
    });

    it("rejects upload when malware scanner flags file", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        service = new EvidenceService(prisma, {
            uploadFile: jest.fn().mockResolvedValue("bafycid"),
            getFileUrl: jest.fn((cid: string) => `https://ipfs.example/${cid}`),
        } as any, {
            scan: jest.fn().mockResolvedValue({ clean: false, reason: "malware signature detected" }),
        } as any);

        const file = {
            buffer: makeMp4Buffer(),
            originalname: "video.mp4",
            mimetype: "video/mp4",
            size: 10,
        } as unknown as Express.Multer.File;

        await expect(
            service.uploadVideoEvidence("trade-001", BUYER, file)
        ).rejects.toBeInstanceOf(EvidenceValidationError);
    });

    it("fails closed when scanner is required and unavailable", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        process.env.EVIDENCE_SCAN_REQUIRED = "true";
        service = new EvidenceService(prisma, {
            uploadFile: jest.fn().mockResolvedValue("bafycid"),
            getFileUrl: jest.fn((cid: string) => `https://ipfs.example/${cid}`),
        } as any, {
            scan: jest.fn().mockRejectedValue(new Error("scanner timeout")),
        } as any);

        const file = {
            buffer: makeMp4Buffer(),
            originalname: "video.mp4",
            mimetype: "video/mp4",
            size: 10,
        } as unknown as Express.Multer.File;

        await expect(
            service.uploadVideoEvidence("trade-001", BUYER, file)
        ).rejects.toBeInstanceOf(EvidenceScanError);
        delete process.env.EVIDENCE_SCAN_REQUIRED;
    });

    it("fails open when scanner is optional and unavailable", async () => {
        prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
        process.env.EVIDENCE_SCAN_REQUIRED = "false";
        prisma.tradeEvidence.create = jest.fn().mockResolvedValue({ id: 55 });
        service = new EvidenceService(prisma, {
            uploadFile: jest.fn().mockResolvedValue("bafycid"),
            getFileUrl: jest.fn((cid: string) => `https://ipfs.example/${cid}`),
        } as any, {
            scan: jest.fn().mockRejectedValue(new Error("scanner timeout")),
        } as any);

        const file = {
            buffer: makeMp4Buffer(),
            originalname: "video.mp4",
            mimetype: "video/mp4",
            size: 10,
        } as unknown as Express.Multer.File;

        await expect(service.uploadVideoEvidence("trade-001", BUYER, file)).resolves.toEqual(
            expect.objectContaining({
                cid: "bafycid",
            }),
        );
        delete process.env.EVIDENCE_SCAN_REQUIRED;
    });

    describe("uploadVideoEvidence filename XSS & injection sanitization (#486)", () => {
        const unsafePattern = /[<>"'&;\r\n\0/\\]|\.\./;

        afterEach(() => {
            __resetPinataClient();
            jest.restoreAllMocks();
        });

        it.each([
            ["<script>alert(1)</script>.mp4", "video/mp4"],
            ["<scr<script>ipt>alert(1)</script>.mp4", "video/mp4"],
            ["\"><img src=x onerror=alert(1)>.mp4", "video/mp4"],
            ["<svg/onload=alert(1)>.webm", "video/webm"],
            ["../../etc/<img src=x>.mp4", "video/mp4"],
            ["..\\..\\windows\\evil.mp4", "video/mp4"],
            ["clip\r\nFAKE_LOG=true.mp4", "video/mp4"],
            ["&lt;script&gt;xss&lt;/script&gt;.mp4", "video/mp4"],
        ])(
            "sanitizes malicious filename %s before IPFS upload and DB persistence",
            async (maliciousName, mimetype) => {
                prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
                const createMock = jest.fn().mockResolvedValue({ id: 77 });
                prisma.tradeEvidence.create = createMock;

                const uploadFileMock = jest.fn().mockResolvedValue("bafysafe");
                const safeService = new EvidenceService(prisma, {
                    uploadFile: uploadFileMock,
                    getFileUrl: (cid: string) => `https://gateway.test/ipfs/${cid}`,
                } as unknown as IPFSService);

                const file = {
                    buffer: mimetype === "video/webm" ? makeWebmBuffer() : makeMp4Buffer(),
                    originalname: maliciousName,
                    mimetype,
                    size: 16,
                } as unknown as Express.Multer.File;

                await safeService.uploadVideoEvidence(TRADE_ID, BUYER, file);

                expect(uploadFileMock).toHaveBeenCalledTimes(1);
                const loggedAndUploadedName = uploadFileMock.mock.calls[0][1] as string;
                expect(loggedAndUploadedName).not.toMatch(unsafePattern);
                expect(loggedAndUploadedName.length).toBeGreaterThan(0);

                expect(createMock).toHaveBeenCalledWith({
                    data: expect.objectContaining({
                        tradeId: TRADE_ID,
                        cid: "bafysafe",
                        filename: loggedAndUploadedName,
                        mimeType: mimetype,
                        uploadedBy: BUYER.toLowerCase(),
                    }),
                });
            },
        );

        it("falls back to safe default when malicious input strips cleanly to empty or extension-only", () => {
            expect(sanitizeEvidenceFilename("<script></script>", "video/mp4")).toBe("evidence.mp4");
            expect(sanitizeEvidenceFilename("../../<img src=x>.webm", "video/webm")).toBe("evidence.webm");
            expect(sanitizeEvidenceFilename("proof-1.mp4", "video/mp4")).toBe("proof-1.mp4");
            expect(sanitizeEvidenceFilename(`${"a".repeat(300)}.mp4`, "video/mp4").length).toBeLessThanOrEqual(255);
        });

        it("ensures unsanitized XSS/CRLF filenames never reach IPFS Pinata metadata or appLogger logs", async () => {
            prisma.trade.findUnique = jest.fn().mockResolvedValue(mockTrade);
            const createMock = jest.fn().mockResolvedValue({ id: 88 });
            prisma.tradeEvidence.create = createMock;

            const pinFileToIPFS = jest.fn().mockResolvedValue({ IpfsHash: "bafycleanlog" });
            __setPinataClientForTests({ pinFileToIPFS } as unknown as Parameters<typeof __setPinataClientForTests>[0]);

            const infoSpy = jest.spyOn(appLogger, "info").mockImplementation(() => appLogger);
            const realIpfsService = new IPFSService();
            const serviceWithRealIpfs = new EvidenceService(prisma, realIpfsService);

            const maliciousName = "<script>alert('xss')</script>\r\nevil.mp4";
            const file = {
                buffer: makeMp4Buffer(),
                originalname: maliciousName,
                mimetype: "video/mp4",
                size: 16,
            } as unknown as Express.Multer.File;

            await serviceWithRealIpfs.uploadVideoEvidence(TRADE_ID, BUYER, file);

            const expectedSafe = sanitizeEvidenceFilename(maliciousName, "video/mp4");
            expect(expectedSafe).not.toMatch(unsafePattern);
            expect(pinFileToIPFS).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({
                    pinataMetadata: { name: expectedSafe },
                }),
            );
            expect(infoSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    cid: "bafycleanlog",
                    filename: expectedSafe,
                }),
                "[IPFSService] File uploaded successfully",
            );
            expect(createMock).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    filename: expectedSafe,
                }),
            });
        });
    });
});
