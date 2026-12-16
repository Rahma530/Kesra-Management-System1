import { describe, expect, it } from 'vitest';
import { CLIENT_COMPANY_OPTIONS, getClientCompany, getClientCompanyLabel } from './clientCompany';

// New tests (Phase 2 of the coverage roadmap, continued): clientCompany.ts's pure logic, split out
// from scripts/checkClientCompanyGrouping.ts (which also checked component/migration source text —
// see src/__source-checks__/clientCompanyGrouping.test.ts for that half).

describe('CLIENT_COMPANY_OPTIONS', () => {
  it('lists exactly the 3 known companies, each with a human label', () => {
    expect(CLIENT_COMPANY_OPTIONS.map((o) => o.value).sort()).toEqual(['fast_growth', 'kesra', 'top_rate']);
  });
});

describe('getClientCompanyLabel', () => {
  it('returns the human label for a known id', () => {
    expect(getClientCompanyLabel('kesra')).toBe('Kesra');
    expect(getClientCompanyLabel('fast_growth')).toBe('Fast Growth');
    expect(getClientCompanyLabel('top_rate')).toBe('Top Rate');
  });

  it('returns "Unassigned" for null/undefined/empty', () => {
    expect(getClientCompanyLabel(null)).toBe('Unassigned');
    expect(getClientCompanyLabel(undefined)).toBe('Unassigned');
    expect(getClientCompanyLabel('')).toBe('Unassigned');
  });

  it('falls back to the raw stored value for an id not in CLIENT_COMPANY_OPTIONS (never hides it)', () => {
    expect(getClientCompanyLabel('some_retired_company')).toBe('some_retired_company');
  });
});

describe('getClientCompany', () => {
  it('returns the stored company id', () => {
    expect(getClientCompany({ company: 'kesra' })).toBe('kesra');
  });

  it('returns null for a missing/null company', () => {
    expect(getClientCompany({ company: null })).toBeNull();
    expect(getClientCompany({ company: undefined })).toBeNull();
  });
});
