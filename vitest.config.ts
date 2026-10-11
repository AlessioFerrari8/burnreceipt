import { defineConfig } from 'vitest/config';

// Render tests rasterize real 1080x1920 PNGs (~0.5 s each, ~2 s with WASM), so the default 5 s is too short.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], testTimeout: 60_000 },
});
