import { describe, expect, it } from 'vitest';
import { DATE_RANGE_PRESET_OPTIONS, defaultDateRangeFilterState, resolveDateRangeFilter } from './dateRangePresets';

// New tests (Phase 2 of the coverage roadmap, continued): dateRangePresets.ts was still at 0%
// coverage. It is a pure date-math module (no network/in-memory-state dependency), so the whole
// file is testable directly. Every reference date below is constructed with the local Date
// constructor (not an ISO string) so the test is immune to the runner's timezone, matching the
// module's own "browser's local calendar day" contract.

describe('DATE_RANGE_PRESET_OPTIONS', () => {
  it('lists every preset key exactly once, in the UI order', () => {
    const values = DATE_RANGE_PRESET_OPTIONS.map((o) => o.value);
    expect(values).toEqual(['today', 'yesterday', 'last7', 'last30', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'custom']);
  });
});

describe('defaultDateRangeFilterState', () => {
  it('defaults to "thisMonth" with customStart/customEnd both pinned to today', () => {
    const today = new Date(2026, 11, 16); // 2026-12-16 (Wed)
    const state = defaultDateRangeFilterState(today);
    expect(state).toEqual({ preset: 'thisMonth', customStart: '2026-12-16', customEnd: '2026-12-16' });
  });
});

describe('resolveDateRangeFilter', () => {
  const today = new Date(2026, 11, 16); // 2026-12-16 (Wednesday)

  it('today: a single-day range on the reference date', () => {
    expect(resolveDateRangeFilter({ preset: 'today', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-12-16',
      end: '2026-12-16',
    });
  });

  it('yesterday: a single-day range one day before', () => {
    expect(resolveDateRangeFilter({ preset: 'yesterday', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-12-15',
      end: '2026-12-15',
    });
  });

  it('last7: the 7-day span ending on (and including) today', () => {
    expect(resolveDateRangeFilter({ preset: 'last7', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-12-10',
      end: '2026-12-16',
    });
  });

  it('last30: the 30-day span ending on (and including) today', () => {
    expect(resolveDateRangeFilter({ preset: 'last30', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-11-17',
      end: '2026-12-16',
    });
  });

  it('thisWeek: Saturday-to-Friday span containing today, Friday included', () => {
    // 2026-12-16 is a Wednesday; the containing Sat-Fri week is 2026-12-12 .. 2026-12-18.
    expect(resolveDateRangeFilter({ preset: 'thisWeek', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-12-12',
      end: '2026-12-18',
    });
  });

  it('thisWeek: a Saturday reference date is its own week start (0 days since Saturday)', () => {
    const saturday = new Date(2026, 11, 12);
    expect(resolveDateRangeFilter({ preset: 'thisWeek', customStart: '', customEnd: '' }, saturday)).toEqual({
      start: '2026-12-12',
      end: '2026-12-18',
    });
  });

  it('lastWeek: the previous Sat-Fri span, 7 days before thisWeek', () => {
    expect(resolveDateRangeFilter({ preset: 'lastWeek', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-12-05',
      end: '2026-12-11',
    });
  });

  it('thisMonth: the full calendar month containing today, regardless of today\'s day-of-month', () => {
    expect(resolveDateRangeFilter({ preset: 'thisMonth', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
    });
  });

  it('lastMonth: the full previous calendar month', () => {
    expect(resolveDateRangeFilter({ preset: 'lastMonth', customStart: '', customEnd: '' }, today)).toEqual({
      start: '2026-11-01',
      end: '2026-11-30',
    });
  });

  it('lastMonth: wraps the year correctly when today is in January', () => {
    const january = new Date(2027, 0, 15);
    expect(resolveDateRangeFilter({ preset: 'lastMonth', customStart: '', customEnd: '' }, january)).toEqual({
      start: '2026-12-01',
      end: '2026-12-31',
    });
  });

  it('thisMonth: February of a leap year resolves to the 29th, not the 28th', () => {
    const leapFeb = new Date(2028, 1, 10);
    expect(resolveDateRangeFilter({ preset: 'thisMonth', customStart: '', customEnd: '' }, leapFeb)).toEqual({
      start: '2028-02-01',
      end: '2028-02-29',
    });
  });

  it('custom: passes the caller-supplied customStart/customEnd through unchanged', () => {
    expect(
      resolveDateRangeFilter({ preset: 'custom', customStart: '2026-01-05', customEnd: '2026-03-20' }, today)
    ).toEqual({ start: '2026-01-05', end: '2026-03-20' });
  });

  it('falls back to the custom-range behavior for an unrecognized preset value (default branch)', () => {
    expect(
      resolveDateRangeFilter(
        { preset: 'not_a_real_preset' as never, customStart: '2026-02-01', customEnd: '2026-02-10' },
        today
      )
    ).toEqual({ start: '2026-02-01', end: '2026-02-10' });
  });
});
