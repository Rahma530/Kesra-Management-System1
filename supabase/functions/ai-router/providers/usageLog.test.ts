import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordUsage } from './usageLog.ts';

// New tests (Phase 3 of the coverage roadmap): usageLog.ts was at 0% coverage. Same fake-admin-client
// approach as cooldown.test.ts.

function fakeAdmin(insertResult: { error: unknown } = { error: null }) {
  const insert = vi.fn().mockResolvedValue(insertResult);
  const from = vi.fn().mockReturnValue({ insert });
  return { from, _spies: { from, insert } };
}

describe('recordUsage', () => {
  const originalConsoleError = console.error;
  beforeEach(() => {
    console.error = vi.fn();
  });
  afterEach(() => {
    console.error = originalConsoleError;
  });

  it('inserts a row into ai_usage with every field defaulted sensibly', async () => {
    const admin = fakeAdmin();
    await recordUsage(admin as never, { provider: 'gemini', task: 'CAMPAIGN_SUMMARY', ok: true, requestId: 'req-1' });
    expect(admin._spies.from).toHaveBeenCalledWith('ai_usage');
    expect(admin._spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'gemini',
        model: null,
        task: 'CAMPAIGN_SUMMARY',
        stage: null,
        ok: true,
        kind: null,
        reason: null,
        limit_source: null,
        request_id: 'req-1',
      })
    );
  });

  it('passes through every optional field when provided', async () => {
    const admin = fakeAdmin();
    await recordUsage(admin as never, {
      provider: 'groq',
      model: 'llama-test',
      task: 'REPORT_REWRITE',
      stage: 'analyze',
      ok: false,
      kind: 'rate_limit',
      reason: 'rpd',
      limitSource: 'upstream_provider_shared_pool',
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      thoughtsTokens: 5,
      requestId: 'req-2',
    });
    expect(admin._spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'groq',
        model: 'llama-test',
        task: 'REPORT_REWRITE',
        stage: 'analyze',
        ok: false,
        kind: 'rate_limit',
        reason: 'rpd',
        limit_source: 'upstream_provider_shared_pool',
        input_tokens: 10,
        output_tokens: 20,
        total_tokens: 30,
        thoughts_tokens: 5,
        request_id: 'req-2',
      })
    );
  });

  it('never throws when the insert itself fails (logs instead)', async () => {
    const admin = fakeAdmin({ error: { message: 'write failed' } });
    await expect(
      recordUsage(admin as never, { provider: 'gemini', task: 'CAMPAIGN_SUMMARY', ok: true, requestId: null })
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  it('never throws even if the admin client itself throws synchronously', async () => {
    const admin = { from: vi.fn().mockImplementation(() => { throw new Error('boom'); }) };
    await expect(
      recordUsage(admin as never, { provider: 'gemini', task: 'CAMPAIGN_SUMMARY', ok: true, requestId: null })
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
