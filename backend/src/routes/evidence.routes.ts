import { Router, Request, Response, NextFunction } from "express";
import multer from "multer";
import { pipeline } from "node:stream";
import { authMiddleware } from "../middleware/auth.middleware";
import { AuthRequest } from "../services/auth.service";
import {
    EvidenceService,
    EvidenceAccessDeniedError,
    EvidenceNotFoundError,
    EvidenceRetentionExpiredError,
    EvidenceTradeNotFoundError,
    EvidenceScanError,
    EvidenceUploadQuotaExceededError,
    EvidenceUploadQuotaUnavailableError,
} from "../services/evidence.service";
import { ErrorCode } from "../errors/errorCodes";
import { appLogger } from "../middleware/logger";
import { validateRequest } from "../middleware/validateRequest";
import { idempotencyMiddleware } from "../middleware/idempotency";
import { 
    uploadEvidenceSchema, 
    streamEvidenceParamSchema 
} from "../schemas/evidence.schemas";
import { tradeIdParamSchema } from "../schemas/trade.schemas";
import { env } from "../config/env";
import { createWalletRateLimiter } from "../lib/rateLimit";
import { RATE_LIMIT_CONFIG, RateLimitPreset } from "../config/rateLimit";

const ALLOWED_MIME_TYPES = ["video/mp4", "video/webm"];
const MAX_FILE_SIZE = env.EVIDENCE_MAX_BYTES;

const videoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE },
    fileFilter: (_req, file, cb) => {
        if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(null, false);
        }
    },
});

function handleVideoMulter(req: Request, res: Response, next: NextFunction) {
    videoUpload.single("file")(req, res, (err) => {
        if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
            res.status(413).json({ error: "File exceeds the 50MB size limit" });
            return;
        }
        if (err) {
            res.status(400).json({ error: err instanceof Error ? err.message : "Upload error" });
            return;
        }
        next();
    });
}

export function createEvidenceRouter(
    evidenceService = new EvidenceService(),
    uploadRateLimit: RateLimitPreset = RATE_LIMIT_CONFIG.evidenceUpload,
) {
    const router = Router({ mergeParams: true });

    // Per-wallet burst limit on multipart uploads (keyed by req.user.walletAddress,
    // so it must run after authMiddleware). Created per router so each mounted
    // instance — and each test — gets its own counter store.
    const evidenceUploadLimiter = createWalletRateLimiter(uploadRateLimit);

    // GET /trades/:id/evidence — list all evidence for a trade
    router.get(
        "/trades/:id/evidence", 
        authMiddleware, 
        validateRequest({ params: tradeIdParamSchema }),
        async (req: AuthRequest, res: Response) => {
            const callerAddress = req.user?.walletAddress;
            if (!callerAddress) {
                res.status(401).json({ error: "Unauthorized" });
                return;
            }

            try {
                const records = await evidenceService.getEvidenceByTradeId(
                    req.params.id as string,
                    callerAddress,
                );
                res.status(200).json({ evidence: records });
            } catch (err) {
                if (err instanceof EvidenceTradeNotFoundError) {
                    res.status(404).json({ error: err.message });
                    return;
                }
                if (err instanceof EvidenceAccessDeniedError) {
                    res.status(403).json({ error: err.message });
                    return;
                }
                throw err;
            }
        }
    );

    // GET /evidence/:cid/stream — proxy IPFS with range support
    router.get(
        "/evidence/:cid/stream", 
        authMiddleware, 
        validateRequest({ params: streamEvidenceParamSchema }),
        async (req: AuthRequest, res: Response) => {
            const callerAddress = req.user?.walletAddress;
            if (!callerAddress) {
                res.status(401).json({ error: "Unauthorized" });
                return;
            }

            const cid = req.params.cid as string;
            const range = req.headers["range"] as string | undefined;

            try {
                await evidenceService.authorizeEvidenceAccess(cid, callerAddress);
            } catch (err) {
                if (err instanceof EvidenceValidationError) {
                    res.status(400).json({ error: err.message });
                    return;
                }
                if (err instanceof EvidenceNotFoundError || err instanceof EvidenceAccessDeniedError) {
                    appLogger.warn({ cid, reason: err.name }, "[EvidenceRoute] Stream access denied");
                    res.status(err.status).json({ error: err.message });
                    return;
                }
                if (err instanceof EvidenceRetentionExpiredError) {
                    const details = {
                        retentionDays: err.retentionDays,
                        expiredAt: err.expiredAt.toISOString(),
                    };
                    appLogger.warn({ cid, ...details }, "[EvidenceRoute] Evidence past retention period");
                    res.status(err.status).json({ error: err.message, details });
                    return;
                }
                throw err;
            }

            try {
                const upstream = await evidenceService.streamFromIPFS(cid, range);

                // Always advertise range support so clients know they can seek
                res.setHeader("accept-ranges", "bytes");

                // Forward relevant headers from the upstream gateway
                const forwardHeaders = ["content-type", "content-length", "content-range"];
                for (const h of forwardHeaders) {
                    const val = upstream.headers[h];
                    if (val) res.setHeader(h, val as string);
                }

                const status = range ? 206 : upstream.status;
                res.status(status);
                // pipeline (not pipe) so a mid-stream upstream timeout closes the
                // response, and a client disconnect releases the gateway socket.
                pipeline(upstream.data, res, (err) => {
                    if (err && (err as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") {
                        appLogger.error({ err, cid }, "[EvidenceRoute] Stream aborted");
                    }
                });
            } catch (err) {
                appLogger.error({ err }, "[EvidenceRoute] Stream error");
                res.status(502).json({ error: "Failed to stream from IPFS gateway" });
            }
        }
    );

    // POST /evidence/video — upload a video file (MP4 / WebM, ≤ 50 MB) to IPFS
    router.post(
        "/evidence/video",
        authMiddleware,
        evidenceUploadLimiter,
        idempotencyMiddleware,
        handleVideoMulter,
        validateRequest({ body: uploadEvidenceSchema }),
        async (req: AuthRequest, res: Response) => {
            const callerAddress = req.user?.walletAddress;
            if (!callerAddress) {
                res.status(401).json({ error: "Unauthorized" });
                return;
            }

            if (!req.file) {
                res.status(415).json({ error: "Unsupported media type — only MP4 and WebM are accepted" });
                return;
            }

            const { tradeId } = req.body;

            try {
                const result = await evidenceService.uploadVideoEvidence(tradeId, callerAddress, req.file);
                res.status(201).json(result);
            } catch (err) {
                if (err instanceof EvidenceTradeNotFoundError) {
                    res.status(404).json({ error: err.message });
                    return;
                }
                if (err instanceof EvidenceAccessDeniedError) {
                    res.status(403).json({ error: err.message });
                    return;
                }
                if (err instanceof EvidenceScanError) {
                    res.status(err.status).json({ error: err.message });
                    return;
                }
                if (err instanceof EvidenceUploadQuotaExceededError) {
                    appLogger.warn(
                        { scope: err.scope, limit: err.limit, windowMs: err.windowMs },
                        "[EvidenceRoute] Evidence upload quota exceeded",
                    );
                    res.status(err.status).json({
                        code: ErrorCode.RATE_LIMIT_EXCEEDED,
                        error: err.message,
                        details: {
                            scope: err.scope,
                            limit: err.limit,
                            windowMs: err.windowMs,
                            retryAfterSeconds: Math.ceil(err.windowMs / 1000),
                        },
                    });
                    return;
                }
                if (err instanceof EvidenceUploadQuotaUnavailableError) {
                    res.status(err.status).json({ error: err.message });
                    return;
                }
                throw err;
            }
        },
    );

    return router;
}


export const evidenceRoutes = createEvidenceRouter();
