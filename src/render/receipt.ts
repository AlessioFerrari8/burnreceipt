/**
 * What: the receipt. receiptLines() builds the text as fixed 40-column strings;
 * receiptCard() draws those lines on a paper strip with satori.
 * Why: a thermal receipt is just rows of monospace text, so the content is a
 * plain string[] that can be unit-tested without rendering (spec §5.1, §8.3).
 */
import { createHash } from 'node:crypto';
import { APP_NAME, APP_TAGLINE, DISCLAIMER, NPX_COMMAND, RECEIPT_COLS } from '../constants';
import {
  formatCount,
  formatDuration,
  formatPct,
  formatRatio,
  formatUsd,
  truncate,
} from '../format';
import type { Wrapped } from '../types';
import { h, type SatoriNode, svgPolygon } from './h';
import { BACKGROUND, COLORS, FONTS, HERO_GRADIENT, RECEIPT, SHADOW, SIZE } from './theme';

export interface ReceiptOptions {
  compact: boolean;
}

const W = RECEIPT_COLS;
// Measured: 46 lines of 30 px + paper padding + hero + footer still fit in 1920 px (checked by test and by eye).
export const MAX_FULL_LINES = 46;
export const RULE = '-'.repeat(W);
export const DOUBLE_RULE = '='.repeat(W);

export function center(s: string): string {
  const t = truncate(s, W);
  return ' '.repeat(Math.floor((W - t.length) / 2)) + t;
}

/** "Label ........ value": label left, value right, dots between, never wider than 40 columns. */
export function row(label: string, value: string): string {
  // The label wins over the value: a 300-char project name must not cut "Top project" down to "Top…".
  // Room for the value = 40 - label - 2 spaces - 1 dot, but never under 6 columns.
  const v = truncate(value, Math.max(W - Array.from(label).length - 3, 6));
  const l = truncate(label, W - v.length - 2);
  const dots = Math.max(W - l.length - v.length - 2, 0);
  return `${l} ${'.'.repeat(dots)} ${v}`;
}

/** Decorative and reproducible: same data, same order number and barcode (spec §8.3). */
export function orderHash(w: Wrapped): string {
  return createHash('sha1').update(JSON.stringify(w)).digest('hex');
}

export function orderNumber(hash: string): string {
  const s = hash.slice(0, 8).toUpperCase();
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function barcodeLine(hash: string): string {
  let out = '';
  for (let i = 0; i < W; i++)
    out += Number.parseInt(hash[i % hash.length], 16) % 3 === 0 ? ' ' : '|';
  return out;
}

const spaced = (s: string) => s.toUpperCase().split('').join(' ');
const toolLabel = (name: string) => (name === 'mcp' ? 'MCP' : name);

export function receiptLines(w: Wrapped, opts: ReceiptOptions): string[] {
  const hash = orderHash(w);
  const lines: string[] = [];
  const add = (...more: string[]) => lines.push(...more);
  const { counters } = w;

  add(center(spaced(APP_NAME)), center(APP_TAGLINE), RULE);
  add(row('PERIOD', w.period.label));
  if (!opts.compact) add(row('ORDER NO', orderNumber(hash)));
  add(row('CASHIER', w.app.demo ? 'DEMO DATA' : w.persona.title.toUpperCase()), RULE);

  // Items. '~' marks APPROXIMATE statistics (spec §7). Zero rows are skipped, except the first two.
  add(row('~ Active time', formatDuration(w.activeMs)));
  add(row('Sessions', String(w.sessions.count)));
  if (!opts.compact && w.sessions.longest)
    add(row('  longest session', formatDuration(w.sessions.longest.activeMs)));
  if (w.prompts.count > 0) add(row('Prompts you typed', formatCount(w.prompts.count)));
  if (!opts.compact && w.prompts.count > 0)
    add(row('  median length', `${Math.round(w.prompts.medianChars)} chars`));
  if (w.tokens.output > 0) add(row('Output tokens', formatCount(w.tokens.output)));
  if (!opts.compact) {
    if (w.tokens.input > 0) add(row('Input tokens', formatCount(w.tokens.input)));
    if (w.tokens.cacheWrite > 0) add(row('Cache writes', formatCount(w.tokens.cacheWrite)));
    // Cache reads are shown apart: in the billions, they would make any total look absurd (stat 3).
    if (w.tokens.cacheRead > 0) add(row('Cache reads (reused)', formatCount(w.tokens.cacheRead)));
  }
  if (w.tools.total > 0) add(row('Tool calls', formatCount(w.tools.total)));
  if (!opts.compact && w.tools.top.length > 0)
    add(
      truncate(
        `  top: ${w.tools.top
          .slice(0, 3)
          .map((t) => toolLabel(t.name))
          .join(' ')}`,
        W,
      ),
    );
  if (w.subagents.calls > 0) add(row('Subagent calls', formatCount(w.subagents.calls)));
  if (!opts.compact) {
    if (w.edits.linesAdded + w.edits.linesRemoved > 0) {
      add(
        row(
          '~ Lines +added/-removed',
          `+${formatCount(w.edits.linesAdded)}/-${formatCount(w.edits.linesRemoved)}`,
        ),
      );
    }
    const lang = w.edits.languages[0];
    if (lang) add(row('  top language', `.${lang.ext} ${formatPct(lang.share)}`));
    const project = w.projects.top?.[0];
    if (project) add(row('Top project', project.name));
    if (w.tools.mcp.calls > 0)
      add(
        row('MCP calls', `${formatCount(w.tools.mcp.calls)} on ${w.tools.mcp.servers} server(s)`),
      );
  }

  // Habits: fixed-vocabulary counters only (stat 11).
  const habits: string[] = [];
  if (opts.compact) {
    // Compact shows only the funnier of the two big counters (spec §8.4).
    if (counters.absolutelyRight > 0 && counters.absolutelyRight >= counters.continue)
      habits.push(row(`"you're absolutely right"`, String(counters.absolutelyRight)));
    else if (counters.continue > 0) habits.push(row('"continue"', String(counters.continue)));
  } else {
    if (counters.continue > 0) habits.push(row('"continue"', String(counters.continue)));
    if (counters.absolutelyRight > 0)
      habits.push(row(`"you're absolutely right"`, String(counters.absolutelyRight)));
    if (counters.please > 0) habits.push(row('"please"', String(counters.please)));
    if (counters.thanks > 0) habits.push(row('"thanks"', String(counters.thanks)));
    if (counters.interrupt > 0) habits.push(row('Interruptions', String(counters.interrupt)));
    if (w.apiErrors.rateLimits > 0)
      habits.push(row('Rate limits hit', String(w.apiErrors.rateLimits)));
  }
  if (habits.length > 0) add(RULE, ...habits);
  // Compact has no money block, so this rule would sit right on top of the TOTAL double rule.
  if (!opts.compact) add(RULE);

  // Money (stat 4): always labelled as an estimate.
  if (!opts.compact) {
    const mix = w.models
      .filter((m) => m.share >= 0.01)
      .map((m) => `${m.family} ${formatPct(m.share)}`)
      .join(' ');
    if (mix) add(truncate(`MODELS ${mix}`, W));
    add(row('~ API-EQUIV. VALUE', formatUsd(w.cost.totalUsd)));
    if (w.cost.unpricedTokens > 0)
      add(truncate(`+ ${formatCount(w.cost.unpricedTokens)} tokens unpriced`, W));
    if (w.cost.planUsd !== null && w.cost.vsPlan !== null) {
      add(
        row('YOUR PLAN', formatUsd(w.cost.planUsd)),
        row('VALUE / PLAN', formatRatio(w.cost.vsPlan)),
      );
    }
  }
  const total = formatUsd(w.cost.totalUsd);
  add(DOUBLE_RULE, `TOTAL${total.padStart(W - 5)}`, DOUBLE_RULE);
  add(barcodeLine(hash), center('THANK YOU, COME AGAIN'), center(NPX_COMMAND));
  add(
    center('API-equivalent estimate, not a bill'),
    center(`prices as of ${w.cost.priceTableDate} (approx.)`),
  );
  add(center('100% offline.'), center(DISCLAIMER));
  return lines;
}

/** Zig-zag edge of torn receipt paper; flip=true for the bottom edge. */
export function zigzagPoints(width: number, height: number, flip: boolean): string {
  const half = 10; // teeth are 20 px wide
  const points: string[] = [];
  for (let x = 0; x <= width; x += half) {
    const tip = (x / half) % 2 === 1;
    const y = flip ? (tip ? height : 0) : tip ? 0 : height;
    points.push(`${x},${y}`);
  }
  // Close the shape along the straight side that touches the paper.
  points.push(flip ? `${width},0` : `${width},${height}`, flip ? '0,0' : `0,${height}`);
  return points.join(' ');
}

function barcode(line: string, hash: string): SatoriNode {
  const bars = line.split('').map((ch, i) =>
    h(
      'div',
      { width: RECEIPT.colPx, height: 64, justifyContent: 'center' },
      // Bar width 3-12 px from the hash: decoration only, stays inside its 15.6 px column.
      ch === '|'
        ? [
            h('div', {
              width: 3 + (Number.parseInt(hash[(i * 7) % hash.length], 16) % 4) * 3,
              height: 64,
              backgroundColor: COLORS.ink,
            }),
          ]
        : [],
    ),
  );
  return h('div', { marginTop: 12, marginBottom: 12 }, ...bars);
}

function renderLine(line: string, index: number, hash: string): SatoriNode {
  if (/^[| ]+$/.test(line) && line.includes('|')) return barcode(line, hash);
  if (line.startsWith('TOTAL')) {
    return h(
      'div',
      {
        width: W * RECEIPT.colPx,
        justifyContent: 'space-between',
        fontFamily: FONTS.display,
        fontWeight: 700,
        fontSize: 44,
        lineHeight: 1.3,
        color: COLORS.stamp,
      },
      // Width = the 40-column text block (624 px), so the amount lines up with the other values.
      // Each text in its own element: satori merges sibling strings into one run, losing space-between.
      h('div', {}, 'TOTAL'),
      h('div', {}, line.slice(5).trim()),
    );
  }
  return h(
    'div',
    {
      height: RECEIPT.lineHeightPx,
      fontSize: RECEIPT.fontSize,
      whiteSpace: 'pre',
      fontWeight: index === 0 ? 700 : 400,
    },
    line,
  );
}

function hero(w: Wrapped): SatoriNode {
  const hours = w.activeMs / 3_600_000;
  const value = hours >= 10 ? String(Math.round(hours)) : hours.toFixed(1);
  return h(
    'div',
    { flexDirection: 'column', alignItems: 'center' },
    h(
      'div',
      { fontFamily: FONTS.display, fontWeight: 700, fontSize: 40, color: COLORS.textOnDark },
      'Your agent clocked',
    ),
    h(
      'div',
      {
        fontFamily: FONTS.display,
        fontWeight: 700,
        fontSize: 120,
        lineHeight: 1,
        color: COLORS.accentFrom,
        backgroundImage: HERO_GRADIENT,
        backgroundClip: 'text',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
      },
      `${value} hours`,
    ),
  );
}

function footer(): SatoriNode {
  // The name is always on the image: the most reliable free distribution (research 02 §5.4).
  return h(
    'div',
    {
      width: '100%',
      justifyContent: 'space-between',
      alignItems: 'center',
      fontSize: 28,
      color: COLORS.mutedOnDark,
    },
    h(
      'div',
      { fontFamily: FONTS.display, fontWeight: 700, fontSize: 40, color: COLORS.textOnDark },
      APP_NAME,
    ),
    h('div', { fontFamily: FONTS.mono }, NPX_COMMAND),
  );
}

function demoStamp(): SatoriNode {
  // Fake data must never pass for real data (spec §8.3).
  return h(
    'div',
    {
      position: 'absolute',
      top: 700,
      left: 300,
      padding: '8px 40px',
      border: `8px solid ${COLORS.stamp}`,
      borderRadius: 16,
      color: COLORS.stamp,
      fontFamily: FONTS.display,
      fontWeight: 700,
      fontSize: 140,
      opacity: 0.7,
      transform: 'rotate(-18deg)',
    },
    'DEMO',
  );
}

export function receiptCard(w: Wrapped, opts: ReceiptOptions): SatoriNode {
  const size = opts.compact ? SIZE.compact : SIZE.full;
  const hash = orderHash(w);
  const lines = receiptLines(w, opts);
  const edge = (flip: boolean) =>
    svgPolygon(
      RECEIPT.paperWidth,
      RECEIPT.zigzagHeight,
      zigzagPoints(RECEIPT.paperWidth, RECEIPT.zigzagHeight, flip),
      COLORS.paper,
    );
  const paper = h(
    'div',
    { flexDirection: 'column', width: RECEIPT.paperWidth },
    edge(false),
    h(
      'div',
      {
        flexDirection: 'column',
        width: RECEIPT.paperWidth,
        boxSizing: 'border-box',
        padding: `16px ${RECEIPT.paddingX}px`,
        backgroundColor: COLORS.paper,
        color: COLORS.ink,
        fontFamily: FONTS.mono,
        boxShadow: SHADOW,
      },
      lines.map((line, i) => renderLine(line, i, hash)),
    ),
    edge(true),
  );
  return h(
    'div',
    {
      width: size.width,
      height: size.height,
      boxSizing: 'border-box',
      padding: '40px 48px',
      position: 'relative',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: opts.compact ? 'space-around' : 'space-between',
      backgroundImage: BACKGROUND,
      fontFamily: FONTS.mono,
    },
    opts.compact ? [] : [hero(w)],
    paper,
    footer(),
    w.app.demo ? [demoStamp()] : [],
  );
}
