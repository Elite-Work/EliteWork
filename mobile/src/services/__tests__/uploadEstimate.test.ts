import { estimateUpload, formatBytes, MAX_UPLOAD_BYTES } from '../uploadEstimate';

describe('estimateUpload (#787)', () => {
  it('sends the original size when compression is off', () => {
    const e = estimateUpload(10_000_000, 'photo', false);
    expect(e.sendBytes).toBe(10_000_000);
    expect(e.compressedBytes).toBe(4_000_000);
    expect(e.canCompress).toBe(true);
  });

  it('sends the compressed estimate when on', () => {
    expect(estimateUpload(10_000_000, 'video', true).sendBytes).toBe(5_000_000);
  });

  it('does not offer compression for tiny files', () => {
    const e = estimateUpload(1000, 'photo', true);
    expect(e.canCompress).toBe(false);
    expect(e.sendBytes).toBe(1000);
  });

  it('flags files over the limit unless compression brings them under', () => {
    const size = MAX_UPLOAD_BYTES + 1;
    expect(estimateUpload(size, 'video', false).exceedsLimit).toBe(true);
    expect(estimateUpload(size, 'video', true).exceedsLimit).toBe(false);
  });

  it('rejects invalid sizes', () => {
    expect(() => estimateUpload(0, 'photo', false)).toThrow();
    expect(() => estimateUpload(NaN, 'photo', false)).toThrow();
  });

  it('formats bytes', () => {
    expect(formatBytes(500)).toBe('500 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});
