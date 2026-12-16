import { describe, expect, it } from 'vitest';
import { validateStructuredClientReportPayload, TASK_REGISTRY } from './taskRegistry';

// Ported from scripts/checkStructuredClientReportTask.ts, as part of the project's
// testing-strategy plan. Exercises the STRUCTURED_CLIENT_REPORT task's payload validation and
// output grounding through the registry's own buildInitialInput + stage[0].validateOutput,
// imported together, since validateStructuredClientReportOutput's stageInput argument must be the
// exact shape buildInitialInput produces, not a hand-built stand-in.

const validateOutput = TASK_REGISTRY.STRUCTURED_CLIENT_REPORT.stages[0].validateOutput!;

const input = validateStructuredClientReportPayload({
  client_name: 'Natural Glow',
  period_label: 'From 2026-10-01 To 2026-10-31',
  sections: [
    { heading: 'Social Media', body: 'Posted 12 stories reaching 4500 accounts. Scheduled 3 posts for next week.' },
    { heading: 'SEO', body: 'Completed 5 on-page audits. 2 tasks still pending review.' },
  ],
});

describe('STRUCTURED_CLIENT_REPORT — validateOutput', () => {
  it('accepts a well-formed, fully-grounded output (every number already present in the input)', () => {
    const modelOutput = {
      subtitle: 'Social Media and SEO activity for October',
      executive_summary: {
        paragraph: 'The team posted 12 stories reaching 4500 accounts and completed 5 SEO audits.',
        kpis: [{ label: 'Stories posted', value: '12', note: 'Reached 4500 accounts' }],
        caveat: '',
      },
      sections: [
        { heading: 'Social Media', blocks: [{ title: 'Stories', body: ['Posted 12 stories reaching 4500 accounts.'] }, { title: 'Scheduling', body: ['Scheduled 3 posts for next week.'] }] },
        { heading: 'SEO', blocks: [{ title: 'Audits', body: ['Completed 5 on-page audits.', '2 tasks still pending review.'] }] },
      ],
      work_by_date: [],
      upcoming_work: [{ title: 'Scheduled posts', body: ['3 posts are scheduled for next week.'] }],
    };
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    // body is an ARRAY of separate points (each renders as its own line/bullet instead of a
    // joined run-on string) — confirm the multi-item block round-trips as two items.
    const seoBlock = (validation as { ok: true; value: any }).value.sections[1].blocks[0];
    expect(seoBlock.body).toEqual(['Completed 5 on-page audits.', '2 tasks still pending review.']);
  });

  it('strips markdown syntax and emoji anywhere in the output, never shown to the client verbatim', () => {
    // A live bug surfaced a markdown table's "|---|---|" separator row and inline "**bold**"
    // rendering as literal garbled characters, since the app's renderer never interprets markdown.
    const modelOutput = {
      subtitle: 'Social Media and SEO activity for October 🚀',
      executive_summary: {
        paragraph: 'The team posted **12 stories** reaching 4500 accounts.',
        kpis: [{ label: 'Stories posted ✅', value: '12', note: 'Reached 4500 accounts' }],
        caveat: '',
      },
      sections: [
        {
          heading: 'Social Media',
          blocks: [{ title: '### Stories', body: ['Posted 12 stories.', '| --- | --- |', '- Scheduled 3 posts for next week.'] }],
        },
        { heading: 'SEO', blocks: [{ title: 'Audits', body: ['Completed 5 on-page audits.'] }] },
      ],
      work_by_date: [],
      upcoming_work: [],
    };
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
    const value = (validation as { ok: true; value: any }).value;
    expect(value.subtitle).not.toContain('🚀');
    expect(value.executive_summary.paragraph).not.toContain('**');
    expect(value.executive_summary.kpis[0].label).not.toContain('✅');
    const storiesBlock = value.sections[0].blocks[0];
    expect(storiesBlock.title.startsWith('#')).toBe(false);
    expect(storiesBlock.body.some((item: string) => item.includes('|') || item.startsWith('-'))).toBe(false);
  });

  it('rejects a fabricated number not present anywhere in the input (grounding check)', () => {
    const modelOutput = {
      subtitle: 'Social Media and SEO activity for October',
      executive_summary: { paragraph: 'The team posted 12 stories reaching 9999 accounts.', kpis: [], caveat: '' },
      sections: [
        { heading: 'Social Media', blocks: [{ title: 'Stories', body: ['Posted 12 stories.'] }] },
        { heading: 'SEO', blocks: [{ title: 'Audits', body: ['Completed 5 on-page audits.'] }] },
      ],
      work_by_date: [],
      upcoming_work: [],
    };
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(false);
  });

  it('accepts dropping an input section entirely — shape + grounding only, not completeness (documented current behavior)', () => {
    // Not explicitly length-checked against the input section count by
    // validateStructuredClientReportOutput itself — this case documents that today's behavior is
    // "accepted" so a future tightening is a deliberate choice, not an accidental regression.
    const modelOutput = {
      subtitle: 'Social Media activity for October',
      executive_summary: { paragraph: 'The team posted 12 stories.', kpis: [], caveat: '' },
      sections: [
        { heading: 'Social Media', blocks: [{ title: 'Stories', body: ['Posted 12 stories reaching 4500 accounts.'] }] },
      ],
      work_by_date: [],
      upcoming_work: [],
    };
    const validation = validateOutput(modelOutput, 'brief', input);
    expect(validation.ok).toBe(true);
  });
});

describe('validateStructuredClientReportPayload', () => {
  it('rejects a payload with an unsupported field', () => {
    expect(() =>
      validateStructuredClientReportPayload({
        client_name: 'X',
        period_label: 'Y',
        sections: [{ heading: 'A', body: 'B' }],
        extra_field: 'nope',
      } as never)
    ).toThrow();
  });
});
