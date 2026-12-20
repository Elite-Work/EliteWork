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

    /**
     * Creates a short-lived URL for a signature-aware IPFS gateway. Configure
     * the gateway with the same signing secret; public gateway URLs remain
     * compatible but do not themselves enforce this signature.
     */
    getSignedFileUrl(cid: string, ttlSeconds = env.IPFS_URL_TTL_SECONDS): { url: string; expiresAt: Date } {
        const safeTtl = Math.min(3600, Math.max(1, ttlSeconds));
        const expiresAt = new Date(Date.now() + safeTtl * 1000);
        const expires = Math.floor(expiresAt.getTime() / 1000);
        const secret = process.env.IPFS_URL_SIGNING_SECRET ?? env.IPFS_URL_SIGNING_SECRET ??
            process.env.JWT_SECRET ?? env.JWT_SECRET;
        const signature = crypto
            .createHmac("sha256", secret)
            .update(`${cid}:${expires}`)
            .digest("base64url");
        const url = new URL(this.getFileUrl(cid));
        url.searchParams.set("expires", String(expires));
        url.searchParams.set("signature", signature);
        return { url: url.toString(), expiresAt };
    }
}
