import {
  getLargeTextLayout,
  LARGE_TEXT_FONT_SCALE,
  normalizeFontScale,
} from './useLargeTextLayout';

describe('large text layout helpers', () => {
  it('normalizes missing, invalid and non-positive scales to 1', () => {
    expect(normalizeFontScale(undefined)).toBe(1);
    expect(normalizeFontScale(Number.NaN)).toBe(1);
    expect(normalizeFontScale(0)).toBe(1);
    expect(normalizeFontScale(-2)).toBe(1);
    expect(normalizeFontScale(1.5)).toBe(1.5);
  });

  it('treats the default font scale as normal text', () => {
    expect(getLargeTextLayout(1)).toEqual({ fontScale: 1, isLargeText: false });
  });

  it('flags a font scale at the large-text boundary', () => {
    expect(getLargeTextLayout(LARGE_TEXT_FONT_SCALE)).toEqual({
      fontScale: LARGE_TEXT_FONT_SCALE,
      isLargeText: true,
    });
  });

  it('flags accessibility text sizes above the boundary', () => {
    expect(getLargeTextLayout(2).isLargeText).toBe(true);
  });

  it('falls back to normal text when dimensions report an invalid scale', () => {
    expect(getLargeTextLayout(Number.NaN)).toEqual({
      fontScale: 1,
      isLargeText: false,
    });
  });
});
