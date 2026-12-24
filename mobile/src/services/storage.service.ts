import { getFreeDiskStorageAsync } from 'expo-file-system';

export type EvidenceStorageType = 'video' | 'photo';
export type EvidenceStorageStatus = 'sufficient' | 'insufficient' | 'unknown';

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Minimum free space kept in reserve before starting a capture. */
export const MIN_EVIDENCE_FREE_BYTES: Record<EvidenceStorageType, number> = {
  video: 100 * MB,
  photo: 20 * MB,
};

export interface EvidenceStorageResult {
  status: EvidenceStorageStatus;
  freeBytes: number | null;
  requiredBytes: number;
  /** Present only when the storage probe could not return a usable value. */
  error?: string;
}

export type FreeStorageReader = () => Promise<number>;

/** Human-readable binary size, e.g. `42 MB` or `1.5 GB`. */
export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

/**
 * Check whether enough free space is available before capturing evidence.
 *
 * A valid reading below the media threshold is `insufficient`. A probe that
 * throws or returns a non-finite/negative value is `unknown` so the screen can
 * warn the user explicitly instead of silently blocking or assuming success.
 */
export async function checkEvidenceStorage(
  type: EvidenceStorageType,
  readFreeBytes: FreeStorageReader = getFreeDiskStorageAsync,
): Promise<EvidenceStorageResult> {
  const requiredBytes = MIN_EVIDENCE_FREE_BYTES[type];

  let freeBytes: number;
  try {
    freeBytes = await readFreeBytes();
  } catch (error: unknown) {
    return {
      status: 'unknown',
      freeBytes: null,
      requiredBytes,
      error: error instanceof Error ? error.message : 'Storage check failed',
    };
  }

  if (typeof freeBytes !== 'number' || !Number.isFinite(freeBytes) || freeBytes < 0) {
    return {
      status: 'unknown',
      freeBytes: null,
      requiredBytes,
      error: 'Storage check returned an invalid free-space value',
    };
  }

  return {
    status: freeBytes >= requiredBytes ? 'sufficient' : 'insufficient',
    freeBytes,
    requiredBytes,
  };
}
