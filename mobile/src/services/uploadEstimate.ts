/**
 * Upload size estimate and compression choice shown before an evidence
 * transfer (#787). Pure so it is deterministic to test.
 */
export type MediaKind = 'photo' | 'video';

/** Expected size ratio after compression. */
const COMPRESSION_RATIO: Record<MediaKind, number> = { photo: 0.4, video: 0.5 };
/** Below this, compression is not worth offering. */
const MIN_COMPRESSIBLE_BYTES = 512 * 1024;
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export interface UploadEstimate {
  originalBytes: number;
  compressedBytes: number;
  canCompress: boolean;
  exceedsLimit: boolean;
  /** Estimated bytes actually sent for the user's choice. */
  sendBytes: number;
}

export function estimateUpload(
  sizeBytes: number,
  kind: MediaKind,
  compress: boolean,
): UploadEstimate {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new Error('File size must be a positive number of bytes');
  }
  const canCompress = sizeBytes >= MIN_COMPRESSIBLE_BYTES;
  const compressedBytes = canCompress
    ? Math.ceil(sizeBytes * COMPRESSION_RATIO[kind])
    : sizeBytes;
  const sendBytes = compress && canCompress ? compressedBytes : sizeBytes;
  return {
    originalBytes: sizeBytes,
    compressedBytes,
    canCompress,
    exceedsLimit: sendBytes > MAX_UPLOAD_BYTES,
    sendBytes,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}
