/**
 * Resumable chunked evidence upload with completion verification (#786).
 * The transport is injected so the logic is deterministic and testable.
 */
export const DEFAULT_CHUNK_BYTES = 1024 * 1024;

export interface UploadTransport {
  /** Bytes the server already holds for this upload (0 when new). */
  getOffset(uploadId: string): Promise<number>;
  putChunk(uploadId: string, offset: number, chunk: Uint8Array): Promise<void>;
  /** Finalize; returns the stored object's size and hex digest. */
  complete(uploadId: string): Promise<{ size: number; sha256: string }>;
}

export class UploadVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadVerificationError';
  }
}

export interface UploadOptions {
  chunkBytes?: number;
  maxRetries?: number;
  onProgress?: (sentBytes: number, totalBytes: number) => void;
}

export async function uploadChunked(
  transport: UploadTransport,
  uploadId: string,
  data: Uint8Array,
  expectedSha256: string,
  { chunkBytes = DEFAULT_CHUNK_BYTES, maxRetries = 3, onProgress }: UploadOptions = {},
): Promise<void> {
  if (!uploadId) throw new Error('uploadId is required');
  if (data.length === 0) throw new Error('Cannot upload an empty file');
  if (chunkBytes <= 0) throw new Error('chunkBytes must be positive');

  // Resume from whatever the server reports; reject offsets that make no sense.
  let offset = await transport.getOffset(uploadId);
  if (!Number.isInteger(offset) || offset < 0 || offset > data.length) {
    throw new Error(`Server reported an invalid resume offset: ${offset}`);
  }

  while (offset < data.length) {
    const chunk = data.subarray(offset, Math.min(offset + chunkBytes, data.length));
    let attempt = 0;
    for (;;) {
      try {
        await transport.putChunk(uploadId, offset, chunk);
        break;
      } catch (e) {
        if (++attempt > maxRetries) throw e;
      }
    }
    offset += chunk.length;
    onProgress?.(offset, data.length);
  }

  const stored = await transport.complete(uploadId);
  if (stored.size !== data.length) {
    throw new UploadVerificationError(
      `Stored size ${stored.size} does not match expected ${data.length}`,
    );
  }
  if (stored.sha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new UploadVerificationError('Stored object checksum does not match the local file');
  }
}
