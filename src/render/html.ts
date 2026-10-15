/**
 * What: report.html, a single self-contained page with the three SVG cards inline,
 * a table of every number, the disclaimer and a "Download PNG" button.
 * Why: it works even if PNG rendering failed (spec §8.1), and it loads nothing
 * from the network: no fonts, scripts or styles from outside the file.
 */
import { APP_TAGLINE, DISCLAIMER, REPO_URL } from '../constants';
import { formatCount, formatDuration, formatUsd } from '../format';
import type { Wrapped } from '../types';

export interface SvgCard {
  name: string;
  svg: string;
  width: number;
  height: number;
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

// Turns the inline SVG into a PNG in the browser: the SVG text is already paths, so no fonts are needed.
const DOWNLOAD_SCRIPT = `
for (const button of document.querySelectorAll('button[data-name]')) {
  button.addEventListener('click', () => {
    const svg = button.closest('figure').querySelector('svg');
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Number(button.dataset.w);
      canvas.height = Number(button.dataset.h);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = button.dataset.name + '.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      });
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  });
}`;

const STYLE = `
body { margin: 0; padding: 32px; background: #0D0B1A; color: #F4F1E8; font-family: system-ui, sans-serif; }
.cards { display: flex; flex-wrap: wrap; gap: 24px; }
figure { margin: 0; width: 360px; }
figure svg { width: 100%; height: auto; border-radius: 12px; }
button { margin-top: 8px; padding: 8px 12px; border-radius: 8px; border: 0; background: #F0ABFC; color: #17161A; cursor: pointer; }
table { margin-top: 32px; border-collapse: collapse; }
th, td { text-align: left; padding: 6px 16px 6px 0; border-bottom: 1px solid #2E1054; }
th { color: #A1A1C4; font-weight: 400; }
.note { color: #A1A1C4; max-width: 720px; }
a { color: #67E8F9; }`;

export function reportHtml(w: Wrapped, cards: SvgCard[]): string {
  const rows: [string, string][] = [
    ['Period', w.period.label],
    ['Active time (approx.)', formatDuration(w.activeMs)],
    ['Sessions', String(w.sessions.count)],
    [
      'Longest session (active time)',
      w.sessions.longest ? formatDuration(w.sessions.longest.activeMs) : '-',
    ],
    ['Prompts you typed', `${w.prompts.count} (median ${Math.round(w.prompts.medianChars)} chars)`],
    ['Output tokens', formatCount(w.tokens.output)],
    ['Input tokens', formatCount(w.tokens.input)],
    ['Cache writes', formatCount(w.tokens.cacheWrite)],
    ['Cache reads', formatCount(w.tokens.cacheRead)],
    ['API-equivalent value (estimate, not a bill)', formatUsd(w.cost.totalUsd)],
    ['Tokens from unpriced models', formatCount(w.cost.unpricedTokens)],
    ['Prices as of (approximate)', w.cost.priceTableDate],
    ['Top tools', w.tools.top.map((t) => `${t.name} ${t.calls}`).join(', ') || '-'],
    ['Subagent calls', String(w.subagents.calls)],
    [
      'Lines added / removed (approx.)',
      `+${formatCount(w.edits.linesAdded)} / -${formatCount(w.edits.linesRemoved)}`,
    ],
    ['Longest streak', `${w.rhythm.longestStreak} day${w.rhythm.longestStreak === 1 ? '' : 's'}`],
    ['Persona', `${w.persona.title}: ${w.persona.reason}`],
  ];
  const figures = cards
    .map(
      (c) =>
        `<figure><div>${c.svg}</div><figcaption><button type="button" data-name="${escapeHtml(c.name)}" data-w="${c.width}" data-h="${c.height}">Download ${escapeHtml(c.name)}.png</button></figcaption></figure>`,
    )
    .join('\n');
  const table = rows
    .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(w.app.name)} · ${escapeHtml(w.period.label)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escapeHtml(w.app.name)}</h1>
<p>${escapeHtml(APP_TAGLINE)} · ${escapeHtml(w.period.label)}${w.app.demo ? ' · DEMO DATA' : ''}</p>
<section class="cards">
${figures}
</section>
<table>
${table}
</table>
<p class="note">Computed locally from your Claude Code transcripts; nothing was uploaded. The value is an API-equivalent estimate with approximate prices, not a bill. ${escapeHtml(DISCLAIMER)} Source: <a href="${escapeHtml(REPO_URL)}">${escapeHtml(REPO_URL)}</a></p>
<script>${DOWNLOAD_SCRIPT}</script>
</body>
</html>
`;
}
