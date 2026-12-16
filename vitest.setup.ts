// Test-only global stub. Supabase Edge Functions (supabase/functions/**) deploy to and run on
// Deno in production and read configuration via Deno.env.get(...) at module scope or call time.
// This file exists only so those modules can be *imported* under Node/Vitest for unit testing —
// it never ships to Deno and never runs outside `vitest` (wired in via vitest.config.ts's
// test.setupFiles). Deno.env.get reads from process.env, so a test configures a provider's env
// var the normal Node way (`process.env.GEMINI_API_KEY = '...'`) before exercising that code path.
if (typeof (globalThis as unknown as { Deno?: unknown }).Deno === 'undefined') {
  (globalThis as unknown as { Deno: { env: { get(key: string): string | undefined } } }).Deno = {
    env: {
      get: (key: string) => process.env[key],
    },
  };
}
