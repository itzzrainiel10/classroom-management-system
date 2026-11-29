// Screen-size helpers so the app fits small phones (≈320 dp), regular phones, tablets and the web.
//
// - Small phones get tighter page padding and slightly smaller headings.
// - On tablets / wide windows the content stays a readable column in the middle instead of stretching.
import { useWindowDimensions, type ViewStyle } from 'react-native';

/** Widths in dp. */
export const BREAKPOINTS = { compact: 360, tablet: 600, wide: 1000 } as const;

/** Widest the main column of a screen gets. */
export const CONTENT_MAX = 720;
/** Widest a form (sign-in, reset password) gets. */
export const FORM_MAX = 480;
/** Widest a bottom sheet / pop-up gets. */
export const SHEET_MAX = 560;

/** Keeps a block at most `max` wide and centred (works without hooks, e.g. in module styles). */
export const centered = (max: number): ViewStyle => ({ width: '100%', maxWidth: max, alignSelf: 'center' });

export function useLayout() {
  const { width, height } = useWindowDimensions();
  const compact = width < BREAKPOINTS.compact;
  const tablet = width >= BREAKPOINTS.tablet;
  const wide = width >= BREAKPOINTS.wide;
  /** Page padding on the left and right. */
  const gutter = compact ? 14 : tablet ? 28 : 20;
  return {
    width,
    height,
    compact,
    tablet,
    wide,
    landscape: width > height,
    /** Short phones (or a phone in landscape). */
    short: height < 700,
    gutter,
    /** Width actually used by the main column. */
    contentWidth: Math.min(width, CONTENT_MAX) - gutter * 2,
  };
}
