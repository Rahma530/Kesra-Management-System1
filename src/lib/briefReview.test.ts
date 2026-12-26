import { describe, expect, it } from 'vitest';
import { briefCompletenessScore, reviewBrief, SHORT_TEXT_MIN_LENGTH, buildBriefsByClientIndex, getClientBriefsFast } from './briefReview';
import { BriefFieldDef, BriefRecord } from '../types/database';

function fieldDef(overrides: Partial<BriefFieldDef> = {}): BriefFieldDef {
  return { key: 'notes', label: 'Notes', type: 'text', ...overrides };
}

function brief(fields: Record<string, unknown>): BriefRecord {
  return { id: 'b1', client_id: 'c1', service_type: 'seo', fields, submitted_by: 'u1', version: 1 } as BriefRecord;
}

describe('reviewBrief', () => {
  it('flags a required field that is empty as missing_required', () => {
    const issues = reviewBrief(brief({}), [], [fieldDef({ required: true })]);
    expect(issues).toEqual([
      { fieldKey: 'notes', fieldLabel: 'Notes', severity: 'missing_required', message: 'Notes is required but not filled in.' },
    ]);
  });

  it('treats an empty array (tag-list) as empty too', () => {
    const issues = reviewBrief(brief({ notes: [] }), [], [fieldDef({ required: true, type: 'tag-list' })]);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('missing_required');
  });

  it('does not flag a non-required empty field', () => {
    expect(reviewBrief(brief({}), [], [fieldDef({ required: false })])).toEqual([]);
  });

  it('flags a filled text field under the short-length threshold as too_short', () => {
    const shortValue = 'a'.repeat(SHORT_TEXT_MIN_LENGTH - 1);
    const issues = reviewBrief(brief({ notes: shortValue }), [], [fieldDef({ type: 'text' })]);
    expect(issues).toEqual([
      { fieldKey: 'notes', fieldLabel: 'Notes', severity: 'too_short', message: 'Notes looks unusually short — consider adding more detail.' },
    ]);
  });

  it('does not flag too_short at exactly the threshold length', () => {
    const exactValue = 'a'.repeat(SHORT_TEXT_MIN_LENGTH);
    expect(reviewBrief(brief({ notes: exactValue }), [], [fieldDef({ type: 'text' })])).toEqual([]);
  });

  it('never applies too_short to a non-text field type (e.g. url or tag-list)', () => {
    expect(reviewBrief(brief({ notes: 'x' }), [], [fieldDef({ type: 'url' })])).toEqual([]);
    expect(reviewBrief(brief({ notes: ['x'] }), [], [fieldDef({ type: 'tag-list' })])).toEqual([]);
  });

  it('a required field that is empty is reported as missing_required, never also as too_short', () => {
    const issues = reviewBrief(brief({}), [], [fieldDef({ required: true, type: 'text' })]);
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('missing_required');
  });

  it('checks every field def independently, collecting multiple issues', () => {
    const issues = reviewBrief(
      brief({ a: '', b: 'short' }),
      [],
      [
        { key: 'a', label: 'A', type: 'text', required: true },
        { key: 'b', label: 'B', type: 'text' },
        { key: 'c', label: 'C', type: 'text' },
      ]
    );
    expect(issues.map((i) => i.fieldKey)).toEqual(['a', 'b']);
  });
});

describe('briefCompletenessScore', () => {
  it('returns 100 when there are no field defs at all', () => {
    expect(briefCompletenessScore(brief({}), [])).toBe(100);
  });

  it('computes the percentage of filled fields, rounded', () => {
    const defs = [fieldDef({ key: 'a' }), fieldDef({ key: 'b' }), fieldDef({ key: 'c' })];
    expect(briefCompletenessScore(brief({ a: 'x', b: '', c: 'y' }), defs)).toBe(67); // 2/3 rounds to 67
  });

  it('counts a too-short-but-non-empty field as filled (score is presence-only)', () => {
    const defs = [fieldDef({ key: 'a' })];
    expect(briefCompletenessScore(brief({ a: 'x' }), defs)).toBe(100);
  });

  it('returns 0 when every field is empty', () => {
    const defs = [fieldDef({ key: 'a' }), fieldDef({ key: 'b' })];
    expect(briefCompletenessScore(brief({}), defs)).toBe(0);
  });
});

function briefFor(clientId: string, serviceType: BriefRecord['service_type'], version = 1): BriefRecord {
  return { id: `${clientId}-${serviceType}`, client_id: clientId, service_type: serviceType, fields: {}, submitted_by: 'u1', version } as BriefRecord;
}

describe('buildBriefsByClientIndex / getClientBriefsFast', () => {
  it('groups briefs by client_id so each client only gets its own briefs back', () => {
    const briefs = [
      briefFor('c1', 'seo'),
      briefFor('c1', 'social_media'),
      briefFor('c2', 'seo'),
    ];
    const index = buildBriefsByClientIndex(briefs);
    expect(getClientBriefsFast('c1', index)).toEqual([briefFor('c1', 'seo'), briefFor('c1', 'social_media')]);
    expect(getClientBriefsFast('c2', index)).toEqual([briefFor('c2', 'seo')]);
  });

  it('returns an empty array (not undefined) for a client with no briefs at all', () => {
    const index = buildBriefsByClientIndex([briefFor('c1', 'seo')]);
    expect(getClientBriefsFast('does-not-exist', index)).toEqual([]);
  });

  it('matches what a plain briefs.filter((b) => b.client_id === clientId) scan would return, for every client', () => {
    const briefs = [
      briefFor('c1', 'seo'),
      briefFor('c2', 'social_media'),
      briefFor('c1', 'graphic_design'),
      briefFor('c3', 'seo'),
    ];
    const index = buildBriefsByClientIndex(briefs);
    for (const clientId of ['c1', 'c2', 'c3', 'c4']) {
      expect(getClientBriefsFast(clientId, index)).toEqual(briefs.filter((b) => b.client_id === clientId));
    }
  });
});
