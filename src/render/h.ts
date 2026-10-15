/**
 * What: h(), a tiny helper that builds the element objects satori understands, plus an inline SVG polygon.
 * Why: satori takes React-like objects { type, props }; we build them by hand so
 * there is no JSX and no React. Every element gets display:flex because satori
 * supports flexbox only (research 03).
 */

export type Style = Record<string, string | number>;
export type SatoriChild = SatoriNode | string;
export interface SatoriNode {
  type: string;
  props: { style?: Style; children?: SatoriChild[]; [key: string]: unknown };
}

export function h(
  type: string,
  style: Style,
  ...children: (SatoriChild | SatoriChild[])[]
): SatoriNode {
  return { type, props: { style: { display: 'flex', ...style }, children: children.flat() } };
}

/** An inline <svg> with one polygon (used for the receipt's zig-zag edges). */
export function svgPolygon(
  width: number,
  height: number,
  points: string,
  fill: string,
): SatoriNode {
  return {
    type: 'svg',
    props: {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      children: [{ type: 'polygon', props: { points, fill } }],
    },
  };
}
