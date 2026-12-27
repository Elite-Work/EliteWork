import { useWindowDimensions } from 'react-native';

/** System font scale at which side-by-side rows should stack. */
export const LARGE_TEXT_FONT_SCALE = 1.3;

export interface LargeTextLayout {
  fontScale: number;
  isLargeText: boolean;
}

export function normalizeFontScale(fontScale: number | undefined): number {
  if (typeof fontScale !== 'number' || !Number.isFinite(fontScale) || fontScale <= 0) {
    return 1;
  }
  return fontScale;
}

export function getLargeTextLayout(fontScale: number | undefined): LargeTextLayout {
  const normalized = normalizeFontScale(fontScale);
  return {
    fontScale: normalized,
    isLargeText: normalized >= LARGE_TEXT_FONT_SCALE,
  };
}

/**
 * Native Text scales with the OS setting by default. This hook lets layouts
 * react to a large scale (stack rows, release fixed-width columns) instead of
 * clipping or squeezing enlarged labels.
 */
export function useLargeTextLayout(): LargeTextLayout {
  const { fontScale } = useWindowDimensions();
  return getLargeTextLayout(fontScale);
}
