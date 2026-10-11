// Candidate (c): @napi-rs/canvas (Skia prebuilt). Imperative API; abbreviated slide (no full layout) just to time/judge text+gradient+emoji.
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const t0 = performance.now();
GlobalFonts.registerFromPath(require.resolve('@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff'), 'SG');
const c = createCanvas(1080, 1920), g = c.getContext('2d');
const bg = g.createLinearGradient(0, 0, 400, 1920); bg.addColorStop(0, '#0b0b1a'); bg.addColorStop(1, '#3b1366');
g.fillStyle = bg; g.fillRect(0, 0, 1080, 1920);
g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 60; g.fillStyle = 'rgba(255,255,255,.08)'; g.roundRect(80, 1000, 920, 520, 40); g.fill(); g.shadowBlur = 0;
g.font = '250px SG'; const tg = g.createLinearGradient(80, 0, 900, 0); tg.addColorStop(0, '#f0abfc'); tg.addColorStop(1, '#67e8f9'); g.fillStyle = tg; g.fillText('1,284h', 80, 700);
g.font = '60px SG'; g.fillStyle = '#fff'; g.fillText('Emoji test: 🔥🚀 ✨', 80, 900);
const png = c.toBuffer('image/png'); writeFileSync('/tmp/canvas.png', png);
console.log(JSON.stringify({ ms: Math.round(performance.now() - t0), pngKB: Math.round(png.length / 1024), rssMB: Math.round(process.memoryUsage().rss / 1048576) }));
