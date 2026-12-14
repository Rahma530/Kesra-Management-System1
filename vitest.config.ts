import path from 'path';
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts on purpose: the dev/build config carries React + Tailwind plugins
// and dev-server-only settings (HMR toggle, ngrok host allowlist) that a test run has no use for
// and that would only add startup cost. Tests here target plain TypeScript logic modules under
// src/lib/ (no DOM rendering yet), so `environment: 'node'` is enough for now — move to 'jsdom'
// if/when component-level tests are added.
//
// include also covers supabase/functions/**: the scripts/check*.ts migration (see this project's
// testing-strategy plan) ports pure-logic modules living under the Edge Functions tree too (e.g.
// reportRewriteGrounding.ts) — those files have no Deno-specific APIs and run fine under Node/
// Vitest like any other plain TS module; only files that actually call Deno.* or Deno-only
// stdlib would need a different runner, and none of the ported-so-far modules do.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'supabase/functions/**/*.test.ts'],
  },
});
