import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiProvider, AiCallSuccess } from './types.ts';
import { AiProviderError } from './types.ts';
import type { TaskDefinition, TaskStageDefinition } from './taskRegistry.ts';

// New tests (Phase 3 of the coverage roadmap, final part): taskRunner.ts was at 0% coverage — the
// generic multi-stage orchestrator every registry task runs through. Every dependency (provider
// dispatch, cooldown checks, usage logging) is mocked, so this exercises only taskRunner.ts's own
// orchestration logic: provider fallback-on-failure within a stage, cooldown-skip, JSON-parse/
// validateOutput retry-with-exclusion across providers, multi-stage chaining, and buildInitialInput
// failure handling. The fake admin client is never actually queried — only passed through to the
// mocked dependencies — so its shape doesn't matter here (unlike cooldown.test.ts/usageLog.test.ts,
// which test the real DB-calling functions this file only orchestrates around).

const callProviderMock = vi.fn();
const resolveProviderModelMock = vi.fn();
const checkCooldownsMock = vi.fn();
const cooldownIdMock = vi.fn();
const recordCooldownMock = vi.fn();
const recordUsageMock = vi.fn();

vi.mock('./providers/dispatch.ts', () => ({
  callProvider: (...args: unknown[]) => callProviderMock(...args),
  resolveProviderModel: (...args: unknown[]) => resolveProviderModelMock(...args),
}));
vi.mock('./providers/cooldown.ts', () => ({
  checkCooldowns: (...args: unknown[]) => checkCooldownsMock(...args),
  cooldownId: (...args: unknown[]) => cooldownIdMock(...args),
  recordCooldown: (...args: unknown[]) => recordCooldownMock(...args),
}));
vi.mock('./providers/usageLog.ts', () => ({
  recordUsage: (...args: unknown[]) => recordUsageMock(...args),
}));

const FAKE_ADMIN = {} as never;

function textStage(overrides: Partial<TaskStageDefinition> = {}): TaskStageDefinition {
  return {
    name: 'STAGE',
    providers: () => ['gemini', 'groq'],
    systemPrompt: () => 'system',
    maxOutputTokens: () => 100,
    outputFormat: 'text',
    ...overrides,
  };
}

function success(text: string, provider: AiProvider = 'gemini', model = 'm'): AiCallSuccess {
  return { text, provider, model };
}

beforeEach(() => {
  vi.resetAllMocks();
  cooldownIdMock.mockImplementation((c: { provider: string; model: string }) => `${c.provider}:${c.model}`);
  resolveProviderModelMock.mockImplementation((p: string) => `${p}-model`);
  checkCooldownsMock.mockResolvedValue(new Set());
  recordUsageMock.mockResolvedValue(undefined);
  recordCooldownMock.mockResolvedValue(undefined);
});

describe('runRegistryTask', () => {
  it('returns ok:false (kind: error) when buildInitialInput throws, without calling any provider', async () => {
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage()],
      buildInitialInput: () => {
        throw new Error('bad payload: unknown field "x"');
      },
    };
    const result = await runRegistryTask(task, { x: 1 }, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toEqual({ ok: false, task: 'T', stage: 'STAGE', kind: 'error', message: 'bad payload: unknown field "x"' });
    expect(callProviderMock).not.toHaveBeenCalled();
  });

  it('runs a single text stage successfully with the first configured provider', async () => {
    callProviderMock.mockResolvedValue(success('hello'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    const result = await runRegistryTask(task, { a: 1 }, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toEqual({
      ok: true,
      task: 'T',
      result: 'hello',
      stages: [{ stage: 'STAGE', provider: 'gemini', model: 'm', usedFallback: false }],
    });
    expect(recordUsageMock).toHaveBeenCalledTimes(1);
    expect(recordUsageMock.mock.calls[0][1]).toMatchObject({ provider: 'gemini', ok: true, requestId: 'req-1' });
  });

  it('falls back to the next provider when the first one throws a non-rate-limit error', async () => {
    callProviderMock
      .mockRejectedValueOnce(new AiProviderError('error', 'primary down'))
      .mockResolvedValueOnce(success('fallback text', 'groq'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toEqual({
      ok: true,
      task: 'T',
      result: 'fallback text',
      stages: [{ stage: 'STAGE', provider: 'groq', model: 'm', usedFallback: true }],
    });
    // one failure row + one success row
    expect(recordUsageMock).toHaveBeenCalledTimes(2);
    expect(recordUsageMock.mock.calls[0][1]).toMatchObject({ ok: false, provider: 'gemini' });
    expect(recordUsageMock.mock.calls[1][1]).toMatchObject({ ok: true, provider: 'groq' });
  });

  it('records a cooldown only when the failure kind is rate_limit', async () => {
    callProviderMock
      .mockRejectedValueOnce(new AiProviderError('rate_limit', 'rate limited', { reason: 'rpd' }))
      .mockResolvedValueOnce(success('ok', 'groq'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(recordCooldownMock).toHaveBeenCalledTimes(1);
    expect(recordCooldownMock.mock.calls[0][1]).toMatchObject({ provider: 'gemini', model: 'gemini-model', reason: 'rpd' });
  });

  it('does not record a cooldown for a non-rate-limit failure', async () => {
    callProviderMock.mockRejectedValueOnce(new AiProviderError('error', 'boom')).mockResolvedValueOnce(success('ok', 'groq'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(recordCooldownMock).not.toHaveBeenCalled();
  });

  it('skips a candidate that is currently in cooldown and tries the next one', async () => {
    checkCooldownsMock.mockResolvedValue(new Set(['gemini:gemini-model']));
    callProviderMock.mockResolvedValue(success('from groq', 'groq'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(callProviderMock).toHaveBeenCalledTimes(1);
    expect(callProviderMock.mock.calls[0][0]).toBe('groq');
    expect(result).toMatchObject({ ok: true, result: 'from groq' });
  });

  it('fails the stage with a clear message when every provider is in cooldown', async () => {
    checkCooldownsMock.mockResolvedValue(new Set(['gemini:gemini-model', 'groq:groq-model']));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toEqual({
      ok: false,
      task: 'T',
      stage: 'STAGE',
      kind: 'error',
      message: 'STAGE: every configured provider is currently in cooldown.',
    });
    expect(callProviderMock).not.toHaveBeenCalled();
  });

  it('returns ok:false when every configured provider fails', async () => {
    callProviderMock
      .mockRejectedValueOnce(new AiProviderError('error', 'first down'))
      .mockRejectedValueOnce(new AiProviderError('rate_limit', 'second limited', { reason: 'tpm' }));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = { name: 'T', stages: [textStage()], buildInitialInput: (p) => p };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    // last failure (the second provider's) is what's reported
    expect(result).toMatchObject({ ok: false, task: 'T', stage: 'STAGE', kind: 'rate_limit', reason: 'tpm', message: 'second limited' });
  });

  it('parses and validates JSON output, stripping a markdown code fence first', async () => {
    callProviderMock.mockResolvedValue(success('```json\n{"a":1}\n```'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage({ outputFormat: 'json' })],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toMatchObject({ ok: true, result: { a: 1 } });
  });

  it('retries with the next provider, excluding the last one, when JSON parsing fails', async () => {
    callProviderMock.mockResolvedValueOnce(success('not json', 'gemini')).mockResolvedValueOnce(success('{"a":2}', 'groq'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage({ outputFormat: 'json' })],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    // stages[] logs every attempt that reached a provider (incl. the one whose JSON didn't parse),
    // not just the one whose output was ultimately used.
    expect(result).toMatchObject({
      ok: true,
      result: { a: 2 },
      stages: [{ provider: 'gemini' }, { provider: 'groq' }],
    });
    expect(callProviderMock).toHaveBeenCalledTimes(2);
  });

  it('retries excluding the offending provider when validateOutput rejects the parsed shape', async () => {
    callProviderMock.mockResolvedValueOnce(success('{"bad":true}', 'gemini')).mockResolvedValueOnce(success('{"good":true}', 'groq'));
    const validateOutput = vi.fn((parsed: { bad?: boolean }) =>
      parsed.bad ? { ok: false } : { ok: true, value: { normalized: true } }
    );
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage({ outputFormat: 'json', validateOutput })],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toMatchObject({ ok: true, result: { normalized: true } });
    expect(validateOutput).toHaveBeenCalledTimes(2);
  });

  it('fails the stage once every provider has been excluded by repeated content failures', async () => {
    callProviderMock.mockResolvedValueOnce(success('not json', 'gemini')).mockResolvedValueOnce(success('also not json', 'groq'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage({ outputFormat: 'json' })],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toEqual({
      ok: false,
      task: 'T',
      stage: 'STAGE',
      kind: 'error',
      message: 'STAGE stage produced invalid JSON.',
    });
    expect(callProviderMock).toHaveBeenCalledTimes(2);
  });

  it('chains a two-stage task, feeding stage 1\'s validated output into stage 2 as input', async () => {
    callProviderMock.mockResolvedValueOnce(success('{"step":1}')).mockResolvedValueOnce(success('final text'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage({ name: 'FIRST', outputFormat: 'json' }), textStage({ name: 'SECOND', outputFormat: 'text' })],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toMatchObject({
      ok: true,
      result: 'final text',
      stages: [{ stage: 'FIRST' }, { stage: 'SECOND' }],
    });
    // second stage's call receives JSON.stringify of stage one's validated output as the prompt
    expect(callProviderMock.mock.calls[1][1]).toMatchObject({ prompt: JSON.stringify({ step: 1 }) });
  });

  it('stops the whole task at the failing stage and never calls a later stage', async () => {
    callProviderMock.mockRejectedValue(new AiProviderError('error', 'down'));
    const { runRegistryTask } = await import('./taskRunner.ts');
    const secondProviders = vi.fn(() => ['gemini'] as AiProvider[]);
    const task: TaskDefinition = {
      name: 'T',
      stages: [textStage({ name: 'FIRST', providers: () => ['gemini'] }), textStage({ name: 'SECOND', providers: secondProviders })],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toMatchObject({ ok: false, stage: 'FIRST' });
    expect(secondProviders).not.toHaveBeenCalled();
  });

  it("surfaces a stage's providers() throwing (e.g. a misconfigured env override) as a clean stage failure", async () => {
    const { runRegistryTask } = await import('./taskRunner.ts');
    const task: TaskDefinition = {
      name: 'T',
      stages: [
        textStage({
          providers: () => {
            throw new Error('CAMPAIGN_SUMMARY_ANALYZE_ORDER is invalid');
          },
        }),
      ],
      buildInitialInput: (p) => p,
    };
    const result = await runRegistryTask(task, {}, 'en', 'brief', FAKE_ADMIN, 'req-1');
    expect(result).toMatchObject({ ok: false, stage: 'STAGE', kind: 'error', message: 'CAMPAIGN_SUMMARY_ANALYZE_ORDER is invalid' });
    expect(callProviderMock).not.toHaveBeenCalled();
  });
});
