/**
 * What: renders the three cards (SVG + PNG) and report.html for one Wrapped.
 * Why: cli.ts imports this file lazily, so --json, --help and --dry-run never load
 * satori or resvg and start fast (spec §9).
 */
import type { OutputFile } from '../output';
import type { Wrapped } from '../types';
import { activityCard } from './activity';
import { reportHtml, type SvgCard } from './html';
import { renderSvg, svgToPng } from './png';
import { receiptCard } from './receipt';
import { SIZE } from './theme';

export async function renderAll(
  w: Wrapped,
  opts: { forceWasm?: boolean } = {},
): Promise<{ files: OutputFile[]; warnings: string[] }> {
  const cards = [
    { name: 'receipt', tree: receiptCard(w, { compact: false }), ...SIZE.full },
    { name: 'receipt-compact', tree: receiptCard(w, { compact: true }), ...SIZE.compact },
    { name: 'activity', tree: activityCard(w), ...SIZE.activity },
  ];
  const files: OutputFile[] = [];
  const svgs: SvgCard[] = [];
  const warnings = new Set<string>(); // the same fallback warning would repeat for each card
  for (const card of cards) {
    const svg = await renderSvg(card.tree, card.width, card.height);
    svgs.push({ name: card.name, svg, width: card.width, height: card.height });
    files.push({ name: `${card.name}.svg`, data: svg });
    const { png, warning } = await svgToPng(svg, opts);
    if (warning) warnings.add(warning);
    if (png) files.push({ name: `${card.name}.png`, data: png });
  }
  files.push({ name: 'report.html', data: reportHtml(w, svgs) });
  return { files, warnings: [...warnings] };
}
