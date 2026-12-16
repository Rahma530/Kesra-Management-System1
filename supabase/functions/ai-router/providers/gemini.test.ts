import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiProviderError } from '../types.ts';

// New tests (Phase 3 of the coverage roadmap): gemini.ts was at 0% coverage. GEMINI_MODEL/
// GEMINI_API_KEY are read once into module-scope consts at import time, so each scenario sets
// process.env then imports the module fresh via vi.resetModules() + dynamic import — the same
// pattern needed for any Deno Edge Function module with module-scope env reads. global fetch is
// mocked per test; vitest.setup.ts's Deno stub (wired in via vitest.config.ts) makes Deno.env.get
// read from process.env so this module can be imported under Node at all.

async function importFreshGemini() {
  vi.resetModules();
  return import('./gemini.ts');
}

describe('callGemini', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.unstubAllGlobals();
  });

  it('throws when GEMINI_API_KEY is not configured', async () => {
    process.env.GEMINI_MODEL = 'gemini-test-model';
    const { callGemini } = await importFreshGemini();
    await expect(callGemini({ prompt: 'hi' })).rejects.toThrow('GEMINI_API_KEY is not configured.');
  });

  it('throws when GEMINI_MODEL is not configured', async () => {
    process.env.GEMINI_API_KEY = 'test-key-12345678';
    const { callGemini } = await importFreshGemini();
    await expect(callGemini({ prompt: 'hi' })).rejects.toThrow('GEMINI_MODEL is not configured');
  });

  it('returns text and usage on a successful response', async () => {
    process.env.GEMINI_API_KEY = 'test-key-12345678';
    process.env.GEMINI_MODEL = 'gemini-test-model';
    const { callGemini } = await importFreshGemini();

    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => '',
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Hello ' }, { text: 'world' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      }),
    }) as unknown as typeof fetch;

    const result = await callGemini({ prompt: 'hi' });
    expect(result.text).toBe('Hello world');
    expect(result.provider).toBe('gemini');
    expect(result.model).toBe('gemini-test-model');
    expect(result.inputTokens).toBe(10);
    expect(result.outputTokens).toBe(5);
    expect(result.totalTokens).toBe(15);
  });

  it('throws AiProviderError("error") when the response has no usable text', async () => {
    process.env.GEMINI_API_KEY = 'test-key-12345678';
    process.env.GEMINI_MODEL = 'gemini-test-model';
    const { callGemini } = await importFreshGemini();

    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => '',
      json: async () => ({ candidates: [] }),
    }) as unknown as typeof fetch;

    await expect(callGemini({ prompt: 'hi' })).rejects.toThrow('Gemini returned no usable text.');
  });

  it('classifies a 429 as a rate_limit AiProviderError with reason "unknown"', async () => {
    process.env.GEMINI_API_KEY = 'test-key-12345678';
    process.env.GEMINI_MODEL = 'gemini-test-model';
    const { callGemini } = await importFreshGemini();

    global.fetch = vi.fn().mockResolvedValue({
      status: 429,
      ok: false,
      headers: new Headers(),
      text: async () => 'quota exceeded',
      json: async () => null,
    }) as unknown as typeof fetch;

    try {
      await callGemini({ prompt: 'hi' });
      expect.unreachable('callGemini should have thrown');
    } catch (err) {
      // Not instanceof-checked against a statically-imported AiProviderError: vi.resetModules()
      // gives the freshly-imported gemini.ts its own module registry entry, so its own import of
      // ../types.ts is a distinct class from one imported normally at this file's top level.
      const typedErr = err as AiProviderError;
      expect(typedErr.kind).toBe('rate_limit');
      expect(typedErr.reason).toBe('unknown');
      expect(typedErr.statusCode).toBe(429);
    }
  });

  it('redacts the API key from a non-429 error body', async () => {
    process.env.GEMINI_API_KEY = 'secret-key-12345678';
    process.env.GEMINI_MODEL = 'gemini-test-model';
    const { callGemini } = await importFreshGemini();

    global.fetch = vi.fn().mockResolvedValue({
      status: 500,
      ok: false,
      headers: new Headers(),
      text: async () => 'Server rejected key secret-key-12345678',
      json: async () => null,
    }) as unknown as typeof fetch;

    await expect(callGemini({ prompt: 'hi' })).rejects.toThrow(/\[redacted\]/);
  });

  it('wraps a network-level fetch failure (no response at all) in AiProviderError', async () => {
    process.env.GEMINI_API_KEY = 'test-key-12345678';
    process.env.GEMINI_MODEL = 'gemini-test-model';
    const { callGemini } = await importFreshGemini();

    global.fetch = vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

    await expect(callGemini({ prompt: 'hi' })).rejects.toThrow('Gemini request failed before a response: network down');
  });
});
