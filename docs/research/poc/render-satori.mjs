// PoC: satori (element tree -> SVG) + resvg-js (SVG -> PNG). FAKE data only.
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const t0 = performance.now();
const f = (pkg, file) => readFileSync(require.resolve(`@fontsource/${pkg}/files/${file}`));
const fonts = [
  { name: 'Inter', data: f('inter', 'inter-latin-400-normal.woff'), weight: 400 },
  { name: 'Inter', data: f('inter', 'inter-latin-700-normal.woff'), weight: 700 },
  { name: 'Space Grotesk', data: f('space-grotesk', 'space-grotesk-latin-700-normal.woff'), weight: 700 },
  { name: 'JetBrains Mono', data: f('jetbrains-mono', 'jetbrains-mono-latin-400-normal.woff'), weight: 400 },
];
const h = (type, style, children) => ({ type, props: { style: { display: 'flex', ...style }, children } });
const days = [['Mon', 5.2], ['Tue', 6.1], ['Wed', 4.4], ['Thu', 7.0], ['Fri', 3.9], ['Sat', 2.1], ['Sun', 1.2]];
const max = Math.max(...days.map(d => d[1]));
const [W, H] = (process.argv[2] || '1080x1920').split('x').map(Number);
const tree = h('div', {
  width: W, height: H, flexDirection: 'column', justifyContent: 'space-between', padding: 80, boxSizing: 'border-box',
  backgroundImage: 'linear-gradient(160deg, #0b0b1a 0%, #1b1040 55%, #3b1366 100%)',
  color: 'white', fontFamily: 'Inter',
}, [
  h('div', { flexDirection: 'column' }, [
    h('div', { fontFamily: 'JetBrains Mono', fontSize: 30, color: '#a78bfa', letterSpacing: 4 }, 'YOUR 2026 WITH AI AGENTS'),
    h('div', { fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 56, marginTop: 24 }, 'You coded for'),
  ]),
  h('div', { flexDirection: 'column', alignItems: 'flex-start' }, [
    h('div', { fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 250, lineHeight: 1, color: '#f0abfc',
      backgroundImage: 'linear-gradient(90deg,#f0abfc,#67e8f9)', backgroundClip: 'text', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }, '1,284h'),
    h('div', { fontSize: 36, color: '#c4b5fd', marginTop: 16 }, "that's 53 days. Busiest day: Thursday."),
  ]),
  h('div', { flexDirection: 'column', boxSizing: 'border-box', background: 'rgba(255,255,255,0.07)', borderRadius: 40, padding: 48,
    boxShadow: '0 12px 24px rgba(0,0,0,0.45)', border: '2px solid rgba(255,255,255,0.12)' }, [
    h('div', { fontSize: 30, fontWeight: 700, marginBottom: 32 }, 'Hours per weekday'),
    h('div', { alignItems: 'flex-end', justifyContent: 'space-between', height: 360 },
      days.map(([d, v]) => h('div', { flexDirection: 'column', alignItems: 'center', width: 110 }, [
        h('div', { fontFamily: 'JetBrains Mono', fontSize: 24, color: '#ddd6fe', marginBottom: 8 }, v.toFixed(1)),
        h('div', { width: 80, height: Math.round(v / max * 260), borderRadius: 16,
          backgroundImage: v === max ? 'linear-gradient(180deg,#f0abfc,#8b5cf6)' : 'linear-gradient(180deg,#7c6bd6,#4c3a9e)' }, ''),
        h('div', { fontSize: 24, color: '#a1a1c4', marginTop: 12 }, d),
      ]))),
  ]),
  h('div', { justifyContent: 'space-between', alignItems: 'center', fontSize: 28, color: '#8b86b5' }, [
    h('div', { fontFamily: 'Space Grotesk', fontWeight: 700, fontSize: 40, color: 'white' }, 'AgentWrapped'),
    h('div', { fontFamily: 'JetBrains Mono' }, 'npx agentwrapped'),
  ]),
]);
const t1 = performance.now();
const svg = await satori(tree, { width: W, height: H, fonts });
const t2 = performance.now();
const png = new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } }).render().asPng();
const t3 = performance.now();
const out = process.argv[3] || 'sample-slide.png';
writeFileSync(out, png);
console.log(JSON.stringify({ out, size: `${W}x${H}`, pngKB: Math.round(png.length / 1024), fontLoadMs: Math.round(t1 - t0), satoriMs: Math.round(t2 - t1), resvgMs: Math.round(t3 - t2), totalMs: Math.round(t3 - t0), rssMB: Math.round(process.memoryUsage().rss / 1048576) }));
