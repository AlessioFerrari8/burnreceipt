/**
 * What: colors, sizes and font names for every card.
 * Why: one place to restyle the images. Values are copied from spec §8.2; the
 * receipt width math (40 columns of a 0.6 em monospace) is spelled out below.
 */

export const SIZE = {
  full: { width: 1080, height: 1920 }, // Stories / X
  compact: { width: 1080, height: 1350 }, // feed 4:5, README hero
  activity: { width: 1080, height: 1350 },
} as const;

export const COLORS = {
  bgTop: '#0D0B1A',
  bgBottom: '#2E1054',
  accentFrom: '#F0ABFC',
  accentTo: '#67E8F9',
  stamp: '#E11D48',
  paper: '#F4F1E8',
  ink: '#17161A',
  inkMuted: '#6B6872',
  textOnDark: '#FFFFFF',
  mutedOnDark: '#A1A1C4',
  glass: 'rgba(255,255,255,0.07)',
  glassBorder: 'rgba(255,255,255,0.12)',
};

export const FONTS = { mono: 'JetBrains Mono', display: 'Space Grotesk' } as const;

export const BACKGROUND = `linear-gradient(180deg, ${COLORS.bgTop} 0%, ${COLORS.bgBottom} 100%)`;
export const HERO_GRADIENT = `linear-gradient(90deg, ${COLORS.accentFrom}, ${COLORS.accentTo})`;
// Blur <= 24 px: larger blurs make resvg 6-7x slower (research 03, ~2.5 s per image).
export const SHADOW = '0 12px 24px rgba(0,0,0,0.45)';
export const BAR_GRADIENT = 'linear-gradient(180deg, #7C6BD6, #4C3A9E)';
export const PEAK_GRADIENT = `linear-gradient(180deg, ${COLORS.accentFrom}, #8B5CF6)`;
// Heatmap levels 0 (no activity) to 4 (busiest), violet to cyan like the hero gradient.
export const HEAT_COLORS = ['rgba(255,255,255,0.06)', '#4C1D95', '#7C3AED', '#A78BFA', '#67E8F9'];

// JetBrains Mono glyphs are 0.6 em wide: 26 px * 0.6 = 15.6 px per column,
// 40 columns = 624 px, which fits the 800 px paper minus 2 x 64 px padding (672 px).
export const RECEIPT = {
  paperWidth: 800,
  paddingX: 64,
  fontSize: 26,
  lineHeightPx: 30,
  colPx: 15.6,
  zigzagHeight: 16,
} as const;
