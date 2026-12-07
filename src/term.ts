/**
 * What: the colored summary printed after a run.
 * Why: the numbers must be useful without opening the image (spec §9). The box is
 * exactly 60 columns everywhere; every value is cleaned and truncated BEFORE it is
 * colored, so escape codes never get cut in half and user data never injects its own.
 */
import { pathToFileURL } from 'node:url';
import pc from 'picocolors';
import { APP_NAME, VERSION } from './constants';
import { formatCount, formatDuration, formatPct, formatRatio, formatUsd, truncate } from './format';
import type { Wrapped } from './types';

export const BOX_WIDTH = 60;
const INNER = BOX_WIDTH - 4; // "│ " + content + " │"
const LABEL = 16; // widest label "API-equiv. cost" (15) + 1 space
const TOOL_NAME = 12; // tool column width; the longest built-in name ("WebSearch") fits
const TOOL_BAR = 28; // INNER - TOOL_NAME - 2 spaces - up to 5 chars of "14.0k"
const PROJECT_NAME = 24; // leaves room for " 123h 45m" after the name
const ESC = '\u001b';
// Color codes (ESC[...m) and OSC 8 hyperlinks (ESC]8;;url ESC\).
const ANSI = new RegExp(`${ESC}\\[[0-9;]*m|${ESC}\\]8;;[^${ESC}]*${ESC}\\\\`, 'g');
// Control, format (bidi overrides, zero-width) and line/paragraph separators: a name
// containing them could move the cursor, recolor the terminal or break the box.
export const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const SPARK = '▁▂▃▄▅▆▇█';

export function stripAnsi(s: string): string {
  return s.replace(ANSI, '');
}

/** Code points, the same unit `truncate` counts, so astral characters never skew the box. */
export function visibleLength(s: string): number {
  return Array.from(stripAnsi(s)).length;
}

/** Remove characters a terminal would interpret instead of print. */
function clean(s: string): string {
  return s.replace(UNSAFE, '');
}

function padEnd(s: string, width: number): string {
  return s + ' '.repeat(Math.max(0, width - visibleLength(s)));
}

export function sparkline(values: number[]): string {
  const finite = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const max = Math.max(0, ...finite);
  // 7.999 keeps v === max on the top block (index 7) without an extra branch.
  return finite
    .map((v) => (max > 0 ? SPARK[Math.min(7, Math.floor((v / max) * 7.999))] : SPARK[0]))
    .join('');
}

export function bar(value: number, max: number, width: number): string {
  const ratio = max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0;
  const n = Math.round(ratio * width);
  return '█'.repeat(n) + ' '.repeat(width - n);
}

/** Clickable path in terminals that support OSC 8; plain text otherwise. */
export function fileLink(path: string, enabled: boolean): string {
  const shown = clean(path);
  if (!enabled) return shown;
  return `${ESC}]8;;${pathToFileURL(shown).href}${ESC}\\${shown}${ESC}]8;;${ESC}\\`;
}

function boxLine(content: string): string {
  // Safety net: if a line is still too long, drop its colors and cut it.
  const fitted = visibleLength(content) > INNER ? truncate(stripAnsi(content), INNER) : content;
  return `│ ${padEnd(fitted, INNER)} │`;
}

export function summary(w: Wrapped, written: string[], color: boolean): string {
  const c = pc.createColors(color); // explicit on/off instead of picocolors' own TTY detection
  const plain = (s: string) => s;
  const line = (label: string, value: string, paint: (s: string) => string = plain) =>
    `${c.dim(padEnd(label, LABEL))}${paint(truncate(value, INNER - LABEL))}`;
  const lines: string[] = [];

  const demo = w.app.demo ? ' · DEMO DATA' : '';
  lines.push(c.bold(truncate(`${APP_NAME} ${VERSION} · ${clean(w.period.label)}${demo}`, INNER)));
  lines.push('');
  lines.push(line('Active time', `${formatDuration(w.activeMs)} (approx.)`, c.bold));
  const longest = w.sessions.longest
    ? ` · longest ${formatDuration(w.sessions.longest.activeMs)}`
    : '';
  lines.push(line('Sessions', `${formatCount(w.sessions.count)}${longest}`));
  lines.push(
    line(
      'Prompts',
      `${formatCount(w.prompts.count)} · median ${formatCount(w.prompts.medianChars)} chars`,
    ),
  );
  lines.push(
    line('Tokens', `out ${formatCount(w.tokens.output)} · in ${formatCount(w.tokens.input)}`),
  );
  lines.push(
    line(
      '',
      `cache write ${formatCount(w.tokens.cacheWrite)} · read ${formatCount(w.tokens.cacheRead)}`,
    ),
  );
  lines.push(line('API-equiv. cost', formatUsd(w.cost.totalUsd), c.bold));
  lines.push(line('', 'estimate, not a bill', c.dim));
  if (w.cost.vsPlan !== null) lines.push(line('Value / plan', formatRatio(w.cost.vsPlan), c.green));
  if (w.cost.unpricedTokens > 0)
    lines.push(line('', `+ ${formatCount(w.cost.unpricedTokens)} tokens unpriced`, c.yellow));
  lines.push(
    line('Models', w.models.map((m) => `${m.family} ${formatPct(m.share)}`).join(' ') || '-'),
  );

  if (w.tools.top.length > 0) {
    lines.push('');
    lines.push(c.dim('Top tools'));
    const max = w.tools.top[0].calls;
    for (const t of w.tools.top) {
      const name = padEnd(truncate(t.name === 'mcp' ? 'MCP' : clean(t.name), TOOL_NAME), TOOL_NAME);
      lines.push(`${name} ${c.magenta(bar(t.calls, max, TOOL_BAR))} ${formatCount(t.calls)}`);
    }
  }

  lines.push('');
  lines.push(line('By hour', sparkline(w.rhythm.hourMs), c.cyan));
  // Axis under the 24 hour blocks: labels at hours 0, 6, 12, 18 and 23.
  lines.push(
    line('', `${'0'.padEnd(6)}${'6'.padEnd(6)}${'12'.padEnd(6)}${'18'.padEnd(4)}23`, c.dim),
  );
  const streakDays = w.rhythm.longestStreak === 1 ? 'day' : 'days';
  lines.push(
    line('Streak', `${w.rhythm.longestStreak} ${streakDays} (current ${w.rhythm.currentStreak})`),
  );
  lines.push(line('Persona', clean(w.persona.title), c.bold));
  lines.push(c.dim(truncate(`  ${clean(w.persona.reason)}`, INNER)));
  for (const p of w.projects.top ?? []) {
    lines.push(
      line('Project', `${truncate(clean(p.name), PROJECT_NAME)} ${formatDuration(p.activeMs)}`),
    );
  }
  if (w.tools.mcp.names) lines.push(line('MCP servers', w.tools.mcp.names.map(clean).join(', ')));

  const out = [
    `┌${'─'.repeat(BOX_WIDTH - 2)}┐`,
    ...lines.map(boxLine),
    `└${'─'.repeat(BOX_WIDTH - 2)}┘`,
  ];
  if (written.length > 0) {
    out.push('', c.dim('Written:'));
    for (const p of written) out.push(`  ${fileLink(p, color)}`);
  }
  return out.join('\n');
}
