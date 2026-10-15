/**
 * What: static offline check over src/ and over the built bundle dist/cli.mjs.
 * Why: spec §10.1 point 1. src/ must contain no networking code at all; the bundle also ships satori and
 * its emscripten/yoga loader, whose few network-looking lines are dead in our use and are allowlisted one by one.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tmpDir } from './helpers/pipeline';

// Spec §10.1 point 1: no networking module or API may appear anywhere in src/.
const NETWORK_PATTERNS: [string, RegExp][] = [
  ['network module', /['"](node:)?(http|https|http2|net|tls|dgram|dns)(\/[a-z]+)?['"]/],
  ['fetch call', /\bfetch\s*\(/],
  ['XMLHttpRequest', /XMLHttpRequest/],
  ['WebSocket', /WebSocket/],
  ['undici', /['"]undici['"]/],
];
const CHILD_PROCESS = /['"](node:)?child_process['"]/;

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

function violations(source: string): string[] {
  return NETWORK_PATTERNS.filter(([, re]) => re.test(source)).map(([name]) => name);
}

describe('static offline check', () => {
  it('the checker catches what it should', () => {
    expect(violations(`import http from 'node:http';`)).toEqual(['network module']);
    expect(violations(`import { connect } from "net";`)).toEqual(['network module']);
    expect(violations(`await fetch (url)`)).toEqual(['fetch call']);
    expect(violations(`import { request } from 'undici';`)).toEqual(['undici']);
    expect(violations(`const x = 'https://example.com';`)).toEqual([]);
  });

  it('no networking code in src/', () => {
    const found = listFiles('src').flatMap((f) =>
      violations(readFileSync(f, 'utf8')).map((v) => `${f}: ${v}`),
    );
    expect(found).toEqual([]);
  });

  it('child_process is used only in src/open.ts', () => {
    const users = listFiles('src').filter((f) => CHILD_PROCESS.test(readFileSync(f, 'utf8')));
    expect(users.map((f) => f.replaceAll('\\', '/'))).toEqual(['src/open.ts']);
  });
});

// Every network-looking spot in the minified bundle, with the reason it never runs for us. Identifiers are
// minified, so they are matched as \w+; everything else is literal. Each entry must match exactly `count`
// times: a new occurrence, or a changed one, fails the test and must be looked at by a human.
const BUNDLE_ALLOWLIST: { why: string; re: RegExp; count: number }[] = [
  {
    why: 'satori remote <img> loader, browser branch (window is undefined in Node; our cards have no <img>)',
    re: /typeof window>"u"\?\(\)=>\w+\(\w+\):\(\)=>fetch\(\w+\)/g,
    count: 1,
  },
  {
    why: 'satori SSRF guard for remote <img>: lazy DNS lookup, only reached for an http(s) image source',
    re: /new Function\("s","return import\(s\)"\)\("node:dns\/promises"\)/g,
    count: 1,
  },
  {
    why: 'satori <img> source validation: a string test, not a request',
    re: /typeof window>"u"&&!\w+\.startsWith\("http"\)/g,
    count: 1,
  },
  {
    why: 'emscripten (yoga) sync binary loader, web/worker branch only; Node gets the inlined data: URI',
    re: /new XMLHttpRequest;return \w+\.open\("GET",\w+,!1\)/g,
    count: 1,
  },
  {
    why: 'emscripten (yoga) async binary loader, web/worker branch only',
    re: /new XMLHttpRequest;\w+\.open\("GET",\w+,!0\)/g,
    count: 1,
  },
  {
    why: 'emscripten (yoga) async binary loader fetch, web branch only',
    re: /await fetch\(\w+,\{credentials:"same-origin"\}\)/g,
    count: 1,
  },
  {
    why: 'emscripten (yoga) instantiateStreaming, skipped for data: URIs (yoga is inlined as one)',
    re: /if\(!\w+&&!\w+\(\w+\)&&!\w+\)try\{var \w+=fetch\(\w+,\{credentials:"same-origin"\}\),\w+=await WebAssembly\.instantiateStreaming/g,
    count: 1,
  },
];

// Built-in modules the bundle may import (static `from"x"` or dynamic `import("x")`). No network module.
const BUNDLE_IMPORTS = new Set([
  'child_process', // src/open.ts (--open)
  'crypto',
  'fs',
  'fs/promises',
  'module', // createRequire banner
  'os',
  'path',
  'url',
  'util',
  '@resvg/resvg-js',
  '@resvg/resvg-wasm',
]);

/** Builds src/ into a temp folder, so the test checks the current code and never touches dist/. */
function buildBundle(): string {
  const outDir = join(tmpDir('br-bundle-'), 'dist');
  const tsup = join('node_modules', '.bin', process.platform === 'win32' ? 'tsup.cmd' : 'tsup');
  execFileSync(tsup, ['--out-dir', outDir, '--silent'], {
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  return readFileSync(join(outDir, 'cli.mjs'), 'utf8');
}

describe('static offline check of the bundle', () => {
  const bundle = buildBundle();

  it('every network-looking spot is a known, explained one', () => {
    let rest = bundle;
    for (const entry of BUNDLE_ALLOWLIST) {
      const hits = rest.match(entry.re)?.length ?? 0;
      expect(hits, entry.why).toBe(entry.count);
      rest = rest.replace(entry.re, '');
    }
    // Same checker as src/, but the minified bundle has no spaces: `from"net"` still matches the quotes.
    expect(violations(rest)).toEqual([]);
  });

  it('imports only allowed modules', () => {
    const specs = [
      ...bundle.matchAll(/(?:\bfrom|\bimport\()\s*["']((?:node:)?[@a-z][\w@/.-]*)["']/g),
    ].map((m) => (m[1] as string).replace(/^node:/, ''));
    expect(specs.length).toBeGreaterThan(0);
    expect(specs.filter((s) => !BUNDLE_IMPORTS.has(s))).toEqual([]);
  });
});
