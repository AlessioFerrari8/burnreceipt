/**
 * What: runtime offline check: the pipeline runs with every Node network entry point replaced by a trap.
 * Why: spec §10.1 point 2. The static check cannot see what bundled dependencies (satori, resvg) do at
 * runtime, so we run them in-process and again as the real bundle in a child process, and require zero attempts.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import dns from 'node:dns';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Io, main } from '../src/cli';
import { writeFixtureTree } from './helpers/fixture';
import { tmpDir } from './helpers/pipeline';
import { pngInfo } from './helpers/png';

// Spec §10.1 point 2: replace every way Node can open a connection with a function that
// throws, then run the whole pipeline, bundled dependencies (satori, resvg) included.
const attempts: string[] = [];
const block = (name: string) => () => {
  attempts.push(name);
  throw new Error(`NETWORK ACCESS ATTEMPTED: ${name}`);
};
const original = {
  fetch: globalThis.fetch,
  connect: net.Socket.prototype.connect,
  lookup: dns.lookup,
  promisesLookup: dns.promises.lookup,
  httpRequest: http.request,
  httpGet: http.get,
  httpsRequest: https.request,
  httpsGet: https.get,
};

function quietIo(): Io {
  const ctx = {
    env: {},
    nowMs: Date.parse('2026-10-11T12:00:00Z'),
    isTTY: false,
    homeDir: tmpDir('br-home-'),
    systemTz: 'UTC',
  };
  return { out: () => undefined, err: () => undefined, progress: () => undefined, ctx };
}

beforeAll(async () => {
  // Load the lazy modules first, so only runtime behavior is under test.
  await import('../src/render/all');
  await import('@resvg/resvg-js').catch(() => undefined);
  await import('@resvg/resvg-wasm');
  globalThis.fetch = block('fetch') as unknown as typeof fetch;
  net.Socket.prototype.connect = block(
    'net.Socket.connect',
  ) as unknown as typeof net.Socket.prototype.connect;
  dns.lookup = block('dns.lookup') as unknown as typeof dns.lookup;
  dns.promises.lookup = block('dns.promises.lookup') as unknown as typeof dns.promises.lookup;
  http.request = block('http.request') as unknown as typeof http.request;
  http.get = block('http.get') as unknown as typeof http.get;
  https.request = block('https.request') as unknown as typeof https.request;
  https.get = block('https.get') as unknown as typeof https.get;
  syncBuiltinESMExports(); // named ESM imports (`import { lookup } from 'node:dns'`) see the traps too
});

afterAll(() => {
  globalThis.fetch = original.fetch;
  net.Socket.prototype.connect = original.connect;
  dns.lookup = original.lookup;
  dns.promises.lookup = original.promisesLookup;
  http.request = original.httpRequest;
  http.get = original.httpGet;
  https.request = original.httpsRequest;
  https.get = original.httpsGet;
  syncBuiltinESMExports();
});

describe('dynamic offline check', () => {
  it('the demo pipeline renders without touching the network', async () => {
    const out = join(tmpDir(), 'out');
    expect(await main(['--demo', '--out', out], quietIo())).toBe(0);
    expect(pngInfo(readFileSync(join(out, 'receipt.png'))).isPng).toBe(true);
    expect(attempts).toEqual([]);
  });

  it('the transcript pipeline renders without touching the network', async () => {
    const root = tmpDir('br-claude-');
    writeFixtureTree(root);
    const out = join(tmpDir(), 'out');
    expect(await main(['--claude-dir', root, '--out', out], quietIo())).toBe(0);
    expect(pngInfo(readFileSync(join(out, 'activity.png'))).isPng).toBe(true);
    expect(attempts).toEqual([]);
  });

  it('the WASM fallback renders without touching the network', async () => {
    const io = quietIo();
    io.forceWasm = true;
    const out = join(tmpDir(), 'out');
    expect(await main(['--demo', '--out', out], io)).toBe(0);
    expect(attempts).toEqual([]);
  });

  it('the guard itself works', () => {
    expect(() => http.request('http://example.com')).toThrow(/NETWORK ACCESS ATTEMPTED/);
    expect(attempts).toEqual(['http.request']);
  });
});

// The same check on the real bundle, as users run it: `node --import trap.mjs cli.mjs`. Attempts are written
// to a file synchronously, because a thrown trap error could be swallowed by a try/catch inside a dependency.
const TRAP = `
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import childProcess from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
const log = process.env.BR_TRAP_LOG;
const block = (name) => () => {
  appendFileSync(log, name + '\\n');
  throw new Error('NETWORK ACCESS ATTEMPTED: ' + name);
};
globalThis.fetch = block('fetch');
globalThis.WebSocket = block('WebSocket');
net.Socket.prototype.connect = block('net.Socket.connect');
net.connect = block('net.connect');
net.createConnection = block('net.createConnection');
tls.connect = block('tls.connect');
dgram.createSocket = block('dgram.createSocket');
dns.lookup = block('dns.lookup');
dns.resolve = block('dns.resolve');
dns.promises.lookup = block('dns.promises.lookup');
dns.promises.resolve = block('dns.promises.resolve');
for (const m of [http, https]) {
  m.request = block('http(s).request');
  m.get = block('http(s).get');
}
// --open is not used here, so no child process may start either (no curl/wget detour).
for (const f of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  childProcess[f] = block('child_process.' + f);
}
syncBuiltinESMExports();
`;

/** Builds src/ into a temp folder laid out like the package (dist/, fonts/, node_modules/), never touching dist/. */
function buildPackage(): string {
  const root = tmpDir('br-pkg-');
  const tsup = join('node_modules', '.bin', process.platform === 'win32' ? 'tsup.cmd' : 'tsup');
  execFileSync(tsup, ['--out-dir', join(root, 'dist'), '--silent'], {
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  // 'junction' is ignored on POSIX and avoids needing admin rights on Windows.
  symlinkSync(resolve('fonts'), join(root, 'fonts'), 'junction');
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction');
  return root;
}

describe('dynamic offline check of the bundle', () => {
  const pkg = buildPackage();
  const trap = join(pkg, 'trap.mjs');
  writeFileSync(trap, TRAP);

  function runTrapped(args: string[]): {
    status: number | null;
    attempts: string[];
    stderr: string;
  } {
    const log = join(tmpDir('br-trap-'), 'attempts.log');
    const home = tmpDir('br-home-');
    mkdirSync(home, { recursive: true });
    // --import takes a URL: a bare Windows path (C:\...) is read as the scheme 'c:'.
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(trap).href, ...args], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BR_TRAP_LOG: log, TZ: 'UTC' },
    });
    const attempts = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { status: r.status, attempts, stderr: r.stderr };
  }

  it('the trap catches a network call', () => {
    const probe = join(pkg, 'probe.mjs');
    writeFileSync(
      probe,
      `import { lookup } from 'node:dns';\ntry { lookup('example.com', () => {}); } catch {}\n`,
    );
    expect(runTrapped([probe]).attempts).toEqual(['dns.lookup']);
  });

  it('the built CLI renders the demo with all network entry points trapped', () => {
    const out = join(tmpDir(), 'out');
    const r = runTrapped([join(pkg, 'dist', 'cli.mjs'), '--demo', '--out', out, '--no-color']);
    expect(r.attempts).toEqual([]);
    expect(r.status, r.stderr).toBe(0);
    for (const name of ['receipt.png', 'receipt-compact.png', 'activity.png']) {
      expect(pngInfo(readFileSync(join(out, name))).isPng).toBe(true);
    }
  });
});
