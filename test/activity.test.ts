import { describe, expect, it } from 'vitest';
import { activityCard, heatmapRows } from '../src/render/activity';
import { renderSvg, svgToPng } from '../src/render/png';
import type { Wrapped } from '../src/types';
import { pngInfo } from './helpers/png';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

const H = 3_600_000;

async function render(w: Wrapped) {
  const { png } = await svgToPng(await renderSvg(activityCard(w), 1080, 1350));
  return pngInfo(png as Uint8Array);
}

describe('heatmap rows', () => {
  it('builds Monday-first weeks that cover the period', () => {
    const rows = heatmapRows('2026-09-12', '2026-10-11', { '2026-09-12': 4 * H, '2026-10-01': H });
    expect(rows).toHaveLength(5); // weeks starting Sep 7, 14, 21, 28, Oct 5
    expect(rows[0].slice(0, 5).every((c) => c.date === null)).toBe(true); // Mon-Fri before the period
    expect(rows[0][5]).toEqual({ date: '2026-09-12', level: 4 }); // Saturday, busiest day
    expect(rows[0][6]).toEqual({ date: '2026-09-13', level: 0 });
    expect(rows[3][3]).toEqual({ date: '2026-10-01', level: 1 });
    expect(rows[4][6].date).toBe('2026-10-11');
  });

  it('handles an empty month without dividing by zero', () => {
    for (const row of heatmapRows('2026-09-12', '2026-10-11', {}))
      for (const c of row) expect(c.level).toBe(0);
  });
});

describe('activity card', () => {
  it('renders the sample month at 1080x1350', async () => {
    expect(await render(sampleWrapped())).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });

  it('activity card renders a zero month', async () => {
    expect(await render(zeroWrapped())).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });

  it('renders a two-year --all period (capped to the last weeks)', async () => {
    const w = sampleWrapped();
    w.period.startDay = '2024-10-01';
    expect(await render(w)).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });
});
