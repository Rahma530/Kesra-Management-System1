import { describe, expect, it } from 'vitest';
import {
  ALL_SERVICES_TOKENS,
  CREATIVE_TOKEN,
  DEFAULT_ALL_SERVICES_SELECTION,
  allServicesFilterValue,
} from './reportServiceFilter';

// Ported from scripts/checkReportServiceFilter.ts, as part of the project's testing-strategy
// plan. Covers the client-side half of the report service-bucket filter (the server rules live
// in supabase/migrations/20261127000000_report_service_bucket_filter.sql): "All Services" never
// includes creative by default, the stored string is canonical (fixed order, no duplicates) so
// the same selection always matches the same saved report, an empty selection never produces a
// value (null means "every bucket" server-side), and the Creative view sends the creative bucket
// alone.

describe('DEFAULT_ALL_SERVICES_SELECTION', () => {
  it('excludes creative by default', () => {
    expect(DEFAULT_ALL_SERVICES_SELECTION.includes(CREATIVE_TOKEN as never)).toBe(false);
  });

  it.each(['media_buying', 'social_media', 'seo'] as const)('includes %s', (core) => {
    expect(DEFAULT_ALL_SERVICES_SELECTION.includes(core)).toBe(true);
  });

  it('stores as every non-creative bucket, in order', () => {
    expect(allServicesFilterValue(DEFAULT_ALL_SERVICES_SELECTION)).toBe(ALL_SERVICES_TOKENS.join(','));
  });
});

describe('allServicesFilterValue — canonical ordering', () => {
  it('orders media_buying before seo regardless of click order', () => {
    expect(allServicesFilterValue(['seo', 'media_buying'])).toBe('media_buying,seo');
  });

  it('orders canonically and drops duplicates', () => {
    expect(allServicesFilterValue(['other', 'seo', 'seo'])).toBe('seo,other');
  });

  it('yields null for an empty selection (the UI must prevent sending one)', () => {
    expect(allServicesFilterValue([])).toBeNull();
  });
});

describe('CREATIVE_TOKEN', () => {
  it('is the literal "creative" token the Creative view sends alone', () => {
    expect(CREATIVE_TOKEN).toBe('creative');
  });
});
