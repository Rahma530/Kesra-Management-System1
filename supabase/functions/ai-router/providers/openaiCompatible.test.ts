import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callOpenAiCompatible, OpenAiCompatibleConfig } from './openaiCompatible.ts';
import type { AiProviderError } from '../types.ts';

// New tests (Phase 3 of the coverage roadmap): openaiCompatible.ts was at 0% coverage. Unlike
// gemini.ts, the API key/model env vars are read INSIDE callOpenAiCompatible (not into
// module-scope consts), so no vi.resetModules()/dynamic re-import is needed here — process.env
// can simply be set per test. global fetch is mocked per test.

const GROQ_CONFIG: OpenAiCompatibleConfig = {
  provider: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
  apiKeyEnvVar: 'GROQ_API_KEY',
  modelEnvVar: 'GROQ_MODEL',
};

const OPENROUTER_CONFIG: OpenAiCompatibleConfig = {
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
  apiKeyEnvVar: 'OPENROUTER_API_KEY',
  modelEnvVar: 'OPENROUTER_MODEL',
};

describe('callOpenAiCompatible', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODEL;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_MODEL;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('throws when the api key env var is not configured', async () => {
    process.env.GROQ_MODEL = 'llama-test';
    await expect(callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' })).rejects.toThrow('GROQ_API_KEY is not configured.');
  });

  it('throws when the model env var is not configured', async () => {
    process.env.GROQ_API_KEY = 'test-key-12345678';
    await expect(callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' })).rejects.toThrow('GROQ_MODEL is not configured');
  });

  it('returns text and usage on a successful response', async () => {
    process.env.GROQ_API_KEY = 'test-key-12345678';
    process.env.GROQ_MODEL = 'llama-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => '',
      json: async () => ({
        choices: [{ message: { content: 'hello from groq' } }],
        usage: { prompt_tokens: 3, completion_tokens: 7, total_tokens: 10 },
      }),
    }) as unknown as typeof fetch;

    const result = await callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' });
    expect(result.text).toBe('hello from groq');
    expect(result.provider).toBe('groq');
    expect(result.model).toBe('llama-test');
    expect(result.inputTokens).toBe(3);
    expect(result.outputTokens).toBe(7);
    expect(result.totalTokens).toBe(10);
  });

  it('throws when the response has no usable text', async () => {
    process.env.GROQ_API_KEY = 'test-key-12345678';
    process.env.GROQ_MODEL = 'llama-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () => '',
      json: async () => ({ choices: [] }),
    }) as unknown as typeof fetch;

    await expect(callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' })).rejects.toThrow('groq returned no usable text.');
  });

  it("on a Groq 429, infers 'rpd' when remaining-requests is 0", async () => {
    process.env.GROQ_API_KEY = 'test-key-12345678';
    process.env.GROQ_MODEL = 'llama-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 429,
      ok: false,
      headers: new Headers({ 'x-ratelimit-remaining-requests': '0', 'x-ratelimit-remaining-tokens': '500' }),
      text: async () => '{}',
      json: async () => null,
    }) as unknown as typeof fetch;

    try {
      await callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' });
      expect.unreachable('should have thrown');
    } catch (err) {
      const typedErr = err as AiProviderError;
      expect(typedErr.kind).toBe('rate_limit');
      expect(typedErr.reason).toBe('rpd');
      expect(typedErr.rateLimitHeaders?.remainingRequests).toBe('0');
    }
  });

  it("on a Groq 429, infers 'tpm' when remaining-tokens is 0 (and remaining-requests isn't)", async () => {
    process.env.GROQ_API_KEY = 'test-key-12345678';
    process.env.GROQ_MODEL = 'llama-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 429,
      ok: false,
      headers: new Headers({ 'x-ratelimit-remaining-requests': '50', 'x-ratelimit-remaining-tokens': '0' }),
      text: async () => '{}',
      json: async () => null,
    }) as unknown as typeof fetch;

    try {
      await callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as AiProviderError).reason).toBe('tpm');
    }
  });

  it("on an OpenRouter 429, reason is 'unknown' but limit_source is extracted from the body", async () => {
    process.env.OPENROUTER_API_KEY = 'test-key-12345678';
    process.env.OPENROUTER_MODEL = 'free-model-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 429,
      ok: false,
      headers: new Headers({ 'X-RateLimit-Remaining': '0' }),
      text: async () => JSON.stringify({ error: { metadata: { limit_source: 'upstream_provider_shared_pool' } } }),
      json: async () => null,
    }) as unknown as typeof fetch;

    try {
      await callOpenAiCompatible(OPENROUTER_CONFIG, { prompt: 'hi' });
      expect.unreachable('should have thrown');
    } catch (err) {
      const typedErr = err as AiProviderError;
      expect(typedErr.reason).toBe('unknown');
      expect(typedErr.limitSource).toBe('upstream_provider_shared_pool');
    }
  });

  it('a non-JSON 429 body yields no limit_source, never throws while parsing', async () => {
    process.env.GROQ_API_KEY = 'test-key-12345678';
    process.env.GROQ_MODEL = 'llama-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 429,
      ok: false,
      headers: new Headers(),
      text: async () => 'not json at all',
      json: async () => null,
    }) as unknown as typeof fetch;

    try {
      await callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as AiProviderError).limitSource).toBeUndefined();
    }
  });

  it('redacts the API key from a non-429 error body', async () => {
    process.env.GROQ_API_KEY = 'secret-key-12345678';
    process.env.GROQ_MODEL = 'llama-test';
    global.fetch = vi.fn().mockResolvedValue({
      status: 500,
      ok: false,
      headers: new Headers(),
      text: async () => 'bad key: secret-key-12345678',
      json: async () => null,
    }) as unknown as typeof fetch;

    await expect(callOpenAiCompatible(GROQ_CONFIG, { prompt: 'hi' })).rejects.toThrow(/\[redacted\]/);
  });

  it('wraps a network-level fetch failure in a provider-labeled AiProviderError', async () => {
    process.env.OPENROUTER_API_KEY = 'test-key-12345678';
    process.env.OPENROUTER_MODEL = 'free-model-test';
    global.fetch = vi.fn().mockRejectedValue(new Error('dns failure')) as unknown as typeof fetch;

    await expect(callOpenAiCompatible(OPENROUTER_CONFIG, { prompt: 'hi' })).rejects.toThrow(
      'openrouter request failed before a response: dns failure'
    );
  });
});
