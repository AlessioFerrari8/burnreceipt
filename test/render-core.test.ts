import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { h, svgPolygon } from '../src/render/h';
import { fontsDir, loadFonts, renderSvg, svgToPng } from '../src/render/png';
import { FONTS } from '../src/render/theme';
import { pngInfo } from './helpers/png';

const tree = h(
  'div',
  {
    width: 200,
    height: 100,
    boxSizing: 'border-box',
    padding: 10,
    backgroundColor: '#0D0B1A',
    color: '#FFFFFF',
    fontFamily: FONTS.mono,
    fontSize: 20,
    flexDirection: 'column',
  },
  'Hello 123',
  svgPolygon(100, 10, '0,10 50,0 100,10', '#F4F1E8'),
);

describe('render core', () => {
  it('finds and loads the three bundled fonts', () => {
    expect(existsSync(join(fontsDir(), 'JetBrainsMono-400.woff'))).toBe(true);
    const fonts = loadFonts();
    expect(fonts.map((f) => `${f.name} ${f.weight}`)).toEqual([
      'JetBrains Mono 400',
      'JetBrains Mono 700',
      'Space Grotesk 700',
    ]);
    for (const f of fonts) expect(f.data.length).toBeGreaterThan(10_000);
  });

  it('renders an element tree to SVG with text converted to paths', async () => {
    const svg = await renderSvg(tree, 200, 100);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('width="200"');
    expect(svg).not.toContain('<text');
  });

  it('rasterizes with the native binding', async () => {
    const { png, warning } = await svgToPng(await renderSvg(tree, 200, 100));
    expect(warning).toBeUndefined();
    expect(pngInfo(png as Uint8Array)).toMatchObject({ isPng: true, width: 200, height: 100 });
  });

  it('falls back to WASM with the same output size', async () => {
    const { png, warning } = await svgToPng(await renderSvg(tree, 200, 100), { forceWasm: true });
    expect(warning).toBeUndefined();
    expect(pngInfo(png as Uint8Array)).toMatchObject({ isPng: true, width: 200, height: 100 });
  });

  it('never tries to download glyphs missing from the fonts (emoji, CJK)', async () => {
    const svg = await renderSvg(
      h('div', { width: 100, height: 40, fontFamily: FONTS.mono }, 'x 🦀 漢'),
      100,
      40,
    );
    expect(svg.startsWith('<svg')).toBe(true);
  });
});
