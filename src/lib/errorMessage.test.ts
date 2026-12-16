import { describe, expect, it } from 'vitest';
import { getErrorMessage } from './errorMessage';

// New tests: errorMessage.ts was at 40% coverage (just the `instanceof Error` happy path). The
// whole point of this helper (see its own header comment, 2026-12-12 owner report) is the second
// branch: a real Supabase/Postgrest failure is a plain object with a string .message, not a real
// Error, so `err instanceof Error` is false for it — that branch was the actual untested part.

describe('getErrorMessage', () => {
  it('returns a real Error instance\'s own message', () => {
    expect(getErrorMessage(new Error('boom'), 'fallback')).toBe('boom');
  });

  it('returns a Postgrest-style error object\'s .message even though it is not an Error instance', () => {
    const postgrestError = { message: 'The new renewal value cannot be lower than the current value.', details: '', hint: '', code: '23514' };
    expect(getErrorMessage(postgrestError, 'fallback')).toBe('The new renewal value cannot be lower than the current value.');
  });

  it('falls back when the object has no usable .message', () => {
    expect(getErrorMessage({ code: '500' }, 'fallback')).toBe('fallback');
    expect(getErrorMessage({ message: 123 }, 'fallback')).toBe('fallback');
    expect(getErrorMessage({ message: '   ' }, 'fallback')).toBe('fallback');
  });

  it('falls back for null, undefined, and primitive errors', () => {
    expect(getErrorMessage(null, 'fallback')).toBe('fallback');
    expect(getErrorMessage(undefined, 'fallback')).toBe('fallback');
    expect(getErrorMessage('a plain string', 'fallback')).toBe('fallback');
  });

  it('falls back for a real Error with an empty message', () => {
    expect(getErrorMessage(new Error(''), 'fallback')).toBe('fallback');
  });
});
