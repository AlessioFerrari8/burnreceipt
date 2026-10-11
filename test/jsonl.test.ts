/**
 * What: tests for the streaming JSONL line splitter.
 * Why: pins the failure modes real transcripts hit (Review Focus 3 and 4):
 * U+2028 inside strings, multi-byte chars across chunks, truncated last line,
 * files growing during the scan, oversize lines.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitLines } from '../src/jsonl';
import type { SourceStats } from '../src/types';

const newStats = (): SourceStats => ({ files: 0, lines: 0, skippedLines: 0, bytes: 0 });

function fileWith(content: string | Buffer): { path: string; size: number } {
  const dir = mkdtempSync(join(tmpdir(), 'br-jsonl-'));
  const path = join(dir, 'f.jsonl');
  writeFileSync(path, content);
  return { path, size: Buffer.byteLength(content) };
}

async function collect(
  path: string,
  size: number,
  stats = newStats(),
  chunk?: number,
  max?: number,
) {
  const out: string[] = [];
  for await (const line of splitLines(path, size, stats, chunk, max)) out.push(line);
  return { out, stats };
}

describe('splitLines', () => {
  it('splits on newline and skips blank lines', async () => {
    const f = fileWith('{"a":1}\n\n{"a":2}\n');
    const { out, stats } = await collect(f.path, f.size);
    expect(out).toEqual(['{"a":1}', '{"a":2}']);
    expect(stats.lines).toBe(2);
    expect(stats.bytes).toBe(f.size);
  });

  it('yields a final line that has no trailing newline (truncated live file)', async () => {
    const f = fileWith('{"a":1}\n{"type":"user","timest');
    const { out } = await collect(f.path, f.size);
    expect(out).toEqual(['{"a":1}', '{"type":"user","timest']);
  });

  it('does not split on U+2028 inside a JSON string (the Node readline bug)', async () => {
    const f = fileWith('{"t":"one\u2028two"}\n{"t":"x"}\n');
    const { out } = await collect(f.path, f.size);
    expect(out).toHaveLength(2);
    expect(JSON.parse(out[0]).t).toBe('one\u2028two');
  });

  it('reassembles multi-byte characters split across chunk boundaries', async () => {
    const text = '{"t":"caffè ☕ 🦀 naïve"}\n{"t":"ok"}\n';
    const f = fileWith(text);
    const { out } = await collect(f.path, f.size, newStats(), 3);
    expect(out.map((l) => JSON.parse(l).t)).toEqual(['caffè ☕ 🦀 naïve', 'ok']);
  });

  it('reads only up to sizeLimit (a file that grows during the scan)', async () => {
    const f = fileWith('{"a":1}\n{"a":2}\n{"a":3}\n');
    const { out } = await collect(f.path, 8);
    expect(out).toEqual(['{"a":1}']);
  });

  it('skips and counts a line longer than maxLineBytes', async () => {
    const f = fileWith(`{"a":"${'x'.repeat(50)}"}\n{"a":1}\n`);
    const { out, stats } = await collect(f.path, f.size, newStats(), 16, 20);
    expect(out).toEqual(['{"a":1}']);
    expect(stats.skippedLines).toBe(1);
    expect(stats.lines).toBe(2);
  });

  it('handles an empty file', async () => {
    const f = fileWith('');
    const { out, stats } = await collect(f.path, 0);
    expect(out).toEqual([]);
    expect(stats.lines).toBe(0);
  });

  it('tolerates CRLF line endings', async () => {
    const f = fileWith('{"a":1}\r\n{"a":2}\r\n');
    const { out } = await collect(f.path, f.size);
    expect(out.map((l) => JSON.parse(l).a)).toEqual([1, 2]);
  });
});
