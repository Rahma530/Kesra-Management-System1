import { describe, expect, it } from 'vitest';
import { resolveComparisonPeriods } from '../../lib/reportingEngine';
import {
  buildCampaignSummaryPayload,
  runWorkItemBatches,
  formatPeriodLabel,
  type CampaignSummaryWorkItem,
  type CampaignSummaryGenerationResult,
} from './ComparisonDisplay';
import type { ClientComparisonRecord } from '../../types/database';

// Ported from scripts/checkWorkItemLinksPreserved.ts and scripts/checkReportingPeriodsCompare.ts,
// as part of the project's testing-strategy plan. Both original scripts imported from this same
// ComparisonDisplay.tsx component file, so they're kept together here.

describe('work_item links are stripped before ai-router and reattached unchanged afterward', () => {
  // Point ب's extra requirement: AI Summary must never change a work_item's link. Checks the
  // whole client-side pipeline end to end — buildCampaignSummaryPayload strips `links` before it
  // ever reaches the (here, mocked) ai-router call, and runWorkItemBatches reattaches it
  // afterward by id, unchanged, whether that batch's call succeeds or fails outright.
  const comparison = {
    id: 'cmp-1',
    client_id: 'client-1',
    period_current: '2026-10',
    period_previous: '2026-09',
    metrics_current: { media_buying: { spend: 100, roas: 2, conversions: 10, cpa: 10 } },
    metrics_previous: { media_buying: { spend: 90, roas: 1.8, conversions: 9, cpa: 10 } },
    delta: {},
  } as unknown as ClientComparisonRecord;

  const LINK = 'https://docs.google.com/document/d/abc123/edit';

  const workItems: CampaignSummaryWorkItem[] = [
    { id: 'a', employee: 'Sara', text: 'رفعت سارة الملف للعميل.', links: [LINK] },
    { id: 'b', employee: 'Omar', text: 'نشر عمر المحتوى بدون أي رابط.' },
  ];

  it('buildCampaignSummaryPayload never leaks `links` into the wire payload, for any item', () => {
    const payload = buildCampaignSummaryPayload(comparison, undefined, undefined, workItems);
    const wireItems = payload.work_items as unknown as Record<string, unknown>[];
    expect(wireItems).toHaveLength(2);
    expect(wireItems.some((item) => 'links' in item)).toBe(false);
  });

  it('a successful batch keeps the original link intact even when the model fully rephrases the text', async () => {
    const call = async (batch: CampaignSummaryWorkItem[]): Promise<CampaignSummaryGenerationResult> => ({
      ok: true,
      result: {
        summary: 'ملخص.',
        by_service: [],
        recommendations: [],
        work_items: batch.map((item) => ({ id: item.id, text: `إعادة صياغة كاملة لِـ ${item.id}` })),
      },
    });
    const { items } = await runWorkItemBatches(workItems, call);
    const byId = new Map(items.map((i) => [i.id, i.text]));
    expect(byId.get('a')).toContain(LINK);
    expect(byId.get('a')).not.toBe('رفعت سارة الملف للعميل.');
    expect(byId.get('b')).not.toContain('https://');
  });

  it('a fully-failed batch falls back to the original text with its link intact', async () => {
    const call = async (): Promise<CampaignSummaryGenerationResult> => ({ ok: false, message: 'down' });
    const { items, anyBatchFellBack } = await runWorkItemBatches(workItems, call);
    expect(anyBatchFellBack).toBe(true);
    const byId = new Map(items.map((i) => [i.id, i.text]));
    expect(byId.get('a')).toContain(LINK);
  });
});

describe('resolveComparisonPeriods — weekly rolling 7-day window', () => {
  // Weekly granularity (changed 2026-11-07 per direct owner feedback): a rolling, backward-looking
  // 7-day window that always ENDS on the reference date — never a fixed Saturday-Friday calendar
  // week (the old version could run from today 6 days INTO THE FUTURE whenever today happened to
  // be the week's start day, which is exactly the behavior the owner reported as wrong).
  it('current/previous are the 7 days ending on, and the 7 immediately before, the reference date', () => {
    // 2026-10-18 is a Sunday.
    const { current, previous } = resolveComparisonPeriods('weekly', new Date(2026, 9, 18));
    expect(current.range).toEqual({ start: '2026-10-12', end: '2026-10-18' });
    expect(previous.range).toEqual({ start: '2026-10-05', end: '2026-10-11' });
    expect(current.label).toBe('2026-10-12_2026-10-18');
  });

  it('a reference date on the old fixed week\'s Saturday-start day never runs forward into the future', () => {
    // 2026-10-17 is a Saturday.
    const { current } = resolveComparisonPeriods('weekly', new Date(2026, 9, 17));
    expect(current.range).toEqual({ start: '2026-10-11', end: '2026-10-17' });
  });
});

describe('resolveComparisonPeriods — monthly/quarterly/yearly regression', () => {
  it('monthly resolves current/previous month labels', () => {
    const monthly = resolveComparisonPeriods('monthly', new Date(2026, 9, 18));
    expect(monthly.current.label).toBe('2026-10');
    expect(monthly.previous.label).toBe('2026-09');
  });

  it('quarterly resolves current/previous quarter labels', () => {
    const quarterly = resolveComparisonPeriods('quarterly', new Date(2026, 9, 18));
    expect(quarterly.current.label).toBe('2026-Q4');
    expect(quarterly.previous.label).toBe('2026-Q3');
  });

  it('yearly resolves current/previous year labels', () => {
    const yearly = resolveComparisonPeriods('yearly', new Date(2026, 9, 18));
    expect(yearly.current.label).toBe('2026');
    expect(yearly.previous.label).toBe('2025');
  });
});

describe('formatPeriodLabel', () => {
  it('formats a same-month custom range label', () => {
    expect(formatPeriodLabel('2026-10-01_2026-10-18')).toBe('Oct 1 - Oct 18, 2026');
  });

  it('formats a cross-month custom range label', () => {
    expect(formatPeriodLabel('2026-09-28_2026-10-04')).toBe('Sep 28 - Oct 4, 2026');
  });

  it('formats a cross-year custom range label', () => {
    expect(formatPeriodLabel('2026-12-28_2027-01-03')).toBe('Dec 28, 2026 - Jan 3, 2027');
  });

  it('formats a monthly label', () => {
    expect(formatPeriodLabel('2026-10')).toBe('Oct 2026');
  });

  it('formats a quarterly label', () => {
    expect(formatPeriodLabel('2026-Q4')).toBe('Q4 2026');
  });

  it('leaves a plain yearly label unchanged', () => {
    expect(formatPeriodLabel('2026')).toBe('2026');
  });
});
