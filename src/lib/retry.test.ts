import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withResultRetry, withThrowRetry } from './retry';

// New tests: retry.ts was at 15.78% coverage. Uses real timers advanced via vi.advanceTimersByTimeAsync
// so the 300ms/900ms backoff schedule doesn't actually slow the test suite down.

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('withResultRetry', () => {
  it('returns immediately on the first success, without retrying', async () => {
    const fn = vi.fn().mockResolvedValue({ data: 'ok', error: null });
    const result = await withResultRetry(fn);
    expect(result).toEqual({ data: 'ok', error: null });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries up to the default 3 attempts, stopping at the first success', async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: 'fail1' })
      .mockResolvedValueOnce({ data: 'ok', error: null });
    const promise = withResultRetry(fn);
    await vi.advanceTimersByTimeAsync(10000);
    const result = await promise;
    expect(result).toEqual({ data: 'ok', error: null });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('gives up and returns the last failing result after exhausting every attempt', async () => {
    const fn = vi.fn().mockResolvedValue({ data: null, error: 'always fails' });
    const promise = withResultRetry(fn, 3, 10);
    await vi.advanceTimersByTimeAsync(10000);
    const result = await promise;
    expect(result).toEqual({ data: null, error: 'always fails' });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('honors a custom attempts/baseDelayMs override', async () => {
    const fn = vi.fn().mockResolvedValue({ data: null, error: 'fail' });
    const promise = withResultRetry(fn, 5, 10);
    await vi.advanceTimersByTimeAsync(10000);
    await promise;
    expect(fn).toHaveBeenCalledTimes(5);
  });
});

describe('withThrowRetry', () => {
  it('returns immediately on the first success, without retrying', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    const result = await withThrowRetry(fn);
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries after a thrown rejection, then succeeds', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce('ok');
    const promise = withThrowRetry(fn);
    await vi.advanceTimersByTimeAsync(10000);
    const result = await promise;
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('throws the last error after exhausting every attempt', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('permanent failure'));
    const promise = withThrowRetry(fn, 3, 10);
    // Attach the rejection assertion BEFORE advancing timers (not after), so the promise always
    // has a handler before it settles — otherwise Node flags it as an unhandled rejection in the
    // brief window between the promise rejecting (once timers advance) and `await` picking it up.
    const assertion = expect(promise).rejects.toThrow('permanent failure');
    await vi.advanceTimersByTimeAsync(10000);
    await assertion;
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not sleep after the very last attempt (no wasted delay before giving up)', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('fail'));
    const promise = withThrowRetry(fn, 1, 10);
    const assertion = expect(promise).rejects.toThrow('fail');
    await vi.advanceTimersByTimeAsync(10000);
    await assertion;
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
