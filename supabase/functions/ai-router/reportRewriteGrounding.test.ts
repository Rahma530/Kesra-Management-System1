import { describe, expect, it } from 'vitest';
import { buildSavedReportFacts } from './reportRewriteGrounding';

// Ports scripts/checkReportRewriteGrounding.ts to a real vitest test, as part of the project-wide
// migration of the manual scripts/check*.ts convention onto an automated, CI-enforceable test
// runner (see src/lib/renewalTeamSizes.test.ts for the first module ported this way). Also widens
// coverage beyond what the original script asserted — the original only checked the two
// source_kind branches end-to-end and three rejection cases; this adds the individual building
// blocks of the `task` fact string (evidence_dates fallback/filtering, missing title/work_kind/
// status defaults) and the per-fact 1000-char cap, none of which the original script exercised.

describe('buildSavedReportFacts', () => {
  it('converts a task source into a fact string carrying its own source_date and inferred fields', () => {
    const facts = buildSavedReportFacts([
      {
        source_kind: 'task',
        source_date: '2026-10-13',
        snapshot: {
          title: 'Launch reel',
          work_kind: 'video',
          status: 'completed',
          evidence_dates: ['2026-10-12'],
        },
      },
    ]);
    expect(facts).toEqual([
      '2026-10-13: task evidence — Launch reel; inferred kind: video; status: completed; linked work-log dates: 2026-10-12',
    ]);
  });

  it('converts a daily_log source into a bare fact string with no leading source_date', () => {
    const facts = buildSavedReportFacts([
      { source_kind: 'daily_log', source_date: '2026-10-12', snapshot: { summary_text: 'Completed 12 deliverables' } },
    ]);
    expect(facts).toEqual(['Completed 12 deliverables']);
  });

  it('converts an extra_note source the same way as daily_log, reading note_text instead of summary_text', () => {
    const facts = buildSavedReportFacts([
      { source_kind: 'extra_note', source_date: '2026-10-12', snapshot: { note_text: 'Client asked for a recap' } },
    ]);
    expect(facts).toEqual(['Client asked for a recap']);
  });

  it('falls back to the row source_date when a task snapshot has no evidence_dates array', () => {
    const facts = buildSavedReportFacts([
      { source_kind: 'task', source_date: '2026-10-13', snapshot: { title: 'Launch reel' } },
    ]);
    expect(facts[0]).toContain('linked work-log dates: 2026-10-13');
  });

  it('filters non-string entries out of evidence_dates instead of throwing', () => {
    const facts = buildSavedReportFacts([
      {
        source_kind: 'task',
        source_date: '2026-10-13',
        snapshot: { title: 'Launch reel', evidence_dates: ['2026-10-12', 42, null, '2026-10-14'] },
      },
    ]);
    expect(facts[0]).toContain('linked work-log dates: 2026-10-12, 2026-10-14');
  });

  it('defaults missing task title/work_kind/status to empty/unclassified instead of throwing', () => {
    const facts = buildSavedReportFacts([{ source_kind: 'task', source_date: '2026-10-13', snapshot: {} }]);
    expect(facts[0]).toBe('2026-10-13: task evidence — ; inferred kind: unclassified; status: ; linked work-log dates: 2026-10-13');
  });

  it('defaults a daily_log/extra_note with neither summary_text nor note_text to an empty string', () => {
    const facts = buildSavedReportFacts([{ source_kind: 'daily_log', source_date: '2026-10-12', snapshot: {} }]);
    expect(facts).toEqual(['']);
  });

  it('rejects an unsupported source_kind', () => {
    expect(() =>
      buildSavedReportFacts([{ source_kind: 'unknown', source_date: '2026-10-12', snapshot: {} }])
    ).toThrow('A saved report source kind is unsupported.');
  });

  it('rejects a null, non-object, or array snapshot', () => {
    expect(() =>
      buildSavedReportFacts([{ source_kind: 'daily_log', source_date: '2026-10-12', snapshot: null }])
    ).toThrow('A saved report source snapshot is invalid.');
    expect(() =>
      buildSavedReportFacts([{ source_kind: 'daily_log', source_date: '2026-10-12', snapshot: 'x' }])
    ).toThrow('A saved report source snapshot is invalid.');
    expect(() =>
      buildSavedReportFacts([{ source_kind: 'daily_log', source_date: '2026-10-12', snapshot: [] }])
    ).toThrow('A saved report source snapshot is invalid.');
  });

  it('rejects more than 200 saved sources in one call', () => {
    const tooMany = Array.from({ length: 201 }, () => ({
      source_kind: 'daily_log',
      source_date: '2026-10-12',
      snapshot: { summary_text: 'x' },
    }));
    expect(() => buildSavedReportFacts(tooMany)).toThrow(
      'The report has too many saved sources for one rewrite request.'
    );
  });

  it('accepts exactly 200 saved sources (the boundary itself is not rejected)', () => {
    const exactlyAtLimit = Array.from({ length: 200 }, () => ({
      source_kind: 'daily_log',
      source_date: '2026-10-12',
      snapshot: { summary_text: 'x' },
    }));
    expect(buildSavedReportFacts(exactlyAtLimit)).toHaveLength(200);
  });

  it('rejects a single fact string over 1000 characters', () => {
    const tooLong = 'x'.repeat(1001);
    expect(() =>
      buildSavedReportFacts([{ source_kind: 'daily_log', source_date: '2026-10-12', snapshot: { summary_text: tooLong } }])
    ).toThrow('A saved report source is too large for one rewrite request.');
  });

  it('accepts a fact string of exactly 1000 characters (the boundary itself is not rejected)', () => {
    const atLimit = 'x'.repeat(1000);
    expect(
      buildSavedReportFacts([{ source_kind: 'daily_log', source_date: '2026-10-12', snapshot: { summary_text: atLimit } }])
    ).toEqual([atLimit]);
  });
});
