import { uploadChunked, UploadVerificationError, type UploadTransport } from '../chunkedUpload';

const data = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);

function transport(over: Partial<UploadTransport> = {}) {
  const puts: Array<[number, number]> = [];
  const t: UploadTransport = {
    getOffset: async () => 0,
    putChunk: async (_id, off, chunk) => {
      puts.push([off, chunk.length]);
    },
    complete: async () => ({ size: data.length, sha256: 'ABC' }),
    ...over,
  };
  return { t, puts };
}

describe('uploadChunked (#786)', () => {
  it('uploads in chunks and verifies the completed object', async () => {
    const { t, puts } = transport();
    const progress = jest.fn();
    await uploadChunked(t, 'u1', data, 'abc', { chunkBytes: 3, onProgress: progress });
    expect(puts).toEqual([[0, 3], [3, 3], [6, 1]]);
    expect(progress).toHaveBeenLastCalledWith(7, 7);
  });

  it('resumes from the server offset', async () => {
    const { t, puts } = transport({ getOffset: async () => 6 });
    await uploadChunked(t, 'u1', data, 'abc', { chunkBytes: 3 });
    expect(puts).toEqual([[6, 1]]);
  });

  it('retries a failed chunk then gives up after maxRetries', async () => {
    let calls = 0;
    const flaky = transport({
      putChunk: async () => {
        if (++calls === 1) throw new Error('net');
      },
    });
    await uploadChunked(flaky.t, 'u1', data, 'abc', { chunkBytes: 10 });
    expect(calls).toBe(2);

    const dead = transport({ putChunk: async () => { throw new Error('down'); } });
    await expect(
      uploadChunked(dead.t, 'u1', data, 'abc', { maxRetries: 1 }),
    ).rejects.toThrow('down');
  });

  it('fails when stored size or checksum differ', async () => {
    const badSize = transport({ complete: async () => ({ size: 3, sha256: 'abc' }) });
    await expect(uploadChunked(badSize.t, 'u', data, 'abc')).rejects.toBeInstanceOf(
      UploadVerificationError,
    );
    const badSum = transport({ complete: async () => ({ size: 7, sha256: 'zzz' }) });
    await expect(uploadChunked(badSum.t, 'u', data, 'abc')).rejects.toThrow(/checksum/);
  });

  it('rejects invalid input and invalid resume offsets', async () => {
    const { t } = transport();
    await expect(uploadChunked(t, '', data, 'abc')).rejects.toThrow('uploadId');
    await expect(uploadChunked(t, 'u', new Uint8Array(), 'abc')).rejects.toThrow('empty');
    const bad = transport({ getOffset: async () => 99 });
    await expect(uploadChunked(bad.t, 'u', data, 'abc')).rejects.toThrow('resume offset');
  });
});
