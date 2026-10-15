import { defineConfig } from 'tsup';

// One ESM file for npx (spec §4). satori and picocolors are bundled; the resvg packages stay
// external because npm must install the native binary for the user's platform and the .wasm file.
export default defineConfig({
  entry: { cli: 'src/bin.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  outExtension: () => ({ js: '.mjs' }),
  minify: true,
  clean: true,
  splitting: false,
  noExternal: ['satori', 'picocolors'],
  external: ['@resvg/resvg-js', '@resvg/resvg-wasm'],
  banner: {
    // Shebang for the bin, and a real `require` for bundled CommonJS code that calls require() on Node built-ins
    // (esbuild's ESM output cannot provide one by itself).
    js: "#!/usr/bin/env node\nimport { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);",
  },
});
