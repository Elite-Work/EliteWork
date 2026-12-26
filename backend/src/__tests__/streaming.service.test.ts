import axios from "axios";
import { Readable } from "stream";
import { EvidenceService } from "../services/evidence.service";
import { EvidenceStorageTimeoutError, ServiceUnavailableError } from "../services/ipfs.service";
import { createMockPrisma, createMockAxiosResponse } from "./factories/mockFactories";
import type { MockedPrisma } from "./factories/mockFactories";

describe("EvidenceService.streamFromIPFS gateway fallback and range support", () => {
    let prisma: MockedPrisma;
    let service: EvidenceService;

    beforeEach(() => {
        prisma = createMockPrisma();
        service = new EvidenceService(prisma);
        jest.restoreAllMocks();
        delete process.env.IPFS_GATEWAY_URLS;
        delete process.env.IPFS_GATEWAY_ALLOWLIST;
        delete process.env.IPFS_STREAM_TIMEOUT_MS;
        delete process.env.IPFS_STREAM_TOTAL_TIMEOUT_MS;
        delete process.env.IPFS_STREAM_IDLE_TIMEOUT_MS;
        delete process.env.IPFS_GATEWAY_CIRCUIT_FAILURE_THRESHOLD;
        delete process.env.IPFS_GATEWAY_CIRCUIT_COOLDOWN_MS;
    });

    it("tries gateways in order and returns from the second when the first fails", async () => {
        process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs,https://g2.example.com/ipfs";

        const payload = Buffer.from("hello world gateway2");
        jest.spyOn(axios, "get").mockImplementation(async (url: string, opts: { timeout?: number; headers?: Record<string, string> }) => {
            if (url.includes("g1.example.com")) {
                throw new Error("gateway1 timeout");
            }
            return createMockAxiosResponse(Readable.from(payload), {
                status: 200,
                headers: { "content-type": "video/mp4" },
            });
        });

        const res = await service.streamFromIPFS("bafy123");
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe("video/mp4");
        expect((axios.get as jest.Mock).mock.calls[0][1]).toEqual(
            expect.objectContaining({ timeout: 5000 }),
        );

        const chunks: Buffer[] = [];
        for await (const chunk of res.data) chunks.push(Buffer.from(chunk));
        const buf = Buffer.concat(chunks);
        expect(buf.equals(payload)).toBe(true);
    });

    it("supports Range requests and returns 206 with partial buffer", async () => {
        process.env.IPFS_GATEWAY_URLS = "https://g.example.com/ipfs";
        const full = Buffer.from("abcdefghijklmnopqrstuvwxyz");
        // return a 206 and stream the requested slice
        jest.spyOn(axios, "get").mockImplementation(async (url: string, opts: { headers?: Record<string, string> }) => {
            const range = opts.headers?.Range as string | undefined;
            // simulate Range: bytes=5-9
            const start = range ? Number(range.replace(/bytes=(\d+)-.*/, "$1")) : 0;
            const end = start + 4;
            const slice = full.slice(start, end + 1);
            return createMockAxiosResponse(Readable.from(slice), {
                status: 206,
                headers: {
                    "content-type": "video/mp4",
                    "content-range": `bytes ${start}-${end}/${full.length}`,
                    "content-length": String(slice.length),
                },
            });
        });

        const rangeHeader = "bytes=5-9";
        const res = await service.streamFromIPFS("bafy123", rangeHeader);
        expect(res.status).toBe(206);
        expect(res.headers["content-type"]).toBe("video/mp4");

        const chunks: Buffer[] = [];
        for await (const chunk of res.data) chunks.push(Buffer.from(chunk));
        const buf = Buffer.concat(chunks);
        expect(buf.equals(full.slice(5, 10))).toBe(true);
    });

    it("throws ServiceUnavailableError when all gateways fail", async () => {
        process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs,https://g2.example.com/ipfs";
        jest.spyOn(axios, "get").mockImplementation(async () => {
            throw new Error("down");
        });

        await expect(service.streamFromIPFS("bafy123")).rejects.toBeInstanceOf(ServiceUnavailableError);
    });

    it("enforces gateway allowlist", async () => {
        process.env.IPFS_GATEWAY_URLS = "https://blocked.example.com/ipfs";
        process.env.IPFS_GATEWAY_ALLOWLIST = "allowed.example.com";
        const getSpy = jest.spyOn(axios, "get").mockResolvedValue(createMockAxiosResponse(Readable.from(Buffer.from("ok")), {
            status: 200,
            headers: { "content-type": "video/mp4" },
        }));

        await expect(service.streamFromIPFS("bafy123")).rejects.toBeInstanceOf(ServiceUnavailableError);
        expect(getSpy).not.toHaveBeenCalled();
    });

    it("opens circuit for repeatedly failing gateway and falls back", async () => {
        process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs,https://g2.example.com/ipfs";
        process.env.IPFS_GATEWAY_CIRCUIT_FAILURE_THRESHOLD = "1";
        process.env.IPFS_GATEWAY_CIRCUIT_COOLDOWN_MS = "60000";

        jest.spyOn(axios, "get").mockImplementation(async (url: string) => {
            if (url.includes("g1.example.com")) {
                throw new Error("gateway 1 down");
            }
            return createMockAxiosResponse(Readable.from(Buffer.from("ok")), {
                status: 200,
                headers: { "content-type": "video/mp4" },
            });
        });

        await service.streamFromIPFS("bafy123");
        await service.streamFromIPFS("bafy123");

        const attemptedUrls = (axios.get as jest.Mock).mock.calls.map((c) => c[0] as string);
        const g1Attempts = attemptedUrls.filter((u) => u.includes("g1.example.com")).length;
        const g2Attempts = attemptedUrls.filter((u) => u.includes("g2.example.com")).length;

        expect(g1Attempts).toBe(1);
        expect(g2Attempts).toBe(2);
    });

    describe("timeout policy", () => {
        /** A gateway that never answers, but honours the abort signal like axios does. */
        const hang = (_url: string, opts: { signal: AbortSignal }) =>
            new Promise((_, reject) => {
                opts.signal.addEventListener("abort", () => reject(new Error("canceled")));
            });

        it("aborts a hanging gateway and falls back to the next one", async () => {
            process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs,https://g2.example.com/ipfs";
            process.env.IPFS_STREAM_TIMEOUT_MS = "20";
            jest.spyOn(axios, "get").mockImplementation(((url: string, opts: { signal: AbortSignal }) =>
                url.includes("g1.example.com")
                    ? hang(url, opts)
                    : Promise.resolve(createMockAxiosResponse(Readable.from(Buffer.from("ok"))))) as never);

            const res = await service.streamFromIPFS("bafy123");

            expect(res.status).toBe(200);
            expect(axios.get).toHaveBeenCalledTimes(2);
        });

        it("reports a timeout when the only gateway hangs", async () => {
            process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs";
            process.env.IPFS_STREAM_TIMEOUT_MS = "20";
            jest.spyOn(axios, "get").mockImplementation(hang as never);

            const error = await service.streamFromIPFS("bafy123").catch((err) => err);

            expect(error).toBeInstanceOf(EvidenceStorageTimeoutError);
            expect(error).toMatchObject({ operation: "stream_headers", timeoutMs: 20 });
        });

        it("shares one total budget across gateways", async () => {
            process.env.IPFS_GATEWAY_URLS = [1, 2, 3, 4]
                .map((n) => `https://g${n}.example.com/ipfs`)
                .join(",");
            process.env.IPFS_STREAM_TIMEOUT_MS = "40";
            process.env.IPFS_STREAM_TOTAL_TIMEOUT_MS = "60";
            jest.spyOn(axios, "get").mockImplementation(hang as never);

            await expect(service.streamFromIPFS("bafy123")).rejects.toBeInstanceOf(
                EvidenceStorageTimeoutError,
            );

            expect((axios.get as jest.Mock).mock.calls.length).toBeLessThan(4);
        });

        it("fails the body when the gateway stops sending mid-stream", async () => {
            process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs";
            process.env.IPFS_STREAM_IDLE_TIMEOUT_MS = "20";
            const source = new Readable({ read() {} });
            source.push(Buffer.from("first chunk"));
            jest.spyOn(axios, "get").mockResolvedValue(createMockAxiosResponse(source));

            const res = await service.streamFromIPFS("bafy123");
            const received: Buffer[] = [];
            const error = await (async () => {
                for await (const chunk of res.data) received.push(Buffer.from(chunk));
            })().catch((err) => err);

            expect(Buffer.concat(received).toString()).toBe("first chunk");
            expect(error).toBeInstanceOf(EvidenceStorageTimeoutError);
            expect(error.operation).toBe("stream_body");
            expect(source.destroyed).toBe(true);
        });

        it("does not time out while the consumer is paused", async () => {
            process.env.IPFS_GATEWAY_URLS = "https://g1.example.com/ipfs";
            process.env.IPFS_STREAM_IDLE_TIMEOUT_MS = "20";
            // Larger than the stream buffer, so a paused consumer causes backpressure.
            const chunks = Array.from({ length: 4 }, () => Buffer.alloc(128 * 1024, "a"));
            jest.spyOn(axios, "get").mockResolvedValue(
                createMockAxiosResponse(Readable.from(chunks)),
            );

            const res = await service.streamFromIPFS("bafy123");
            let total = 0;
            for await (const chunk of res.data) {
                if (total === 0) await new Promise((resolve) => setTimeout(resolve, 60));
                total += chunk.length;
            }

            expect(total).toBe(4 * 128 * 1024);
        });
    });
});
