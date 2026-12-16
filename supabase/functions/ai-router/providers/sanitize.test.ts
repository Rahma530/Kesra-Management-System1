import { describe, expect, it } from 'vitest';
import { sanitizeProviderErrorBody } from './sanitize.ts';

// New tests (Phase 3 of the coverage roadmap): sanitize.ts was at 0% coverage. Pure string
// redaction, no Deno/network dependency.

describe('sanitizeProviderErrorBody', () => {
  it('redacts every occurrence of a secret 8+ characters long', () => {
    expect(sanitizeProviderErrorBody('Invalid key: sk-abc12345, retry with sk-abc12345', ['sk-abc12345'])).toBe(
      'Invalid key: [redacted], retry with [redacted]'
    );
  });

  it('redacts multiple distinct secrets', () => {
    expect(sanitizeProviderErrorBody('key1=aaaaaaaa key2=bbbbbbbb', ['aaaaaaaa', 'bbbbbbbb'])).toBe('key1=[redacted] key2=[redacted]');
  });

  it('never redacts a secret shorter than 8 characters (avoids over-redacting incidental text)', () => {
    expect(sanitizeProviderErrorBody('error code abc123', ['abc123'])).toBe('error code abc123');
  });

  it('skips an undefined/empty secret without throwing', () => {
    expect(sanitizeProviderErrorBody('plain text', [undefined, ''])).toBe('plain text');
  });

  it('returns the text unchanged when no secret appears in it', () => {
    expect(sanitizeProviderErrorBody('a totally unrelated error message', ['sk-abc12345'])).toBe('a totally unrelated error message');
  });
});
