import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkCooldowns, computeCooldownDurationMs, cooldownId, recordCooldown } from './cooldown.ts';

// New tests (Phase 3 of the coverage roadmap): cooldown.ts was at 0% coverage. cooldownId/
// computeCooldownDurationMs are pure. checkCooldowns/recordCooldown take the Supabase admin
// client as a parameter (never construct one internally), so a minimal fake chainable client — the
// same shape the real supabase-js query builder exposes for the handful of methods these two
// functions actually call — stands in for a real database, same spirit as a mocked fetch above.

function fakeAdmin(overrides: { selectResult?: { data: unknown; error: unknown }; upsertResult?: { error: unknown } } = {}) {
  const selectResult = overrides.selectResult ?? { data: [], error: null };
  const upsertResult = overrides.upsertResult ?? { error: null };
  const upsert = vi.fn().mockResolvedValue(upsertResult);
  const gt = vi.fn().mockResolvedValue(selectResult);
  const inFn = vi.fn().mockReturnValue({ gt });
  const select = vi.fn().mockReturnValue({ in: inFn });
  const from = vi.fn().mockReturnValue({ select, upsert });
  return { from, _spies: { from, select, inFn, gt, upsert } };
}

describe('cooldownId', () => {
  it('joins provider and model with a colon', () => {
    expect(cooldownId({ provider: 'groq', model: 'llama-test' })).toBe('groq:llama-test');
  });
});

describe('computeCooldownDurationMs', () => {
  it('uses a flat 60s cooldown for gemini/openrouter (no provider-reported reset window)', () => {
    expect(computeCooldownDurationMs({ provider: 'gemini', model: 'g' })).toBe(60000);
    expect(computeCooldownDurationMs({ provider: 'openrouter', model: 'o' })).toBe(60000);
  });

  it('uses a flat 60s cooldown for Groq with no reason, or reason "rpm"/"unknown"', () => {
    expect(computeCooldownDurationMs({ provider: 'groq', model: 'g' })).toBe(60000);
    expect(computeCooldownDurationMs({ provider: 'groq', model: 'g', reason: 'rpm' })).toBe(60000);
    expect(computeCooldownDurationMs({ provider: 'groq', model: 'g', reason: 'unknown' })).toBe(60000);
  });

  it('parses Groq\'s "tpm" resetTokens duration string ("2m59.56s")', () => {
    const ms = computeCooldownDurationMs({
      provider: 'groq',
      model: 'g',
      reason: 'tpm',
      rateLimitHeaders: { resetTokens: '2m59.56s' },
    });
    expect(ms).toBe(Math.round((2 * 60 + 59.56) * 1000));
  });

  it('parses an hours+minutes duration string ("14h12m") with no seconds component', () => {
    const ms = computeCooldownDurationMs({
      provider: 'groq',
      model: 'g',
      reason: 'tpm',
      rateLimitHeaders: { resetTokens: '14h12m' },
    });
    expect(ms).toBe((14 * 3600 + 12 * 60) * 1000);
  });

  it('parses Groq\'s "rpd" resetRequests duration string', () => {
    const ms = computeCooldownDurationMs({
      provider: 'groq',
      model: 'g',
      reason: 'rpd',
      rateLimitHeaders: { resetRequests: '5m' },
    });
    expect(ms).toBe(5 * 60 * 1000);
  });

  it('falls back to a flat 60s for "tpm" when resetTokens is missing/unparsable', () => {
    expect(computeCooldownDurationMs({ provider: 'groq', model: 'g', reason: 'tpm' })).toBe(60000);
    expect(
      computeCooldownDurationMs({ provider: 'groq', model: 'g', reason: 'tpm', rateLimitHeaders: { resetTokens: 'not-a-duration' } })
    ).toBe(60000);
  });

  it('falls back to msUntilUtcMidnight for "rpd" when resetRequests is missing/unparsable', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T10:00:00.000Z'));
    const expected = Date.UTC(2026, 11, 17, 0, 0, 0) - Date.now();
    expect(computeCooldownDurationMs({ provider: 'groq', model: 'g', reason: 'rpd' })).toBe(expected);
    vi.useRealTimers();
  });
});

describe('checkCooldowns', () => {
  it('returns an empty set for an empty id list without querying the database', async () => {
    const admin = fakeAdmin();
    const result = await checkCooldowns(admin as never, []);
    expect(result).toEqual(new Set());
    expect(admin._spies.from).not.toHaveBeenCalled();
  });

  it('returns the set of ids currently in cooldown', async () => {
    const admin = fakeAdmin({ selectResult: { data: [{ id: 'groq:llama' }], error: null } });
    const result = await checkCooldowns(admin as never, ['groq:llama', 'gemini:g']);
    expect(result).toEqual(new Set(['groq:llama']));
  });

  it('fails open (returns an empty set) on a query error, never throwing', async () => {
    const admin = fakeAdmin({ selectResult: { data: null, error: { message: 'db down' } } });
    const result = await checkCooldowns(admin as never, ['groq:llama']);
    expect(result).toEqual(new Set());
  });
});

describe('recordCooldown', () => {
  const originalConsoleError = console.error;
  beforeEach(() => {
    console.error = vi.fn();
  });
  afterEach(() => {
    console.error = originalConsoleError;
  });

  it('upserts a cooldown row keyed by provider:model', async () => {
    const admin = fakeAdmin();
    await recordCooldown(admin as never, { provider: 'groq', model: 'llama-test', reason: 'rpd' });
    expect(admin._spies.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'groq:llama-test', provider: 'groq', model: 'llama-test', reason: 'rpd' })
    );
  });

  it('never throws when the upsert itself fails (logs instead)', async () => {
    const admin = fakeAdmin({ upsertResult: { error: { message: 'write failed' } } });
    await expect(recordCooldown(admin as never, { provider: 'gemini', model: 'g' })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });

  it('never throws even if the admin client itself throws synchronously', async () => {
    const admin = { from: vi.fn().mockImplementation(() => { throw new Error('boom'); }) };
    await expect(recordCooldown(admin as never, { provider: 'gemini', model: 'g' })).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});
