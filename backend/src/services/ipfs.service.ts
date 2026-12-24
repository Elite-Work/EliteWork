import { Readable } from "stream";
import crypto from "crypto";
import { getPinataClient } from "../config/ipfs";
import { retryAsync } from "../lib/retry";
import { appLogger } from "../middleware/logger";
import { TracingHelper } from "../config/tracing";
import { env, runtimeEnvValue } from "../config/env";
import {
  CircuitBreaker,
  CircuitBreakerOpenError,
} from "../lib/circuitBreaker";
import { recordIpfsPinningAttempt } from "../lib/metrics";

/** Upper bound for evidence download link lifetime (15 minutes). */
export const MAX_EVIDENCE_DOWNLOAD_TTL_SECONDS = 900;

export interface EvidenceDownloadLinkVerification {
    valid: boolean;
    reason?: "malformed_url" | "missing_fields" | "expired" | "invalid_signature" | "wrong_participant";
    cid?: string;
    expiresAt?: Date;
    participant?: string | null;
}

export class ServiceUnavailableError extends Error {
    status = 503;
    constructor(message = "IPFS service unavailable. Please retry shortly.") {
        super(message);
        this.name = "ServiceUnavailableError";
    }
}

export type EvidenceStorageOperation = "upload" | "stream_headers" | "stream_body";

/**
 * An evidence-storage request hit its time limit. Still a 503
 * {@link ServiceUnavailableError} to callers; the extra fields tell operators
 * which phase stalled and which limit it hit.
 */
export class EvidenceStorageTimeoutError extends ServiceUnavailableError {
    readonly reason = "EVIDENCE_STORAGE_TIMEOUT";

    constructor(
        readonly operation: EvidenceStorageOperation,
        readonly timeoutMs: number,
        readonly elapsedMs: number,
    ) {
        super(`Evidence storage ${operation} timed out after ${elapsedMs}ms. Please retry shortly.`);
        this.name = "EvidenceStorageTimeoutError";
    }
}

/**
 * Internal marker for an upload attempt that ran out of time. It carries no
 * `status`, so `retryAsync` treats it as non-retryable: Pinata may still finish
 * pinning the file, and re-sending it would only add load to a slow upstream.
 */
class UploadAttemptTimeoutError extends Error {
    constructor(readonly timeoutMs: number) {
        super("IPFS upload timeout");
        this.name = "UploadAttemptTimeoutError";
    }
}

export class IPFSService {
    private pinataCircuit: CircuitBreaker;

    constructor() {
      this.pinataCircuit = new CircuitBreaker("pinata-ipfs", {
        failureThreshold: runtimeEnvValue("IPFS_PINATA_CIRCUIT_FAILURE_THRESHOLD"),
        successThreshold: 2,
        cooldownMs: runtimeEnvValue("IPFS_PINATA_CIRCUIT_COOLDOWN_MS"),
      });
    }

    private getUploadTimeoutMs(): number {
        return runtimeEnvValue("IPFS_UPLOAD_TIMEOUT_MS");
    }

    private async withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
        return await new Promise<T>((resolve, reject) => {
            const handle = setTimeout(() => reject(new UploadAttemptTimeoutError(timeoutMs)), timeoutMs);
            operation
                .then((value) => {
                    clearTimeout(handle);
                    resolve(value);
                })
                .catch((error) => {
                    clearTimeout(handle);
                    reject(error);
                });
        });
    }

    /**
     * Upload a file buffer to IPFS via Pinata and pin it.
     * @returns The IPFS CID string
     */
    async uploadFile(buffer: Buffer, filename: string): Promise<string> {
        try {
          return await this.pinataCircuit.call(async () => {
            const pinata = getPinataClient();

            return TracingHelper.withSpan(
                "ipfs.upload_file",
                async (span) => {
                    span.setAttributes({
                        'ipfs.operation': 'upload_file',
                        'ipfs.filename': filename,
                        'ipfs.file_size': buffer.length,
                    });

                    const stream = Readable.from(buffer) as unknown as NodeJS.ReadableStream & { path: string };
                    stream.path = filename;

                    TracingHelper.addEvent('ipfs_upload_start', { filename, size: buffer.length });

                    const startedAt = Date.now();
                    try {
                        const attemptTimeoutMs = this.getUploadTimeoutMs();
                        const totalTimeoutMs = runtimeEnvValue("IPFS_UPLOAD_TOTAL_TIMEOUT_MS");
                        const result = await retryAsync(
                            () =>
                                this.withTimeout(
                                    pinata.pinFileToIPFS(stream, {
                                        pinataMetadata: { name: filename },
                                        pinataOptions: { cidVersion: 1 },
                                    }),
                                    // A late retry only gets what is left of the total budget.
                                    Math.max(
                                        1,
                                        Math.min(
                                            attemptTimeoutMs,
                                            totalTimeoutMs - (Date.now() - startedAt),
                                        ),
                                    ),
                                ),
                            {
                                backoffMs: [1000, 2000, 4000, 8000],
                                budgetMs: totalTimeoutMs,
                                operationName: "ipfs.upload",
                            },
                        );

                        span.setAttributes({
                            'ipfs.cid': result.IpfsHash,
                            'ipfs.upload_success': true,
                        });

                        TracingHelper.addEvent('ipfs_upload_success', { 
                            cid: result.IpfsHash,
                            filename 
                        });

                        appLogger.info(
                            { 
                                cid: result.IpfsHash, 
                                filename, 
                                size: buffer.length 
                            }, 
                            "[IPFSService] File uploaded successfully"
                        );

                        recordIpfsPinningAttempt("success", Date.now() - startedAt);
                        return result.IpfsHash;
                    } catch (err) {
                        const timeout = err instanceof UploadAttemptTimeoutError ? err : null;
                        const elapsedMs = Date.now() - startedAt;
                        span.setAttributes({
                            'ipfs.upload_success': false,
                            'ipfs.timed_out': timeout !== null,
                            'ipfs.error': err instanceof Error ? err.message : 'Unknown error',
                        });

                        TracingHelper.addEvent('ipfs_upload_error', { 
                            error: err instanceof Error ? err.message : 'Unknown error',
                            filename 
                        });

                        appLogger.error(
                            {
                                err,
                                filename,
                                size: buffer.length,
                                timedOut: timeout !== null,
                                elapsedMs,
                                ...(timeout ? { timeoutMs: timeout.timeoutMs } : {}),
                            },
                            "[IPFSService] Pinata upload failed",
                        );
                        if (timeout) {
                            recordIpfsPinningAttempt("timeout", elapsedMs);
                            throw new EvidenceStorageTimeoutError("upload", timeout.timeoutMs, elapsedMs);
                        }
                        recordIpfsPinningAttempt("error", elapsedMs);
                        throw new ServiceUnavailableError();
                    }
                },
                {
                    attributes: {
                        'service.name': 'ipfs',
                        'operation.type': 'external_service',
                    }
                }
            );
          });
        } catch (err) {
          if (err instanceof CircuitBreakerOpenError) {
            recordIpfsPinningAttempt("circuit_open", 0);
            throw new ServiceUnavailableError("IPFS upload circuit is temporarily open");
          }
          throw err;
        }
    }

    /**
     * Build a public gateway URL for a given CID.
     */
    getFileUrl(cid: string): string {
        const gateway = process.env.IPFS_GATEWAY_URL ?? env.IPFS_GATEWAY_URL;
        return `${gateway.replace(/\/$/, "")}/${cid}`;
    }

    private static signingSecret(): string {
        return (
            process.env.IPFS_URL_SIGNING_SECRET ??
            env.IPFS_URL_SIGNING_SECRET ??
            process.env.JWT_SECRET ??
            env.JWT_SECRET
        );
    }

    private static normalizeParticipant(participant?: string): string | undefined {
        if (typeof participant !== "string") return undefined;
        const normalized = participant.trim().toLowerCase();
        return normalized.length > 0 ? normalized : undefined;
    }

    private static signPayload(cid: string, expires: number, participant?: string): string {
        const payload = participant ? `${cid}:${expires}:${participant}` : `${cid}:${expires}`;
        return crypto
            .createHmac("sha256", IPFSService.signingSecret())
            .update(payload)
            .digest("base64url");
    }

    /**
     * Creates a short-lived, participant-bound URL for a signature-aware IPFS
     * gateway (issue #810). The participant address is part of the signed
     * material, so a link copied from one user's response cannot be used to
     * claim access for another participant. Lifetime is capped at 15 minutes.
     */
    getSignedFileUrl(
        cid: string,
        ttlSeconds = env.IPFS_URL_TTL_SECONDS,
        participant?: string,
    ): { url: string; expiresAt: Date } {
        const normalizedParticipant = IPFSService.normalizeParticipant(participant);
        const safeTtl = Math.min(
            MAX_EVIDENCE_DOWNLOAD_TTL_SECONDS,
            Math.max(1, Math.floor(ttlSeconds)),
        );
        const expiresAt = new Date(Date.now() + safeTtl * 1000);
        const expires = Math.floor(expiresAt.getTime() / 1000);
        const signature = IPFSService.signPayload(cid, expires, normalizedParticipant);
        const url = new URL(this.getFileUrl(cid));
        url.searchParams.set("expires", String(expires));
        url.searchParams.set("signature", signature);
        if (normalizedParticipant) {
            url.searchParams.set("participant", normalizedParticipant);
        }
        return { url: url.toString(), expiresAt };
    }

    /**
     * Verifies an evidence download link produced by getSignedFileUrl. Rejects
     * expired links, tampered participant/signature values, and (when supplied)
     * links issued for a different participant. Fail-closed on any missing field.
     */
    verifySignedFileUrl(
        rawUrl: string,
        expectedParticipant?: string,
        nowMs: number = Date.now(),
    ): EvidenceDownloadLinkVerification {
        let url: URL;
        try {
            url = new URL(rawUrl);
        } catch {
            return { valid: false, reason: "malformed_url" };
        }

        const expiresRaw = url.searchParams.get("expires");
        const signature = url.searchParams.get("signature");
        const participantRaw = url.searchParams.get("participant");
        const expires = expiresRaw ? Number(expiresRaw) : NaN;
        if (!expiresRaw || !signature || !Number.isFinite(expires) || !Number.isInteger(expires)) {
            return { valid: false, reason: "missing_fields" };
        }

        if (expires * 1000 <= nowMs) {
            return {
                valid: false,
                reason: "expired",
                expiresAt: new Date(expires * 1000),
                participant: participantRaw ? participantRaw.toLowerCase() : null,
            };
        }

        const participant = participantRaw ? participantRaw.trim().toLowerCase() : undefined;
        let cid = "";
        try {
            cid = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
        } catch {
            return { valid: false, reason: "malformed_url" };
        }
        if (!cid) {
            return { valid: false, reason: "missing_fields" };
        }

        const expectedSignature = IPFSService.signPayload(cid, expires, participant);
        const provided = Buffer.from(signature, "utf8");
        const expected = Buffer.from(expectedSignature, "utf8");
        if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
            return { valid: false, reason: "invalid_signature" };
        }

        const expectedNormalized = IPFSService.normalizeParticipant(expectedParticipant);
        if (expectedNormalized) {
            if (!participant || participant !== expectedNormalized) {
                return {
                    valid: false,
                    reason: "wrong_participant",
                    expiresAt: new Date(expires * 1000),
                    participant: participant ?? null,
                };
            }
        } else if (!participant) {
            // Evidence download links must always carry a participant binding.
            return { valid: false, reason: "wrong_participant" };
        }

        return {
            valid: true,
            cid,
            expiresAt: new Date(expires * 1000),
            participant: participant ?? null,
        };
    }
}
