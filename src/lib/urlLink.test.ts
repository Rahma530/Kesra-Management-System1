import { describe, expect, it } from 'vitest';
import { toUrlHref } from './urlLink';

describe('toUrlHref', () => {
  it('uses a value that already carries a scheme as-is', () => {
    expect(toUrlHref('https://example.com/page')).toBe('https://example.com/page');
    expect(toUrlHref('http://example.com')).toBe('http://example.com');
  });

  it('prepends https:// to a bare domain-shaped value', () => {
    expect(toUrlHref('google.com')).toBe('https://google.com');
    expect(toUrlHref('  example.com  ')).toBe('https://example.com');
  });

  it('is case-insensitive about an existing scheme', () => {
    expect(toUrlHref('HTTPS://EXAMPLE.COM')).toBe('HTTPS://EXAMPLE.COM');
  });

  it('returns null for an empty or whitespace-only value', () => {
    expect(toUrlHref('')).toBeNull();
    expect(toUrlHref('   ')).toBeNull();
  });

  it('returns null for a value containing whitespace (not a real URL)', () => {
    expect(toUrlHref('not a url at all')).toBeNull();
  });
});
