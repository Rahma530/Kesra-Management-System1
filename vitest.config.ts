import path from 'path';
import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts on purpose: the dev/build config carries React + Tailwind plugins
// and dev-server-only settings (HMR toggle, ngrok host allowlist) that a test run has no use for
// and that would only add startup cost. Most tests here target plain TypeScript logic modules
// under src/lib/ (no DOM rendering), so the default environment stays 'node' for speed; jsdom +
// React Testing Library (@testing-library/react/jest-dom/user-event, added 2026-12-16) are wired
// in via environmentMatchGlobs below for the component tests that do need a DOM.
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
      // Edge Functions import the Supabase client via a Deno npm: specifier, which Node/Vite
      // doesn't understand. This redirects it to the identical package already in
      // package.json's own dependencies, so those modules can be imported for unit testing — the
      // deployed Deno code is unaffected (Deno resolves the npm: specifier itself; this alias is
      // read only by Vite/Vitest's own resolver).
      'npm:@supabase/supabase-js@2.114.0': '@supabase/supabase-js',
    },
  },
  test: {
    environment: 'node',
    // Component tests (React Testing Library, src/components/**/*.test.tsx) need a browser-like
    // DOM, which the default 'node' environment above doesn't provide. This Vitest version
    // (5.1.2) has no working environmentMatchGlobs option (checked: not present in its dist), so
    // instead each *.test.tsx file opts into jsdom itself with a `// @vitest-environment jsdom`
    // docblock comment at its own top — every existing *.test.ts logic test keeps running under
    // plain 'node' unchanged, since only files with that comment switch environment.
    setupFiles: ['./vitest.setup.ts', './vitest.setup.dom.ts'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'supabase/functions/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      // src/components (and, eventually, App.tsx) joined the scope 2026-12-16 once the jsdom/RTL
      // infra above existed and the first real component test (AccessDenied.test.tsx) landed.
      // Until most components have a test, expect this to pull the overall percentage DOWN, not
      // up — that's honest signal, not a regression: these statements were always untested, they
      // just weren't counted before. See TESTING_LOG.md for the per-batch numbers either way.
      include: ['src/lib/**/*.ts', 'src/data/**/*.ts', 'src/components/**/*.tsx', 'supabase/functions/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.test.tsx', '**/*.d.ts'],
    },
  },
});
