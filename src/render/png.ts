/**
 * What: fonts, SVG and PNG rendering. satori turns our element tree into an SVG
 * (text becomes paths), resvg turns the SVG into a PNG.
 * Why: no browser and no network (spec §4). The native resvg binding can be missing
 * (npm --omit=optional, unusual platforms), so we fall back to the WASM build.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import type { SatoriNode } from './h';
import { FONTS } from './theme';

const FONT_FILES = [
  { file: 'JetBrainsMono-400.woff', name: FONTS.mono, weight: 400 },
  { file: 'JetBrainsMono-700.woff', name: FONTS.mono, weight: 700 },
  { file: 'SpaceGrotesk-700.woff', name: FONTS.display, weight: 700 },
] as const;

export function fontsDir(): string {
  // The bundled CLI is dist/cli.mjs (fonts at ../fonts); in tests this file is src/render/png.ts (../../fonts).
  for (const rel of ['../fonts/', '../../fonts/']) {
    const dir = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(join(dir, FONT_FILES[0].file))) return dir;
  }
  throw new Error('Cannot find the fonts/ folder next to the program.');
}

type Font = { name: string; data: Buffer; weight: 400 | 700; style: 'normal' };
let fontCache: Font[] | null = null;

export function loadFonts(): Font[] {
  if (!fontCache) {
    const dir = fontsDir();
    fontCache = FONT_FILES.map((f) => ({
      name: f.name,
      data: readFileSync(join(dir, f.file)),
      weight: f.weight,
      style: 'normal' as const,
    }));
  }
  return fontCache;
}

export async function renderSvg(tree: SatoriNode, width: number, height: number): Promise<string> {
  return satori(tree as unknown as Parameters<typeof satori>[0], {
    width,
    height,
    fonts: loadFonts(),
    // satori calls this for glyphs missing from our fonts (emoji, CJK). Returning
    // nothing guarantees it never tries to download a font: we stay offline.
    loadAdditionalAsset: async () => [],
  });
}

export interface PngResult {
  png: Uint8Array | null;
  warning?: string;
}

let wasmReady = false;

export async function svgToPng(
  svg: string,
  opts: { forceWasm?: boolean } = {},
): Promise<PngResult> {
  if (!opts.forceWasm) {
    try {
      const { Resvg } = await import('@resvg/resvg-js');
      // loadSystemFonts false: text is already paths, and system fonts would make output machine-dependent.
      return {
        png: new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } })
          .render()
          .asPng(),
      };
    } catch {
      // Native binding missing or failed: try the WASM build below.
    }
  }
  try {
    const wasm = await import('@resvg/resvg-wasm');
    if (!wasmReady) {
      const require = createRequire(import.meta.url);
      await wasm.initWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
      wasmReady = true;
    }
    const png = new wasm.Resvg(svg, { fitTo: { mode: 'original' } }).render().asPng();
    return {
      png,
      warning: opts.forceWasm
        ? undefined
        : 'Native PNG renderer unavailable; used the slower WASM fallback.',
    };
  } catch (err) {
    return {
      png: null,
      warning: `PNG rendering failed (${(err as Error).message}); SVG and HTML files were still written.`,
    };
  }
}
