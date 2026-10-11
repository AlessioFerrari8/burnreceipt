// Same SVG path but with @resvg/resvg-wasm (no native binary; works on any platform). Measures init+render.
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const svg = readFileSync(process.argv[2] || '/tmp/sample.svg', 'utf8');
const t0 = performance.now();
await initWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
const t1 = performance.now();
const png = new Resvg(svg, { fitTo: { mode: 'original' } }).render().asPng();
const t2 = performance.now();
console.log(JSON.stringify({ wasmInitMs: Math.round(t1 - t0), renderMs: Math.round(t2 - t1), pngKB: Math.round(png.length / 1024), rssMB: Math.round(process.memoryUsage().rss / 1048576) }));
