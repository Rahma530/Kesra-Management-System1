import { describe, expect, it } from 'vitest';
import { classifyWorkLogService } from './workLogServiceClassification';
import { OTHER_SERVICE_BUCKET_LABEL, parseReportContentIntoParagraphs, REPORT_SECTION_HEADINGS } from './pdfExport';

// Ported from scripts/checkReportPdfServiceGrouping.ts, as part of the project's
// testing-strategy plan. Covers classifyWorkLogService (role-to-service mapping, with the shared
// graphic_designer/video_editor creative pool routed to the dedicated 'creative' bucket and
// everything else falling back to null rather than a guessed service) and
// parseReportContentIntoParagraphs (the PDF-by-service parser: plain single-paragraph sections,
// per-service splitting with dividers on every paragraph but the first in the document, and safe
// fallback — whole-document or scoped to one section — when the generated shape doesn't match).

describe('classifyWorkLogService', () => {
  it.each([
    ['seo_team_lead', 'seo'],
    ['seo_agent', 'seo'],
    ['store_manager', 'seo'],
    ['seo_content_agent', 'seo'],
    ['seo_backlink_agent', 'seo'],
    ['media_buying_team_lead', 'media_buying'],
    ['media_buying_agent', 'media_buying'],
    ['social_media_team_lead', 'social_media'],
    ['social_media_agent', 'social_media'],
    ['ui_ux_designer', 'interface'],
    ['programming_agent', 'creation'],
  ] as const)('classifies %s as %s', (role, service) => {
    expect(classifyWorkLogService(role)).toBe(service);
  });

  it.each(['graphic_designer', 'video_editor'])('classifies %s into the dedicated creative bucket', (role) => {
    expect(classifyWorkLogService(role)).toBe('creative');
  });

  it.each(['am_team_lead', 'am_agent', 'sales', 'executive', 'head_of_technical', 'ai_engineer', 'marketing_manager', 'some_custom_role', undefined])(
    'never guesses %s into a service (no dedicated role, or an unregistered custom role)',
    (role) => {
      expect(classifyWorkLogService(role)).toBeNull();
    }
  );
});

describe('parseReportContentIntoParagraphs', () => {
  it('a report with no service sub-headings parses into one plain, non-divided paragraph per section', () => {
    const text = [
      `${REPORT_SECTION_HEADINGS.workLogs}\nSara: posted 3 stories`,
      `${REPORT_SECTION_HEADINGS.creatorContext}\nFocus on delivery this week.`,
    ].join('\n\n');
    const paragraphs = parseReportContentIntoParagraphs(text);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].heading).toBe(REPORT_SECTION_HEADINGS.workLogs);
    expect(paragraphs[0].divider).toBeFalsy();
    expect(paragraphs[1].heading).toBe(REPORT_SECTION_HEADINGS.creatorContext);
  });

  it('splits per-service sub-headings into one paragraph each, dividers on every one but the first in the document', () => {
    const text = [
      `${REPORT_SECTION_HEADINGS.workLogs}\nMedia Buying\nOmar: launched 2 campaigns\n\nSocial Media\nSara: posted 3 stories\n\n${OTHER_SERVICE_BUCKET_LABEL}\nNoor: reviewed brand assets`,
      `${REPORT_SECTION_HEADINGS.creatorContext}\nFocus on delivery this week.`,
    ].join('\n\n');
    const paragraphs = parseReportContentIntoParagraphs(text);
    expect(paragraphs).toHaveLength(4);
    const [mediaBuying, socialMedia, other, context] = paragraphs;
    expect(mediaBuying.heading).toBe('Media Buying');
    expect(mediaBuying.divider).toBeFalsy();
    expect(socialMedia.heading).toBe('Social Media');
    expect(socialMedia.divider).toBeTruthy();
    expect(other.heading).toBe(OTHER_SERVICE_BUCKET_LABEL);
    expect(other.divider).toBeTruthy();
    expect(context.heading).toBe(REPORT_SECTION_HEADINGS.creatorContext);
    expect(context.body).toContain('Focus on delivery');
  });

  it('degrades a non-matching top-level shape to a single untouched "Final Report" paragraph, never throws', () => {
    const degenerateCases = [
      'Just some free-form prose the user typed over everything, no headings at all.',
      `Some Renamed Heading\nOmar: did some work\n\n${REPORT_SECTION_HEADINGS.creatorContext}\nNotes.`,
      '',
    ];
    degenerateCases.forEach((text) => {
      const paragraphs = parseReportContentIntoParagraphs(text);
      expect(paragraphs).toHaveLength(1);
      expect(paragraphs[0].heading).toBe('Final Report');
      expect(paragraphs[0].body).toBe(text);
    });
  });

  it('scopes the fallback to just the work-logs section when only its own sub-headings are off', () => {
    const text = [
      `${REPORT_SECTION_HEADINGS.workLogs}\nA Renamed Service\nOmar: did some work\n\nSocial Media\nSara: posted a story`,
      `${REPORT_SECTION_HEADINGS.creatorContext}\nNotes.`,
    ].join('\n\n');
    const paragraphs = parseReportContentIntoParagraphs(text);
    expect(paragraphs).toHaveLength(2);
    const [workLogs, context] = paragraphs;
    expect(workLogs.heading).toBe(REPORT_SECTION_HEADINGS.workLogs);
    expect(workLogs.divider).toBeFalsy();
    expect(workLogs.body).toContain('A Renamed Service');
    expect(workLogs.body).toContain('Social Media');
    expect(context.heading).toBe(REPORT_SECTION_HEADINGS.creatorContext);
  });
});
