import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// New tests (Phase 3 of the coverage roadmap): dispatch.ts was at 0% coverage. callGemini/
// callOpenAiCompatible are mocked out (their own real behavior is covered by gemini.test.ts /
// openaiCompatible.test.ts) so this only tests dispatch.ts's own routing logic in isolation.

vi.mock('./gemini.ts', () => ({ callGemini: vi.fn().mockResolvedValue({ text: 'gemini-response', provider: 'gemini', model: 'g' }) }));
vi.mock('./openaiCompatible.ts', () => ({
  callOpenAiCompatible: vi.fn().mockImplementation((config: { provider: string }) =>
    Promise.resolve({ text: `${config.provider}-response`, provider: config.provider, model: 'm' })
  ),
}));

describe('callProvider', () => {
  it('routes gemini to callGemini', async () => {
    const { callProvider } = await import('./dispatch.ts');
    const result = await callProvider('gemini', { prompt: 'hi' });
    expect(result.text).toBe('gemini-response');
  });

  it('routes groq to callOpenAiCompatible with the Groq config', async () => {
    const { callProvider } = await import('./dispatch.ts');
    const result = await callProvider('groq', { prompt: 'hi' });
    expect(result.text).toBe('groq-response');
  });

  it('routes openrouter to callOpenAiCompatible with the OpenRouter config (default branch)', async () => {
    const { callProvider } = await import('./dispatch.ts');
    const result = await callProvider('openrouter', { prompt: 'hi' });
    expect(result.text).toBe('openrouter-response');
  });

  it('routes openrouter2 to callOpenAiCompatible with the second OpenRouter config', async () => {
    const { callProvider } = await import('./dispatch.ts');
    const result = await callProvider('openrouter2', { prompt: 'hi' });
    expect(result.text).toBe('openrouter2-response');
  });
});

describe('resolveProviderModel', () => {
  beforeEach(() => {
    delete process.env.GEMINI_MODEL;
    delete process.env.GROQ_MODEL;
    delete process.env.OPENROUTER_MODEL;
    delete process.env.OPENROUTER_MODEL_2;
  });

  afterEach(() => {
    delete process.env.GEMINI_MODEL;
    delete process.env.GROQ_MODEL;
    delete process.env.OPENROUTER_MODEL;
    delete process.env.OPENROUTER_MODEL_2;
  });

  it('reads GEMINI_MODEL for gemini', async () => {
    process.env.GEMINI_MODEL = 'gemini-x';
    const { resolveProviderModel } = await import('./dispatch.ts');
    expect(resolveProviderModel('gemini')).toBe('gemini-x');
  });

  it('reads GROQ_MODEL for groq', async () => {
    process.env.GROQ_MODEL = 'groq-x';
    const { resolveProviderModel } = await import('./dispatch.ts');
    expect(resolveProviderModel('groq')).toBe('groq-x');
  });

  it('reads OPENROUTER_MODEL for openrouter (default branch)', async () => {
    process.env.OPENROUTER_MODEL = 'openrouter-x';
    const { resolveProviderModel } = await import('./dispatch.ts');
    expect(resolveProviderModel('openrouter')).toBe('openrouter-x');
  });

  it('reads OPENROUTER_MODEL_2 for openrouter2', async () => {
    process.env.OPENROUTER_MODEL_2 = 'openrouter2-x';
    const { resolveProviderModel } = await import('./dispatch.ts');
    expect(resolveProviderModel('openrouter2')).toBe('openrouter2-x');
  });

  it('returns an empty string when the env var is unset', async () => {
    const { resolveProviderModel } = await import('./dispatch.ts');
    expect(resolveProviderModel('gemini')).toBe('');
  });
});
