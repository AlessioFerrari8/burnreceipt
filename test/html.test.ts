import { describe, expect, it } from 'vitest';
import { escapeHtml, reportHtml } from '../src/render/html';
import { sampleWrapped } from './helpers/sample-wrapped';

const cards = ['receipt', 'receipt-compact', 'activity'].map((name) => ({
  name,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" data-card="${name}"></svg>`,
  width: 10,
  height: 10,
}));

describe('report.html', () => {
  it('embeds all SVGs, the numbers and the disclaimer, with no external resources', () => {
    const html = reportHtml(sampleWrapped(), cards);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    for (const name of ['receipt', 'receipt-compact', 'activity'])
      expect(html).toContain(`data-card="${name}"`);
    expect(html).toContain('$1,552.00');
    expect(html).toContain('not a bill');
    expect(html).toContain('Not affiliated with Anthropic.');
    expect(html).not.toMatch(/<link|src="http|@import/);
  });

  it('escapes text coming from transcripts (tool names)', () => {
    const w = sampleWrapped();
    w.tools.top[0].name = '<script>alert(1)</script>';
    const html = reportHtml(w, cards);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)');
    expect(escapeHtml(`a&b"c'd`)).toBe('a&amp;b&quot;c&#39;d');
  });
});
