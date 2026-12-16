import { describe, expect, it } from 'vitest';
import {
  compareByClientStatus,
  compareClientsForPortfolio,
  formatClientLifecycleDuration,
  formatClientRelationshipDuration,
  isCurrentlyActiveClient,
  isExternalClient,
  isInhouseClient,
  isInhouseTask,
  isPausedClient,
  isRenewalApproaching,
  isWoundDownClient,
} from './clientStatus';
import type { ClientLifecyclePeriodRecord, ClientRecord, ClientStatus } from '../types/database';

// New tests (Phase 2 of the coverage roadmap) for clientStatus.ts — previously almost entirely
// untested despite being the single source of truth for client-status display and every
// status-derived business rule in the app (replacing what used to be two independently-maintained
// copies). The duration-formatting functions get the heaviest coverage since they're the most
// intricate pure logic in the file (calendar-month arithmetic, lifecycle-period consistency
// checks) and the easiest to silently regress.

const client = (overrides: Partial<ClientRecord>): ClientRecord =>
  ({ id: 'c', name: 'Client', status: 'active' as ClientStatus, is_inhouse: false, sort_order: null, ...overrides }) as ClientRecord;

describe('status predicates', () => {
  it('isCurrentlyActiveClient is true for active and renewal, false otherwise', () => {
    expect(isCurrentlyActiveClient(client({ status: 'active' }))).toBe(true);
    expect(isCurrentlyActiveClient(client({ status: 'renewal' }))).toBe(true);
    expect(isCurrentlyActiveClient(client({ status: 'onboarding' }))).toBe(false);
    expect(isCurrentlyActiveClient(client({ status: 'paused' }))).toBe(false);
    expect(isCurrentlyActiveClient(client({ status: 'closed' }))).toBe(false);
  });

  it('isPausedClient only true for paused', () => {
    expect(isPausedClient(client({ status: 'paused' }))).toBe(true);
    expect(isPausedClient(client({ status: 'active' }))).toBe(false);
  });

  it('isWoundDownClient is true for paused or closed only', () => {
    expect(isWoundDownClient(client({ status: 'paused' }))).toBe(true);
    expect(isWoundDownClient(client({ status: 'closed' }))).toBe(true);
    expect(isWoundDownClient(client({ status: 'active' }))).toBe(false);
  });

  it('isExternalClient/isInhouseClient are exact complements', () => {
    const inhouse = client({ is_inhouse: true });
    const external = client({ is_inhouse: false });
    expect(isExternalClient(inhouse)).toBe(false);
    expect(isInhouseClient(inhouse)).toBe(true);
    expect(isExternalClient(external)).toBe(true);
    expect(isInhouseClient(external)).toBe(false);
  });
});

describe('isInhouseTask', () => {
  const clients = [client({ id: 'kesraa', is_inhouse: true }), client({ id: 'external', is_inhouse: false })];

  it('true for a task whose client is flagged is_inhouse, regardless of team', () => {
    expect(isInhouseTask({ client_id: 'kesraa', team: 'SEO' }, clients)).toBe(true);
  });

  it('false for a task belonging to a normal (non-inhouse) client', () => {
    expect(isInhouseTask({ client_id: 'external', team: 'Creative & Design' }, clients)).toBe(false);
  });

  it('false for a task with no client_id at all', () => {
    expect(isInhouseTask({ client_id: null, team: 'SEO' }, clients)).toBe(false);
  });

  it('false when the client_id does not match any known client', () => {
    expect(isInhouseTask({ client_id: 'unknown', team: 'SEO' }, clients)).toBe(false);
  });
});

describe('isRenewalApproaching', () => {
  it('true for a renewal date within the next 7 days', () => {
    const soon = new Date();
    soon.setDate(soon.getDate() + 3);
    expect(isRenewalApproaching(client({ renewal_date: soon.toISOString() }))).toBe(true);
  });

  it('false for a renewal date more than 7 days out', () => {
    const far = new Date();
    far.setDate(far.getDate() + 30);
    expect(isRenewalApproaching(client({ renewal_date: far.toISOString() }))).toBe(false);
  });

  it('false for a past renewal date', () => {
    const past = new Date();
    past.setDate(past.getDate() - 1);
    expect(isRenewalApproaching(client({ renewal_date: past.toISOString() }))).toBe(false);
  });

  it('false when no renewal_date is set', () => {
    expect(isRenewalApproaching(client({ renewal_date: null }))).toBe(false);
  });

  it('false for a closed client even with a renewal date in the window', () => {
    const soon = new Date();
    soon.setDate(soon.getDate() + 3);
    expect(isRenewalApproaching(client({ status: 'closed', renewal_date: soon.toISOString() }))).toBe(false);
  });

  it('respects a custom window size', () => {
    const in20Days = new Date();
    in20Days.setDate(in20Days.getDate() + 20);
    expect(isRenewalApproaching(client({ renewal_date: in20Days.toISOString() }), 30)).toBe(true);
  });
});

describe('compareByClientStatus', () => {
  it('sorts onboarding, active, renewal, paused, closed in that order', () => {
    const statuses: ClientStatus[] = ['closed', 'renewal', 'onboarding', 'paused', 'active'];
    const sorted = statuses.map((status) => client({ status })).sort(compareByClientStatus).map((c) => c.status);
    expect(sorted).toEqual(['onboarding', 'active', 'renewal', 'paused', 'closed']);
  });

  it('sorts an unrecognized status value last, deterministically', () => {
    const sorted = [client({ status: 'closed' }), client({ status: 'bogus' as ClientStatus }), client({ status: 'active' })]
      .sort(compareByClientStatus)
      .map((c) => c.status);
    expect(sorted).toEqual(['active', 'closed', 'bogus']);
  });
});

describe('compareClientsForPortfolio', () => {
  it('sorts manually-positioned clients (sort_order set) by sort_order, as a contiguous block', () => {
    const a = client({ id: 'a', sort_order: 2, status: 'closed' });
    const b = client({ id: 'b', sort_order: 1, status: 'active' });
    const sorted = [a, b].sort(compareClientsForPortfolio).map((c) => c.id);
    expect(sorted).toEqual(['b', 'a']);
  });

  it('every manually-positioned client sorts strictly before every not-yet-positioned one', () => {
    const positioned = client({ id: 'positioned', sort_order: 99, status: 'closed' });
    const unpositioned = client({ id: 'unpositioned', sort_order: null, status: 'onboarding' });
    const sorted = [unpositioned, positioned].sort(compareClientsForPortfolio).map((c) => c.id);
    expect(sorted).toEqual(['positioned', 'unpositioned']);
  });

  it('falls back to compareByClientStatus among not-yet-positioned clients', () => {
    const sorted = [client({ id: 'closed', status: 'closed', sort_order: null }), client({ id: 'active', status: 'active', sort_order: null })]
      .sort(compareClientsForPortfolio)
      .map((c) => c.id);
    expect(sorted).toEqual(['active', 'closed']);
  });
});

describe('formatClientRelationshipDuration', () => {
  it('returns "Unknown" when churnedAt is missing', () => {
    expect(formatClientRelationshipDuration('2026-01-01', null)).toBe('Unknown');
  });

  it('returns a "Start Date not set" message when startDate is missing but churnedAt is present', () => {
    expect(formatClientRelationshipDuration(null, '2026-06-01')).toBe('Unavailable — Start Date not set');
  });

  it('formats an exact whole-year span', () => {
    expect(formatClientRelationshipDuration('2025-01-01', '2026-01-01')).toBe('1 year');
  });

  it('formats a mixed years/months/days span', () => {
    expect(formatClientRelationshipDuration('2025-01-15', '2026-03-20')).toBe('1 year, 2 months, 5 days');
  });

  it('formats a sub-month span in days only', () => {
    expect(formatClientRelationshipDuration('2026-01-01', '2026-01-10')).toBe('9 days');
  });

  it('returns "0 days" for the same start and end date', () => {
    expect(formatClientRelationshipDuration('2026-01-01', '2026-01-01')).toBe('0 days');
  });

  it('returns "Unknown" when the end date precedes the start date', () => {
    expect(formatClientRelationshipDuration('2026-06-01', '2026-01-01')).toBe('Unknown');
  });

  it('returns "Unknown" for an unparseable date', () => {
    expect(formatClientRelationshipDuration('not-a-date', '2026-01-01')).toBe('Unknown');
  });

  it('rejects an invalid calendar date like Feb 30', () => {
    expect(formatClientRelationshipDuration('2026-02-30', '2026-03-01')).toBe('Unknown');
  });
});

describe('formatClientLifecycleDuration — no lifecycle periods (legacy fallback)', () => {
  it('sums start_date to today for a non-closed client', () => {
    const result = formatClientLifecycleDuration(client({ start_date: '2026-01-01' }), [], '2026-01-10');
    expect(result).toBe('9 days');
  });

  it('uses churned_at as the end date for a closed client', () => {
    const result = formatClientLifecycleDuration(client({ status: 'closed', start_date: '2026-01-01', churned_at: '2026-01-10' }), [], '2026-02-01');
    expect(result).toBe('9 days');
  });

  it('returns "Start Date not set" when start_date is missing', () => {
    const result = formatClientLifecycleDuration(client({ start_date: null }), [], '2026-01-10');
    expect(result).toBe('Unavailable — Start Date not set');
  });

  it('returns "Unknown" for a closed client with no churned_at', () => {
    const result = formatClientLifecycleDuration(client({ status: 'closed', start_date: '2026-01-01', churned_at: null }), [], '2026-02-01');
    expect(result).toBe('Unknown');
  });
});

describe('formatClientLifecycleDuration — with lifecycle periods', () => {
  const period = (overrides: Partial<ClientLifecyclePeriodRecord>): ClientLifecyclePeriodRecord =>
    ({ id: 'p', client_id: 'c', started_on: '2026-01-01', ended_on: null, ...overrides }) as ClientLifecyclePeriodRecord;

  it('sums active days across multiple non-overlapping closed periods', () => {
    const periods = [
      period({ id: 'p1', started_on: '2026-01-01', ended_on: '2026-01-11' }), // 10 days
      period({ id: 'p2', started_on: '2026-02-01', ended_on: '2026-02-06' }), // 5 days
    ];
    const result = formatClientLifecycleDuration(client({ status: 'closed' }), periods, '2026-03-01');
    expect(result).toBe('15 days');
  });

  it('treats the one open period as running to "today" for a non-closed client', () => {
    const periods = [period({ started_on: '2026-01-01', ended_on: null })];
    const result = formatClientLifecycleDuration(client({ status: 'active' }), periods, '2026-01-11');
    expect(result).toBe('10 days');
  });

  it('flags inconsistency when there is more than one open period', () => {
    const periods = [period({ id: 'p1', ended_on: null }), period({ id: 'p2', started_on: '2026-02-01', ended_on: null })];
    const result = formatClientLifecycleDuration(client({ status: 'active' }), periods, '2026-03-01');
    expect(result).toBe('Unknown — Lifecycle history is inconsistent');
  });

  it('flags inconsistency when a closed client has any open period', () => {
    const periods = [period({ ended_on: null })];
    const result = formatClientLifecycleDuration(client({ status: 'closed' }), periods, '2026-03-01');
    expect(result).toBe('Unknown — Lifecycle history is inconsistent');
  });

  it('flags inconsistency when a non-closed client has zero open periods', () => {
    const periods = [period({ started_on: '2026-01-01', ended_on: '2026-01-11' })];
    const result = formatClientLifecycleDuration(client({ status: 'active' }), periods, '2026-03-01');
    expect(result).toBe('Unknown — Lifecycle history is inconsistent');
  });

  it('flags inconsistency when two periods overlap', () => {
    const periods = [
      period({ id: 'p1', started_on: '2026-01-01', ended_on: '2026-01-15' }),
      period({ id: 'p2', started_on: '2026-01-10', ended_on: '2026-01-20' }),
    ];
    const result = formatClientLifecycleDuration(client({ status: 'closed' }), periods, '2026-03-01');
    expect(result).toBe('Unknown — Lifecycle history is inconsistent');
  });

  it('flags inconsistency when a period starts in the future relative to "today"', () => {
    const periods = [period({ started_on: '2026-05-01', ended_on: null })];
    const result = formatClientLifecycleDuration(client({ status: 'active' }), periods, '2026-01-01');
    expect(result).toBe('Unknown — Lifecycle history is inconsistent');
  });

  it('returns "Unknown" when "today" itself is unparseable', () => {
    const result = formatClientLifecycleDuration(client({ status: 'active' }), [period({})], 'not-a-date');
    expect(result).toBe('Unknown');
  });
});
