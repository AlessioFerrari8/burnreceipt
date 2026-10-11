// satori offline emoji: map grapheme -> data-URI SVG via graphemeImages (no network). Here a hand-made stand-in for a bundled Twemoji/Noto SVG.
import satori from 'satori'; import { Resvg } from '@resvg/resvg-js'; import { readFileSync } from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const font = readFileSync(require.resolve('@fontsource/inter/files/inter-latin-700-normal.woff'));
const fire = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><path fill="#F4900C" d="M18 2c3 7 10 10 10 19a10 10 0 0 1-20 0c0-4 2-6 4-8 0 3 1 4 3 4 0-6 0-10 3-15z"/></svg>');
const svg = await satori({ type: 'div', props: { style: { display: 'flex', fontSize: 60, color: 'white', background: '#111', padding: 20 }, children: 'Streak 🔥 12 days' } },
  { width: 700, height: 140, fonts: [{ name: 'Inter', data: font, weight: 700 }], graphemeImages: { '🔥': fire } });
require('node:fs').writeFileSync('/tmp/emoji.png', new Resvg(svg).render().asPng()); console.log('ok');
