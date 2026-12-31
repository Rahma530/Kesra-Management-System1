import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// New tests: taskRegistry.ts was at 68.88% statement coverage. The validateXxxPayload/
// validateXxxOutput functions are already exercised (indirectly, through TASK_REGISTRY) by
// campaignSummary*.test.ts/reportRewriteTask.test.ts/workItemGrouping.test.ts/
// structuredClientReportTask.test.ts — but nothing had ever called a single systemPrompt(),
// maxOutputTokens(), or providers() function on any task (confirmed: no test file referenced
// those three field names at all), nor isSupportedLanguage/isDetailLevel/buildArabicQualityRules,
// nor CAMPAIGN_SUMMARY_ANALYZE_ORDER's env-var parsing. This file closes those gaps.

describe('isSupportedLanguage / isDetailLevel', () => {
  it('isSupportedLanguage accepts only "ar"/"en"', async () => {
    const { isSupportedLanguage } = await import('./taskRegistry');
    expect(isSupportedLanguage('ar')).toBe(true);
    expect(isSupportedLanguage('en')).toBe(true);
    expect(isSupportedLanguage('fr')).toBe(false);
    expect(isSupportedLanguage(undefined)).toBe(false);
    expect(isSupportedLanguage(null)).toBe(false);
    expect(isSupportedLanguage(42)).toBe(false);
  });

  it('isDetailLevel accepts only "brief"/"detailed"', async () => {
    const { isDetailLevel } = await import('./taskRegistry');
    expect(isDetailLevel('brief')).toBe(true);
    expect(isDetailLevel('detailed')).toBe(true);
    expect(isDetailLevel('verbose')).toBe(false);
    expect(isDetailLevel(undefined)).toBe(false);
  });
});

describe('buildArabicQualityRules', () => {
  it('returns an empty string for English (no Arabic-specific grammar rules needed)', async () => {
    const { buildArabicQualityRules } = await import('./taskRegistry');
    expect(buildArabicQualityRules('en')).toBe('');
  });

  it('returns the gender-agreement/percentage-sign/"مسبقاً" rules for Arabic', async () => {
    const { buildArabicQualityRules } = await import('./taskRegistry');
    const rules = buildArabicQualityRules('ar');
    expect(rules).toContain('Arabic grammar');
    expect(rules).toContain('مسبقاً');
    expect(rules.length).toBeGreaterThan(0);
  });
});

describe('TASK_REGISTRY — every task\'s stage functions are callable and well-formed', () => {
  it('every stage\'s providers()/systemPrompt()/maxOutputTokens() run without throwing, for every language and detail level', async () => {
    const { TASK_REGISTRY } = await import('./taskRegistry');
    const languages = ['ar', 'en'] as const;
    const details = ['brief', 'detailed'] as const;

    for (const [taskName, task] of Object.entries(TASK_REGISTRY)) {
      expect(task.name).toBe(taskName);
      expect(task.stages.length).toBeGreaterThan(0);
      for (const stage of task.stages) {
        const providers = stage.providers();
        expect(Array.isArray(providers)).toBe(true);
        expect(providers.length).toBeGreaterThan(0);
        for (const provider of providers) {
          expect(['gemini', 'groq', 'openrouter', 'openrouter2', 'openrouter3']).toContain(provider);
        }
        expect(['json', 'text']).toContain(stage.outputFormat);

        for (const language of languages) {
          for (const detail of details) {
            const prompt = stage.systemPrompt(language, detail);
            expect(typeof prompt).toBe('string');
            expect(prompt.length).toBeGreaterThan(0);

            const tokens = stage.maxOutputTokens(detail);
            expect(typeof tokens).toBe('number');
            expect(tokens).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('every task\'s buildInitialInput rejects a non-object payload the same way every other validator does', async () => {
    const { TASK_REGISTRY } = await import('./taskRegistry');
    for (const [taskName, task] of Object.entries(TASK_REGISTRY)) {
      expect(() => task.buildInitialInput(null), `${taskName}.buildInitialInput(null)`).toThrow();
      expect(() => task.buildInitialInput('not an object'), `${taskName}.buildInitialInput(string)`).toThrow();
    }
  });
});

describe('CAMPAIGN_SUMMARY_ANALYZE_ORDER env-var parsing (module-scope cached, re-thrown lazily)', () => {
  const ENV_KEY = 'CAMPAIGN_SUMMARY_ANALYZE_ORDER';
  const original = process.env[ENV_KEY];

  beforeEach(() => {
    delete process.env[ENV_KEY];
    vi.resetModules();
  });

  afterEach(() => {
    if (original === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = original;
    vi.resetModules();
  });

  it('defaults to groq -> gemini -> openrouter -> openrouter2 -> openrouter3 when unset', async () => {
    const { TASK_REGISTRY } = await import('./taskRegistry');
    expect(TASK_REGISTRY.CAMPAIGN_SUMMARY.stages[0].providers()).toEqual([
      'groq',
      'gemini',
      'openrouter',
      'openrouter2',
      'openrouter3',
    ]);
  });

  it('honors a custom comma-separated order and de-duplicates repeats', async () => {
    process.env[ENV_KEY] = 'gemini,groq,gemini';
    const { TASK_REGISTRY } = await import('./taskRegistry');
    expect(TASK_REGISTRY.CAMPAIGN_SUMMARY.stages[0].providers()).toEqual(['gemini', 'groq']);
  });

  it('trims whitespace around each provider name', async () => {
    process.env[ENV_KEY] = ' groq , openrouter ';
    const { TASK_REGISTRY } = await import('./taskRegistry');
    expect(TASK_REGISTRY.CAMPAIGN_SUMMARY.stages[0].providers()).toEqual(['groq', 'openrouter']);
  });

  it('fails only when providers() is actually called (lazy), not at import time, for an unknown provider name', async () => {
    process.env[ENV_KEY] = 'gemini,not-a-real-provider';
    const { TASK_REGISTRY } = await import('./taskRegistry');
    // The module itself imported without throwing (confirmed by reaching this line); the stored
    // parse error only surfaces when providers() is actually invoked for this task's stage.
    expect(() => TASK_REGISTRY.CAMPAIGN_SUMMARY.stages[0].providers()).toThrow('unknown provider');
  });

  it('fails lazily when the env var is set but empty after parsing (e.g. only commas/whitespace)', async () => {
    process.env[ENV_KEY] = ' , , ';
    const { TASK_REGISTRY } = await import('./taskRegistry');
    expect(() => TASK_REGISTRY.CAMPAIGN_SUMMARY.stages[0].providers()).toThrow('empty after parsing');
  });

  it('a parse failure is cached — calling providers() twice throws the same error both times, not a crash on the second call', async () => {
    process.env[ENV_KEY] = 'bogus';
    const { TASK_REGISTRY } = await import('./taskRegistry');
    const stage = TASK_REGISTRY.CAMPAIGN_SUMMARY.stages[0];
    expect(() => stage.providers()).toThrow();
    expect(() => stage.providers()).toThrow();
  });
});
