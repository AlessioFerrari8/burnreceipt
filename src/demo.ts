/**
 * What: deterministic fake Events for --demo (screenshots, README images, CI).
 * Why: anyone can see a receipt without transcripts, and CI renders real images
 * with zero private data. Same seed = same events (Math.random cannot be seeded).
 */
import { DAY_MS } from './constants';
import type { Counters, Event } from './types';

/** mulberry32: a tiny public-domain seeded PRNG. Returns numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Real model ids so the demo goes through the real price table.
const MODELS = [
  'claude-opus-5-5',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-4-5-20251001',
];
const TOOLS = [
  'Bash',
  'Bash',
  'Bash',
  'Edit',
  'Edit',
  'Read',
  'Read',
  'Grep',
  'Write',
  'Agent',
  'mcp',
];
const EXTENSIONS = ['ts', 'ts', 'tsx', 'py', 'css', 'md', 'rs'];
const PROJECTS = ['demo-app', 'demo-api', 'demo-site', 'demo-cli'];
const HOUR = 3_600_000;

export function demoEvents(seed: number, sinceMs: number, untilMs: number): Event[] {
  const r = rng(seed);
  function pick<T>(xs: T[]): T {
    return xs[Math.floor(r() * xs.length)];
  }
  const events: Event[] = [];
  let messageNo = 0;
  // Fake data: days start at UTC midnight, which is fine for a demo.
  const firstDay = Math.ceil(sinceMs / DAY_MS) * DAY_MS;
  for (let day = firstDay; day < untilMs; day += DAY_MS) {
    if (r() < 0.2) continue; // about one day in five off
    const sessionsToday = 1 + Math.floor(r() * 4);
    for (let s = 0; s < sessionsToday; s++) {
      const session = `demo-${day}-${s}`;
      const project = pick(PROJECTS);
      // Start between 08:00 and 02:00 (next day) so some sessions are late-night.
      let ts = day + (8 + r() * 18) * HOUR;
      const promptCount = 3 + Math.floor(r() * 25);
      for (let p = 0; p < promptCount; p++) {
        const roll = r();
        const counters: Counters =
          roll < 0.1
            ? { continue: 1 }
            : roll < 0.16
              ? { yes: 1 }
              : roll < 0.22
                ? { please: 1 }
                : {};
        const chars = 10 + Math.floor(r() ** 3 * 600); // cubed: mostly short prompts, a long tail
        events.push({
          kind: 'prompt',
          ts,
          session,
          project,
          chars,
          words: Math.max(1, Math.round(chars / 5)),
          counters,
        });
        const turns = 1 + Math.floor(r() * 6);
        for (let t = 0; t < turns; t++) {
          ts += 2_000 + r() * 40_000;
          const sidechain = r() < 0.3;
          events.push({
            kind: 'usage',
            ts,
            session,
            project,
            sidechain,
            id: `demo-msg-${messageNo++}`,
            model: pick(MODELS),
            input: Math.floor(r() * 300),
            output: 50 + Math.floor(r() * 1500),
            cacheWrite5m: Math.floor(r() * 8000),
            cacheWrite1h: 0,
            cacheRead: 20_000 + Math.floor(r() * 150_000),
          });
          const name = pick(TOOLS);
          const isEdit = name === 'Edit' || name === 'Write';
          events.push({
            kind: 'tool',
            ts,
            session,
            project,
            sidechain,
            name,
            ...(name === 'mcp' ? { mcpServer: pick(['github', 'linear']) } : {}),
            ...(isEdit
              ? {
                  fileExt: pick(EXTENSIONS),
                  fileKey: `f${Math.floor(r() * 200)}`,
                  linesAdded: Math.floor(r() * 40),
                  linesRemoved: Math.floor(r() * 10),
                }
              : {}),
          });
          events.push({ kind: 'toolResult', ts: ts + 500, session, isError: r() < 0.03 });
          if (r() < 0.02)
            events.push({ kind: 'phrase', ts, session, counters: { absolutelyRight: 1 } });
        }
        if (r() < 0.01) events.push({ kind: 'apiError', ts, session, status: 429 });
        if (r() < 0.02) events.push({ kind: 'phrase', ts, session, counters: { interrupt: 1 } });
        ts += 30_000 + r() * 240_000; // think time between prompts, mostly under the 5 min idle cut
      }
    }
  }
  return events.filter((e) => e.ts >= sinceMs && e.ts < untilMs);
}
