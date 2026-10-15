import { describe, expect, it } from 'vitest';
import { BOX_WIDTH, bar, sparkline, stripAnsi, summary, visibleLength } from '../src/term';
import type { Wrapped } from '../src/types';
import { sampleWrapped, zeroWrapped } from './helpers/sample-wrapped';

const ESC = '\u001b';
const boxLines = (out: string) => out.split('\n').filter((l) => /^[┌│└]/.test(stripAnsi(l)));

function longNames(): Wrapped {
  const w = sampleWrapped();
  w.projects.top = [{ name: 'p'.repeat(300), activeMs: 3_600_000 }];
  w.tools.mcp.names = ['m'.repeat(200)];
  w.tools.top[0].name = 'x'.repeat(100);
  w.persona.reason = 'r'.repeat(200);
  return w;
}

describe('terminal summary', () => {
  it('prints the key numbers without color', () => {
    const out = summary(sampleWrapped(), [], false);
    expect(out).not.toContain(ESC);
    for (const s of ['70h 36m', '$1,552.00', 'Night Owl', '11.7M', '2.97B', 'estimate, not a bill'])
      expect(out).toContain(s);
  });

  it('uses colors and file links when enabled', () => {
    const out = summary(sampleWrapped(), ['/tmp/x/receipt.png'], true);
    expect(out).toContain(`${ESC}[`);
    expect(out).toContain(`${ESC}]8;;file://`);
  });

  it('box is exactly 60 columns', () => {
    for (const w of [sampleWrapped(), zeroWrapped()]) {
      for (const color of [false, true]) {
        const lines = boxLines(summary(w, [], color));
        expect(lines.length).toBeGreaterThan(10);
        for (const l of lines) expect(visibleLength(l)).toBe(BOX_WIDTH);
      }
    }
  });

  it('box stays 60 columns with very long names', () => {
    for (const color of [false, true]) {
      for (const l of boxLines(summary(longNames(), [], color)))
        expect(visibleLength(l)).toBe(BOX_WIDTH);
    }
  });

  it('zero month prints without NaN', () => {
    expect(summary(zeroWrapped(), [], false)).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('lists written files after the box', () => {
    const out = summary(sampleWrapped(), ['/tmp/x/receipt.png', '/tmp/x/report.html'], false);
    expect(out).toContain('/tmp/x/receipt.png');
    expect(out).toContain('/tmp/x/report.html');
  });

  it('sparkline and bar', () => {
    expect(sparkline([0, 1, 2])).toBe('▁▄█');
    expect(sparkline([0, 0])).toBe('▁▁');
    expect(bar(5, 10, 10)).toBe('█████     ');
    expect(bar(1, 0, 4)).toBe('    ');
  });
});

describe('terminal summary hardening', () => {
  it('strips control characters from user-controlled names', () => {
    const w = sampleWrapped();
    w.projects.top = [
      { name: `evil${ESC}[31m${ESC}]8;;http://x${ESC}\\\u0007‮proj`, activeMs: 60_000 },
    ];
    w.tools.mcp.names = [`srv${ESC}[2J\r\nx`];
    const out = summary(w, [], false);
    expect(out).not.toContain(ESC);
    expect(out).not.toContain('\u0007');
    expect(out).not.toContain('‮');
    expect(out).not.toContain('\r');
    expect(out).toContain('evil[31m');
  });

  it('measures astral characters as one column each and keeps 60 columns', () => {
    const w = sampleWrapped();
    w.projects.top = [{ name: '𝒜'.repeat(80), activeMs: 60_000 }];
    w.tools.top[0].name = '𝒜'.repeat(30);
    w.persona.reason = '𝒜'.repeat(90);
    expect(visibleLength('𝒜𝒜')).toBe(2);
    for (const color of [false, true]) {
      for (const l of boxLines(summary(w, [], color))) expect(visibleLength(l)).toBe(BOX_WIDTH);
    }
  });
});
