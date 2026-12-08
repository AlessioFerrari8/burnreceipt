import { describe, expect, it } from 'vitest';
import { APP_NAME, NPX_COMMAND } from '../src/constants';
import { renderSvg, svgToPng } from '../src/render/png';
import {
  barcodeLine,
  center,
  MAX_FULL_LINES,
  orderHash,
  orderNumber,
  receiptCard,
  receiptLines,
  row,
} from '../src/render/receipt';
import { SIZE } from '../src/render/theme';
import type { Wrapped } from '../src/types';
import { pngInfo } from './helpers/png';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

function withPlan(): Wrapped {
  const w = sampleWrapped();
  w.cost.planUsd = 200;
  w.cost.vsPlan = 1552 / 200;
  w.cost.unpricedTokens = 123_456;
  return w;
}
const text = (w: Wrapped, compact = false) => receiptLines(w, { compact }).join('\n');

async function png(w: Wrapped, compact: boolean) {
  const size = compact ? SIZE.compact : SIZE.full;
  const { png } = await svgToPng(
    await renderSvg(receiptCard(w, { compact }), size.width, size.height),
  );
  return pngInfo(png as Uint8Array);
}

describe('receipt lines', () => {
  it('row fills with dots and keeps 40 columns', () => {
    const r = row('Sessions', '118');
    expect(r).toHaveLength(40);
    expect(r.startsWith('Sessions .')).toBe(true);
    expect(r.endsWith(' 118')).toBe(true);
  });

  it('center pads to the middle', () => {
    expect(center('ab')).toBe(`${' '.repeat(19)}ab`);
  });

  it('keeps every line within 40 columns', () => {
    for (const w of [sampleWrapped(), zeroWrapped(), withPlan()]) {
      for (const compact of [false, true]) {
        for (const line of receiptLines(w, { compact }))
          expect(line.length).toBeLessThanOrEqual(40);
      }
    }
  });

  it('keeps every line within 40 columns even with a 300-char project name', () => {
    const w = sampleWrapped();
    w.projects.top = [{ name: 'x'.repeat(300), activeMs: 1 }];
    const lines = receiptLines(w, { compact: false });
    expect(lines.some((l) => l.startsWith('Top project'))).toBe(true);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(40);
  });

  it('prints the spec rows for a real month', () => {
    const t = text(sampleWrapped());
    for (const s of [
      APP_NAME.toUpperCase().split('').join(' '),
      'CASHIER',
      'NIGHT OWL',
      '70h 36m',
      '11.7M',
      '2.97B',
      '$1,552.00',
      '"continue"',
      '"you\'re absolutely right"',
      'API-equivalent estimate, not a bill',
      'prices as of 2026-10-11 (approx.)',
      NPX_COMMAND,
      'Not affiliated with Anthropic.',
    ])
      expect(t).toContain(s);
  });

  it('prints the plan and unpriced lines only when present', () => {
    expect(text(sampleWrapped())).not.toContain('YOUR PLAN');
    const t = text(withPlan());
    expect(t).toContain('YOUR PLAN');
    expect(t).toContain('7.8x');
    expect(t).toContain('+ 123k tokens unpriced');
  });

  it('omits zero rows except sessions and active time', () => {
    const t = text(zeroWrapped());
    expect(t).toContain('Sessions');
    expect(t).toContain('Active time');
    expect(t).not.toContain('Output tokens');
    expect(t).not.toContain('Tool calls');
    expect(t).not.toContain('"continue"');
  });

  it('marks demo data', () => {
    const w = sampleWrapped();
    w.app.demo = true;
    expect(text(w)).toContain('DEMO DATA');
    expect(text(w)).not.toContain('NIGHT OWL');
  });

  it('compact keeps the main rows and only the funniest counter', () => {
    const t = text(sampleWrapped(), true);
    expect(t).toContain('"continue"'); // 87 > 41
    expect(t).not.toContain('absolutely right');
    expect(t).not.toContain('ORDER NO');
    expect(t).not.toContain('Cache reads');
    expect(t).toContain('prices as of');
  });

  it('order number and barcode are deterministic decorations', () => {
    const hash = orderHash(sampleWrapped());
    expect(hash).toBe(orderHash(sampleWrapped()));
    expect(orderNumber(hash)).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(barcodeLine(hash)).toMatch(/^[| ]{40}$/);
  });

  it('fits the full receipt in the 1920 px card', () => {
    const w = withPlan();
    w.projects.top = [{ name: 'p', activeMs: 1 }];
    expect(receiptLines(w, { compact: false }).length).toBeLessThanOrEqual(MAX_FULL_LINES);
  });
});

describe('receipt card', () => {
  it('renders full and compact PNGs at the right size', async () => {
    const full = await png(withPlan(), false);
    expect(full).toMatchObject({ isPng: true, width: 1080, height: 1920 });
    expect(full.bytes).toBeGreaterThan(50_000);
    expect(await png(sampleWrapped(), true)).toMatchObject({
      isPng: true,
      width: 1080,
      height: 1350,
    });
  });

  it('zero month has no NaN and renders', async () => {
    expect(text(zeroWrapped())).not.toMatch(/NaN|Infinity|undefined/);
    expect(await png(zeroWrapped(), false)).toMatchObject({
      isPng: true,
      width: 1080,
      height: 1920,
    });
  });

  it('renders the demo stamp', async () => {
    const w = sampleWrapped();
    w.app.demo = true;
    expect(await png(w, true)).toMatchObject({ isPng: true, width: 1080, height: 1350 });
  });
});
