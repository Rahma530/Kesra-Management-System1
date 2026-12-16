import { describe, expect, it } from 'vitest';
import type { ClientComparisonRecord } from '../types/database';
import { REPORT_SECTION_HEADINGS } from './pdfExport';
import { buildIndividualReportHtml, buildUnifiedReportHtml, buildReportHtmlAuto } from './reportHtmlExport';
import { serializeStructuredReportText, parseStructuredReportText, STRUCTURED_REPORT_HEADINGS } from './structuredReportText';
import { TOP_RATE_BRAND, FAST_GROWTH_BRAND, resolveReportBrand } from './reportBranding';

// Ported from scripts/checkReportHtmlExport.ts, as part of the project's testing-strategy plan.
// Static shape checks for the HTML report format (reportHtmlExport.ts): proves the generated
// markup has the right shape (brand tokens present, every recognized section heading survives
// into the output), not full visual/runtime behavior (no browser here to actually render the
// page). resolveEmbeddableImages' own fetch() calls below point at an unreachable test host on
// purpose — they fail and are caught internally (see embeddableImages.ts), exactly like a real
// failed attachment fetch, so this stays deterministic and offline-safe.

const BRAND_PURPLE_HEX = '#7b2ff7';

describe('buildIndividualReportHtml', () => {
  it('renders every known section from a saved content_text, with the brand palette applied', async () => {
    const contentText = [
      `${REPORT_SECTION_HEADINGS.workLogs}\nSara: رفعت التصميم https://example-storage.test/task-attachments/abc/photo.jpg`,
      `${REPORT_SECTION_HEADINGS.creativeSummary}\nDesign tasks evidenced by linked work logs: 3 (confirmed completed in period: 1)`,
      `${REPORT_SECTION_HEADINGS.taskLedger}\nFix homepage banner — design (content-inferred); confirmed completed in period; linked log dates: 2026-10-10, 2026-10-12`,
      `${REPORT_SECTION_HEADINGS.employeeContext}\n2026-10-11 — Took a half day for a doctor's appointment.`,
      `${REPORT_SECTION_HEADINGS.creatorContext}\nFocus on delivery speed this period.`,
    ].join('\n\n');

    const html = await buildIndividualReportHtml({ title: 'Employee Report', subtitle: 'Sara — 2026-10-10 to 2026-10-21', contentText });

    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain(BRAND_PURPLE_HEX);
    // workLogs is the one exception: it's an internal parsing marker never meant for the report's
    // reader (same as it already never showed for a client-scope report's per-service
    // sub-headings), so it's checked separately below as explicitly ABSENT.
    Object.entries(REPORT_SECTION_HEADINGS).forEach(([key, heading]) => {
      if (key === 'workLogs') return;
      expect(html).toContain(heading);
    });
    expect(html).not.toContain(REPORT_SECTION_HEADINGS.workLogs);
    expect(html).toContain('رفعت التصميم');
    expect(html).toContain('Fix homepage banner');
  });
});

describe('buildUnifiedReportHtml', () => {
  it('renders metrics cards and narrative/recommendations from a ClientComparisonRecord', async () => {
    const comparison: ClientComparisonRecord = {
      id: 'cmp-test',
      client_id: 'client-test',
      agent_id: null,
      row_kind: 'comparison',
      period_current: '2026-10',
      period_previous: '2026-09',
      metrics_current: { media_buying: { spend: 5000, roas: 3.5, conversions: 120, cpa: 41.6 } },
      metrics_previous: { media_buying: { spend: 4000, roas: 3.1, conversions: 100, cpa: 40 } },
      delta: { media_buying: { spend: 25, roas: 12.9, conversions: 20, cpa: 4 } },
      ai_recommendations_text: null,
    };

    const html = await buildUnifiedReportHtml({
      title: 'Unified Client Report',
      subtitle: '2026-10 vs 2026-09',
      narrative: 'Media buying performance improved this period.',
      recommendations: ['Scale the top-performing campaign.'],
      comparison,
    });

    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain(BRAND_PURPLE_HEX);
    expect(html).toContain('Media Buying');
    expect(html).toContain('Scale the top-performing campaign.');
  });
});

// serializeStructuredReportText/parseStructuredReportText (structuredReportText.ts) must round-trip
// the AI task's JSON shape through the plain report-text format used to save it as a draft — and
// buildReportHtmlAuto (ReportDraftWorkspace.tsx's only HTML export entry point) must correctly
// detect, from content_text alone, which of the two shapes a saved report is in, with no AI call.
describe('structured report text — round-trip and auto-detect', () => {
  const structured = {
    executive_summary: {
      paragraph: 'Social media activity grew this period.',
      kpis: [{ label: 'Stories posted', value: '12', note: 'Reached 4500 accounts' }],
      caveat: '',
    },
    sections: [
      { heading: 'Social Media', blocks: [{ title: 'Stories', body: ['Posted 12 stories.', 'Scheduled 3 posts for next week.'] }] },
    ],
    work_by_date: [{ date: '2026-10-10', summary: 'Posted stories and scheduled content.' }],
    upcoming_work: [{ title: 'Next campaign', body: ['Prepare assets for the November push.'] }],
  };

  it('serializes starting with the Executive Summary heading and a formatted KPI line', () => {
    const text = serializeStructuredReportText(structured);
    expect(text.startsWith(STRUCTURED_REPORT_HEADINGS.executiveSummary)).toBe(true);
    expect(text).toContain('KPI: Stories posted — 12 (Reached 4500 accounts)');
  });

  it('round-trips through parseStructuredReportText without losing or corrupting data', () => {
    const text = serializeStructuredReportText(structured);
    const parsedBack = parseStructuredReportText(text);
    expect(parsedBack).not.toBeNull();
    expect(parsedBack!.executive_summary.kpis).toHaveLength(1);
    expect(parsedBack!.executive_summary.kpis[0].value).toBe('12');
    expect(parsedBack!.sections).toHaveLength(1);
    expect(parsedBack!.sections[0].heading).toBe('Social Media');
    // A block's body is an array of separate points (each its own "- " line in the saved text) —
    // the two-item fixture must round-trip as two distinct items, not get merged back into one.
    const roundTrippedBody = parsedBack!.sections[0].blocks[0]?.body;
    expect(roundTrippedBody).toHaveLength(2);
    expect(roundTrippedBody?.[1]).toBe('Scheduled 3 posts for next week.');
    expect(parsedBack!.work_by_date).toHaveLength(1);
    expect(parsedBack!.work_by_date[0].date).toBe('2026-10-10');
    expect(parsedBack!.upcoming_work).toHaveLength(1);
    expect(parsedBack!.upcoming_work[0].title).toBe('Next campaign');
  });

  it('never misdetects an old-shape report content_text as the new structured shape', () => {
    expect(parseStructuredReportText(`${REPORT_SECTION_HEADINGS.workLogs}\nSara: did some work.`)).toBeNull();
  });

  it('buildReportHtmlAuto renders the structured shape via the rich template, with multi-item bodies as a <ul>', async () => {
    const text = serializeStructuredReportText(structured);
    const autoStructuredHtml = await buildReportHtmlAuto({ title: 'Natural Glow', eyebrow: 'Weekly Report', contentText: text });
    expect(autoStructuredHtml).toContain('Posted 12 stories.');
    expect(autoStructuredHtml).toContain('Next campaign');
    // A 2+ item body renders as a real <ul> of stacked bullets, not one run-on paragraph (each
    // item goes through renderBodyItemHtml, which wraps its plain text in its own <p>).
    expect(autoStructuredHtml).toContain('<ul><li><p>Posted 12 stories.</p></li><li><p>Scheduled 3 posts for next week.</p></li></ul>');
  });

  it('buildReportHtmlAuto falls back to the original template for an old-shape report', async () => {
    const oldShapeText = `${REPORT_SECTION_HEADINGS.workLogs}\nSara: did some work.`;
    const autoOldHtml = await buildReportHtmlAuto({ title: 'Sara', eyebrow: 'Weekly Report', contentText: oldShapeText });
    expect(autoOldHtml).toContain('did some work.');
  });
});

// A live bug surfaced a real gap: a structured-report body point carrying raw attachment links (a
// work-log line listing several product-page URLs together, say) used to render as unbroken,
// unclickable escaped text — this function never called extractLinks/resolveEmbeddableImages the
// way buildIndividualReportHtml already does. Each link must now get its own clickable line
// (resolveEmbeddableImages' own fetch() points at an unreachable test host on purpose — it fails
// and falls back to a plain "View attachment" link, exactly like the individual-report case above).
describe('structured report body points — raw attachment links render clickable', () => {
  it('pulls links out of the body point text and renders each as its own clickable line', async () => {
    const structured = {
      executive_summary: { paragraph: 'Content work continued this period.', kpis: [], caveat: '' },
      sections: [
        {
          heading: 'SEO',
          blocks: [
            {
              title: 'Content',
              body: ['كتابة محتوى جديد لـ 4 منتجات مع الروابط https://wajaha4perfumes.test/a https://wajaha4perfumes.test/b'],
            },
          ],
        },
      ],
      work_by_date: [],
      upcoming_work: [],
    };
    const text = serializeStructuredReportText(structured);
    const html = await buildReportHtmlAuto({ title: 'Wajaha', eyebrow: 'Weekly Report', contentText: text });

    expect(html).toContain('كتابة محتوى جديد لـ 4 منتجات مع الروابط');
    // Two raw URLs must become two separate clickable lines, never left as unbroken inline text.
    const viewAttachmentCount = (html.match(/View attachment<\/a>/g) || []).length;
    expect(viewAttachmentCount).toBe(2);
    expect(html).toContain('href="https://wajaha4perfumes.test/a"');
    expect(html).toContain('href="https://wajaha4perfumes.test/b"');
    expect(html).not.toContain('https://wajaha4perfumes.test/a https://wajaha4perfumes.test/b');
  }, 15000);
});

// Owner's direct request, 2026-11-07: a report about a client belonging to one of the agency's
// sibling companies must carry THAT company's own colors and name, never Kesra's —
// resolveReportBrand (reportBranding.ts) is how every HTML export call site gets there. Checks
// every report shape this file builds (plain individual, unified) picks up the resolved brand's
// own palette hex and footer/eyebrow text, and never leaks the Kesra identity (purple hex, "KESRA
// Management System") when a non-Kesra brand was explicitly requested — and that omitting `brand`
// entirely (resolveReportBrand(undefined), the employee-scope-report case) still falls back to
// the exact original Kesra identity, unchanged.
describe('company branding — resolveReportBrand and HTML export brand leakage', () => {
  it('omitting `brand` still renders the default Kesra purple palette and footer text', async () => {
    const contentText = `${REPORT_SECTION_HEADINGS.workLogs}\nAhmed: Launched a new product page.`;
    const defaultHtml = await buildIndividualReportHtml({ title: 'Some Client', contentText });
    expect(defaultHtml).toContain(BRAND_PURPLE_HEX);
    expect(defaultHtml).toContain('KESRA Management System');
  });

  it('Top Rate brand carries its own navy accent and name, with no Kesra leakage', async () => {
    const contentText = `${REPORT_SECTION_HEADINGS.workLogs}\nAhmed: Launched a new product page.`;
    const topRateBrand = resolveReportBrand('top_rate');
    expect(topRateBrand).toBe(TOP_RATE_BRAND);
    const topRateHtml = await buildIndividualReportHtml({ title: 'Some Client', contentText, brand: topRateBrand });
    expect(topRateHtml).toContain(TOP_RATE_BRAND.palette.accentDeep);
    expect(topRateHtml).toContain('Top Rate Marketing Agency');
    expect(topRateHtml).not.toContain(BRAND_PURPLE_HEX);
    expect(topRateHtml).not.toContain('KESRA Management System');
  });

  it('Fast Growth brand carries its own orange/yellow accents and name, with no Kesra leakage', async () => {
    const fastGrowthBrand = resolveReportBrand('fast_growth');
    expect(fastGrowthBrand).toBe(FAST_GROWTH_BRAND);
    const comparison: ClientComparisonRecord = {
      id: 'cmp-brand-test',
      client_id: 'client-brand-test',
      agent_id: null,
      row_kind: 'comparison',
      period_current: '2026-10',
      period_previous: '2026-09',
      metrics_current: { media_buying: { spend: 5000, roas: 3.5, conversions: 120, cpa: 41.6 } },
      metrics_previous: { media_buying: { spend: 4000, roas: 3.1, conversions: 100, cpa: 40 } },
      delta: { media_buying: { spend: 25, roas: 12.9, conversions: 20, cpa: 4 } },
      ai_recommendations_text: null,
    };
    const fastGrowthHtml = await buildUnifiedReportHtml({
      title: 'Unified Client Report',
      subtitle: '2026-10',
      narrative: 'Spend grew this period.',
      recommendations: [],
      comparison,
      brand: fastGrowthBrand,
    });
    expect(fastGrowthHtml).toContain(FAST_GROWTH_BRAND.palette.accent);
    expect(fastGrowthHtml).toContain(FAST_GROWTH_BRAND.palette.accentLight);
    expect(fastGrowthHtml).toContain('Fast Growth');
    expect(fastGrowthHtml).not.toContain(BRAND_PURPLE_HEX);
    expect(fastGrowthHtml).not.toContain('KESRA Management System');
  });

  it('resolveReportBrand(undefined/null/unrecognized) always falls back to the fixed Kesra identity', () => {
    expect(resolveReportBrand(undefined).id).toBe('kesra');
    expect(resolveReportBrand(null).id).toBe('kesra');
    expect(resolveReportBrand('not-a-real-company').id).toBe('kesra');
  });
});
