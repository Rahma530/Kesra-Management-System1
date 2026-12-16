import { describe, expect, it } from 'vitest';
import {
  formatLocalCalendarDate,
  isDateInReportPeriod,
  isReportWorkDate,
  localWeekMonday,
  resolveReportPeriod,
  resolveReportWorkWeek,
} from './reportPeriods';
import { dedupeReportSourceReferences } from './reportContracts';

// Ported from scripts/checkReportPeriods.ts, as part of the project's testing-strategy plan
// (migrating the manual scripts/check*.ts convention onto a real, CI-enforceable test runner).
// Covers reportPeriods.ts's date-window math: weekly/custom report periods must be UTC-safe
// (never shift a local calendar day across the UTC boundary), half-open (end-exclusive) so
// adjacent periods never double-count or drop a boundary day, and exclude Friday from the
// Saturday-Thursday work week. Also covers reportContracts.ts's dedupeReportSourceReferences,
// kept in the same file as the original script kept them together.

describe('formatLocalCalendarDate / localWeekMonday — timezone safety', () => {
  it('a Cairo-local midnight does not shift to the prior UTC day', () => {
    const original = process.env.TZ;
    process.env.TZ = 'Africa/Cairo';
    try {
      expect(formatLocalCalendarDate(new Date('2026-10-12T00:05:00+03:00'))).toBe('2026-10-12');
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it('a Cairo Wednesday resolves to its Cairo Monday', () => {
    const original = process.env.TZ;
    process.env.TZ = 'Africa/Cairo';
    try {
      expect(localWeekMonday(new Date('2026-10-14T00:05:00+03:00'))).toBe('2026-10-12');
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it('a negative-UTC-offset Sunday still resolves to the correct local Monday', () => {
    const original = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      expect(localWeekMonday(new Date('2026-10-18T23:55:00-07:00'))).toBe('2026-10-12');
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});

describe('resolveReportWorkWeek / isDateInReportPeriod — Saturday-Thursday work week', () => {
  const week = resolveReportWorkWeek('2026-10-13');

  it('a Tuesday resolves to its Saturday-starting week', () => {
    expect(week).toEqual({ startInclusive: '2026-10-10', endExclusive: '2026-10-17' });
  });

  it('Saturday is the first day of its own week', () => {
    expect(resolveReportWorkWeek('2026-10-10')).toEqual(week);
  });

  it('Friday still resolves to the same calendar week it closes', () => {
    expect(resolveReportWorkWeek('2026-10-16')).toEqual(week);
  });

  it('includes Saturday (the first day) in the period', () => {
    expect(isDateInReportPeriod('2026-10-10', week)).toBe(true);
  });

  it('includes Thursday (the last day) in the period', () => {
    expect(isDateInReportPeriod('2026-10-15', week)).toBe(true);
  });

  it('excludes Friday from the period', () => {
    expect(isDateInReportPeriod('2026-10-16', week)).toBe(false);
  });

  it('excludes the next Saturday — it belongs to the following week, not this one', () => {
    expect(isDateInReportPeriod('2026-10-17', week)).toBe(false);
  });

  it('Friday itself is never a report work date', () => {
    expect(isReportWorkDate('2026-10-16')).toBe(false);
  });
});

describe('resolveReportPeriod — half-open custom periods', () => {
  it('uses a half-open end across a month boundary', () => {
    expect(resolveReportPeriod('2026-01-30', '2026-02-02')).toEqual({
      startInclusive: '2026-01-30',
      endExclusive: '2026-02-03',
    });
  });

  it('rolls over a year boundary correctly', () => {
    expect(resolveReportPeriod('2026-12-31', '2026-12-31')).toEqual({
      startInclusive: '2026-12-31',
      endExclusive: '2027-01-01',
    });
  });

  it('handles a leap day correctly', () => {
    expect(resolveReportPeriod('2028-02-29', '2028-02-29')).toEqual({
      startInclusive: '2028-02-29',
      endExclusive: '2028-03-01',
    });
  });

  it('rejects an invalid date on a non-leap year', () => {
    expect(() => resolveReportPeriod('2025-02-29', '2025-03-01')).toThrow();
  });

  it('rejects a reversed period (end before start)', () => {
    expect(() => resolveReportPeriod('2026-02-02', '2026-02-01')).toThrow();
  });
});

describe('isDateInReportPeriod — adjacent-period boundary never double-counted or dropped', () => {
  const prior = { startInclusive: '2025-12-27', endExclusive: '2026-01-03' };
  const next = { startInclusive: '2026-01-03', endExclusive: '2026-01-10' };

  it('the boundary date is absent from the prior (closing) period', () => {
    expect(isDateInReportPeriod('2026-01-03', prior)).toBe(false);
  });

  it('the boundary date belongs to the next (opening) period', () => {
    expect(isDateInReportPeriod('2026-01-03', next)).toBe(true);
  });
});

describe('dedupeReportSourceReferences', () => {
  it('dedupes using both source kind and id together, not either alone', () => {
    expect(
      dedupeReportSourceReferences([
        { sourceKind: 'daily_log', sourceId: 'same-id' },
        { sourceKind: 'daily_log', sourceId: 'same-id' },
        { sourceKind: 'extra_note', sourceId: 'same-id' },
      ])
    ).toEqual([
      { sourceKind: 'daily_log', sourceId: 'same-id' },
      { sourceKind: 'extra_note', sourceId: 'same-id' },
    ]);
  });
});
