import {
  checkEvidenceStorage,
  formatStorageBytes,
  MIN_EVIDENCE_FREE_BYTES,
} from '../storage.service';

const MB = 1024 * 1024;

describe('checkEvidenceStorage', () => {
  it('allows video capture at the exact minimum boundary', async () => {
    const result = await checkEvidenceStorage(
      'video',
      async () => MIN_EVIDENCE_FREE_BYTES.video,
    );

    expect(result).toEqual({
      status: 'sufficient',
      freeBytes: 100 * MB,
      requiredBytes: 100 * MB,
    });
  });

  it('warns one byte below the video minimum', async () => {
    const result = await checkEvidenceStorage(
      'video',
      async () => MIN_EVIDENCE_FREE_BYTES.video - 1,
    );

    expect(result.status).toBe('insufficient');
    expect(result.requiredBytes).toBe(100 * MB);
    expect(result.freeBytes).toBe(100 * MB - 1);
  });

  it('uses the lower photo threshold at its exact boundary', async () => {
    const enough = await checkEvidenceStorage('photo', async () => 20 * MB);
    expect(enough.status).toBe('sufficient');

    const low = await checkEvidenceStorage('photo', async () => 20 * MB - 1);
    expect(low.status).toBe('insufficient');
  });

  it('reports unknown when the storage probe rejects', async () => {
    const result = await checkEvidenceStorage('photo', async () => {
      throw new Error('disk unavailable');
    });

    expect(result.status).toBe('unknown');
    expect(result.freeBytes).toBeNull();
    expect(result.error).toBe('disk unavailable');
  });

  it('uses a fallback error for a non-Error probe rejection', async () => {
    const result = await checkEvidenceStorage('video', async () => {
      throw 'nope';
    });

    expect(result.status).toBe('unknown');
    expect(result.error).toBe('Storage check failed');
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'reports unknown for an invalid free-space value (%p)',
    async (value) => {
      const result = await checkEvidenceStorage('video', async () => value);

      expect(result.status).toBe('unknown');
      expect(result.freeBytes).toBeNull();
      expect(result.error).toMatch(/invalid free-space value/);
    },
  );
});

describe('formatStorageBytes', () => {
  it('formats byte, KB, MB and GB sizes', () => {
    expect(formatStorageBytes(0)).toBe('0 MB');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(2 * 1024)).toBe('2 KB');
    expect(formatStorageBytes(42 * MB)).toBe('42 MB');
    expect(formatStorageBytes(1.5 * 1024 * MB)).toBe('1.5 GB');
  });

  it('handles invalid and negative values', () => {
    expect(formatStorageBytes(Number.NaN)).toBe('0 MB');
    expect(formatStorageBytes(-10)).toBe('0 MB');
  });
});
