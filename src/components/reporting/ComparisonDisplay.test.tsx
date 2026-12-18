// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  formatMetricValue,
  formatPeriodLabel,
  describeComparisonScope,
  canBuildCampaignSummaryPayload,
  buildCampaignSummaryPayload,
  buildWorkItemBatches,
  runWorkItemBatches,
  WORK_ITEM_BATCH_SIZE,
  FiledReportsList,
  CampaignSummaryWorkItem,
  CampaignSummaryGenerationResult,
} from './ComparisonDisplay';
import type { ClientComparisonRecord, ClientRecord, ReportRecord, UserRecord } from '../../types/database';

// New test file: reporting/ComparisonDisplay.tsx (1154 lines) had no test at all. This batch
// covers its exported pure logic — formatMetricValue/formatPeriodLabel/describeComparisonScope,
// the CAMPAIGN_SUMMARY payload builder (canBuildCampaignSummaryPayload/buildCampaignSummaryPayload),
// and the work-item batching/retry logic (buildWorkItemBatches/runWorkItemBatches) — plus the
// FiledReportsList component. The heavier UI pieces (ComparisonCard, UnifiedReportPanel,
// DirectAiSummaryPanel — PDF export, AI-summary request flows) are left for a later batch.

function comparison(overrides: Partial<ClientComparisonRecord> = {}): ClientComparisonRecord {
  return {
    id: 'cmp1',
    client_id: 'c1',
    agent_id: null,
    covered_client_ids: null,
    row_kind: 'comparison',
    period_current: '2026-11',
    period_previous: '2026-10',
    metrics_current: {},
    metrics_previous: {},
    delta: {},
    ...overrides,
  } as ClientComparisonRecord;
}

describe('formatMetricValue', () => {
  it('shows N/A for null/undefined and formats a plain number with its unit', () => {
    expect(formatMetricValue(null, ' SAR')).toBe('N/A');
    expect(formatMetricValue(undefined, ' SAR')).toBe('N/A');
    expect(formatMetricValue(1200, ' SAR')).toBe('1,200 SAR');
  });

  it('rounds a fractional value to 2 decimal places', () => {
    expect(formatMetricValue(3.14159, 'x')).toBe('3.14x');
    expect(formatMetricValue(2, 'x')).toBe('2x');
  });
});

describe('formatPeriodLabel', () => {
  it('formats a custom date-range label, same year', () => {
    expect(formatPeriodLabel('2026-10-01_2026-10-18')).toBe('Oct 1 - Oct 18, 2026');
  });

  it('formats a custom date-range label spanning two years', () => {
    expect(formatPeriodLabel('2026-12-20_2027-01-05')).toBe('Dec 20, 2026 - Jan 5, 2027');
  });

  it('formats monthly and quarterly labels', () => {
    expect(formatPeriodLabel('2026-03')).toBe('Mar 2026');
    expect(formatPeriodLabel('2026-Q1')).toBe('Q1 2026');
  });

  it('returns a yearly (or otherwise unrecognized) label unchanged', () => {
    expect(formatPeriodLabel('2026')).toBe('2026');
  });
});

describe('describeComparisonScope', () => {
  const clients = [{ id: 'c1', name: 'Natural Glow' } as ClientRecord];
  const users = [{ id: 'u1', name: 'Mona Tarek' } as UserRecord];

  it('names the client for a client-scoped comparison', () => {
    expect(describeComparisonScope({ client_id: 'c1', agent_id: null, covered_client_ids: null }, clients, users)).toBe('Natural Glow');
  });

  it('falls back to "Unknown client" for a client_id not in the list', () => {
    expect(describeComparisonScope({ client_id: 'missing', agent_id: null, covered_client_ids: null }, clients, users)).toBe('Unknown client');
  });

  it('names the agent and pluralizes the covered-client count for an agent-scoped comparison', () => {
    expect(describeComparisonScope({ client_id: null, agent_id: 'u1', covered_client_ids: ['c1'] }, clients, users)).toBe('Agent: Mona Tarek (1 client)');
    expect(describeComparisonScope({ client_id: null, agent_id: 'u1', covered_client_ids: ['c1', 'c2'] }, clients, users)).toBe('Agent: Mona Tarek (2 clients)');
    expect(describeComparisonScope({ client_id: null, agent_id: 'u1', covered_client_ids: null }, clients, users)).toBe('Agent: Mona Tarek (0 clients)');
  });

  it('returns an empty string when neither client_id nor agent_id is set', () => {
    expect(describeComparisonScope({ client_id: null, agent_id: null, covered_client_ids: null }, clients, users)).toBe('');
  });
});

describe('canBuildCampaignSummaryPayload', () => {
  it('rejects a period label ai-router would not accept', () => {
    const c = comparison({ period_current: 'not-a-real-label', metrics_current: { media_buying: { spend: 100 } as any } });
    expect(canBuildCampaignSummaryPayload(c)).toBe(false);
  });

  it('rejects a comparison with no metrics in either period', () => {
    const c = comparison({ period_current: '2026-11', metrics_current: {}, metrics_previous: {} });
    expect(canBuildCampaignSummaryPayload(c)).toBe(false);
  });

  it('accepts a valid monthly label with at least one service populated', () => {
    const c = comparison({ period_current: '2026-11', metrics_current: { media_buying: { spend: 100 } as any } });
    expect(canBuildCampaignSummaryPayload(c)).toBe(true);
  });

  it('respects a viewer service filter — a department viewer sees nothing if their service has no data', () => {
    const c = comparison({ period_current: '2026-11', metrics_current: { media_buying: { spend: 100 } as any } });
    expect(canBuildCampaignSummaryPayload(c, ['seo'])).toBe(false);
    expect(canBuildCampaignSummaryPayload(c, ['media_buying'])).toBe(true);
  });

  it('accepts a period_summary row (no previous period) the same as a comparison row', () => {
    const c = comparison({ row_kind: 'period_summary', period_current: '2026-Q1', period_previous: null, metrics_current: { seo: { completed_tasks: 5 } as any }, metrics_previous: {} });
    expect(canBuildCampaignSummaryPayload(c)).toBe(true);
  });
});

describe('buildCampaignSummaryPayload', () => {
  it('builds metric points only for present services, trimming the unit and omitting non-numeric values as null', () => {
    const c = comparison({
      period_current: '2026-11',
      period_previous: '2026-10',
      metrics_current: { media_buying: { spend: 1000, roas: 3.5 } as any },
      metrics_previous: { media_buying: { spend: 800 } as any },
    });
    const payload = buildCampaignSummaryPayload(c);
    expect(payload.period_current).toBe('2026-11');
    expect(payload.period_previous).toBe('2026-10');
    // Only media_buying metrics present — no social_media/seo entries at all.
    expect(payload.metrics.every((m) => m.service === 'media_buying')).toBe(true);
    const spend = payload.metrics.find((m) => m.metric === 'spend')!;
    expect(spend).toEqual({ service: 'media_buying', metric: 'spend', current_value: 1000, previous_value: 800, unit: 'SAR' });
    const conversions = payload.metrics.find((m) => m.metric === 'conversions')!;
    expect(conversions.current_value).toBeNull();
    expect(conversions.previous_value).toBeNull();
  });

  it('narrows metrics to the given service filter', () => {
    const c = comparison({
      metrics_current: { media_buying: { spend: 100 } as any, seo: { completed_tasks: 5 } as any },
      metrics_previous: {},
    });
    const payload = buildCampaignSummaryPayload(c, ['seo']);
    expect(payload.metrics.every((m) => m.service === 'seo')).toBe(true);
  });

  it('includes a trimmed creator_note only when non-empty, and work_items with links stripped', () => {
    const c = comparison({ metrics_current: { media_buying: { spend: 100 } as any }, metrics_previous: {} });
    const withNote = buildCampaignSummaryPayload(c, undefined, '   ');
    expect(withNote.creator_note).toBeUndefined();

    const withRealNote = buildCampaignSummaryPayload(c, undefined, '  Focus on ROAS  ');
    expect(withRealNote.creator_note).toBe('Focus on ROAS');

    const items: CampaignSummaryWorkItem[] = [{ id: 'w1', text: 'Did a thing', links: ['https://example.com'] }];
    const withItems = buildCampaignSummaryPayload(c, undefined, undefined, items);
    expect(withItems.work_items).toEqual([{ id: 'w1', text: 'Did a thing' }]);
  });
});

describe('buildWorkItemBatches', () => {
  it('splits items into batches of at most WORK_ITEM_BATCH_SIZE, preserving order', () => {
    const items: CampaignSummaryWorkItem[] = Array.from({ length: WORK_ITEM_BATCH_SIZE + 5 }, (_, i) => ({ id: `w${i}`, text: `item ${i}` }));
    const batches = buildWorkItemBatches(items);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(WORK_ITEM_BATCH_SIZE);
    expect(batches[1]).toHaveLength(5);
    expect(batches[0][0].id).toBe('w0');
    expect(batches[1][0].id).toBe(`w${WORK_ITEM_BATCH_SIZE}`);
  });

  it('returns no batches for an empty item list', () => {
    expect(buildWorkItemBatches([])).toEqual([]);
  });
});

describe('runWorkItemBatches', () => {
  const okResult = (items: { id: string; text: string }[]): CampaignSummaryGenerationResult => ({
    ok: true,
    result: { summary: 'Summary', by_service: [], recommendations: [], work_items: items },
  });

  it('rephrases every item across multiple sequential batch calls, in order, one call per batch', async () => {
    const items: CampaignSummaryWorkItem[] = Array.from({ length: WORK_ITEM_BATCH_SIZE + 2 }, (_, i) => ({ id: `w${i}`, text: `original ${i}` }));
    const call = vi.fn(async (batch: CampaignSummaryWorkItem[]) => okResult(batch.map((it) => ({ id: it.id, text: `rephrased ${it.id}` }))));

    const result = await runWorkItemBatches(items, call);

    expect(call).toHaveBeenCalledTimes(2);
    expect(result.anyBatchFellBack).toBe(false);
    expect(result.items).toHaveLength(items.length);
    expect(result.items[0]).toEqual({ id: 'w0', text: 'rephrased w0' });
    expect(result.items[result.items.length - 1]).toEqual({ id: `w${items.length - 1}`, text: `rephrased w${items.length - 1}` });
  });

  it('reattaches a work item\'s own links to its rephrased text', async () => {
    const items: CampaignSummaryWorkItem[] = [{ id: 'w1', text: 'Did a thing', links: ['https://example.com/x'] }];
    const call = vi.fn(async () => okResult([{ id: 'w1', text: 'Did a rephrased thing' }]));
    const result = await runWorkItemBatches(items, call);
    expect(result.items[0].text).toContain('Did a rephrased thing');
    expect(result.items[0].text).toContain('https://example.com/x');
  });

  it('retries a failing batch once, then falls back to the original text for that batch only — other batches are unaffected', async () => {
    // Exactly WORK_ITEM_BATCH_SIZE items fill the whole first batch (all "b1-*"), so the second
    // batch ("b2-*") is a cleanly separate batch of its own.
    const items: CampaignSummaryWorkItem[] = [
      ...Array.from({ length: WORK_ITEM_BATCH_SIZE }, (_, i) => ({ id: `b1-${i}`, text: `First batch item ${i}` })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `b2-${i}`, text: `Second batch item ${i}` })),
    ];
    let firstBatchCalls = 0;
    const call = vi.fn(async (batch: CampaignSummaryWorkItem[]) => {
      if (batch.some((it) => it.id.startsWith('b1-'))) {
        firstBatchCalls += 1;
        return { ok: false, message: 'provider down' } as CampaignSummaryGenerationResult;
      }
      return okResult(batch.map((it) => ({ id: it.id, text: `rephrased ${it.id}` })));
    });

    const result = await runWorkItemBatches(items, call);

    expect(firstBatchCalls).toBe(2); // live attempt + one retry
    expect(result.anyBatchFellBack).toBe(true);
    const firstItemResult = result.items.find((i) => i.id === 'b1-0')!;
    expect(firstItemResult.text).toBe('First batch item 0'); // fell back to original, not lost
    const secondItemResult = result.items.find((i) => i.id === 'b2-0')!;
    expect(secondItemResult.text).toBe('rephrased b2-0'); // other batch still succeeded
  });

  it('treats a thrown call as a failure too, retrying then falling back', async () => {
    const items: CampaignSummaryWorkItem[] = [{ id: 'w1', text: 'Original text' }];
    const call = vi.fn().mockRejectedValue(new Error('network error'));
    const result = await runWorkItemBatches(items, call);
    expect(call).toHaveBeenCalledTimes(2);
    expect(result.anyBatchFellBack).toBe(true);
    expect(result.items).toEqual([{ id: 'w1', text: 'Original text' }]);
  });

  it('uses the first successfully-answering batch\'s summary/by_service/recommendations, not a later batch\'s', async () => {
    const items: CampaignSummaryWorkItem[] = Array.from({ length: WORK_ITEM_BATCH_SIZE + 1 }, (_, i) => ({ id: `w${i}`, text: `item ${i}` }));
    const call = vi.fn(async (batch: CampaignSummaryWorkItem[]) => ({
      ok: true,
      result: {
        summary: batch[0].id === 'w0' ? 'First batch summary' : 'Second batch summary',
        by_service: [],
        recommendations: [],
        work_items: batch.map((it) => ({ id: it.id, text: it.text })),
      },
    } as CampaignSummaryGenerationResult));

    const result = await runWorkItemBatches(items, call);
    expect(result.summaryResult?.summary).toBe('First batch summary');
  });
});

describe('FiledReportsList', () => {
  const clients = [{ id: 'c1', name: 'Natural Glow' } as ClientRecord];
  const users = [{ id: 'author1', name: 'Mona Tarek' } as UserRecord];
  const comparisons = [comparison({ id: 'cmp1', client_id: 'c1' })];

  function report(overrides: Partial<ReportRecord> = {}): ReportRecord {
    return {
      id: 'r1',
      period: '2026-11',
      type: 'client',
      status: 'draft',
      scope_type: 'client',
      client_id: 'c1',
      comparison_id: 'cmp1',
      generated_by: 'author1',
      ...overrides,
    } as ReportRecord;
  }

  it('shows a generic empty-state message with no reports, and an archived-specific one when filtering to archived with none archived', () => {
    const { unmount } = render(<FiledReportsList reports={[]} comparisons={comparisons} clients={clients} users={users} archiveMode="active" />);
    expect(screen.getByText('No saved reports match these filters.')).toBeInTheDocument();
    unmount();

    render(<FiledReportsList reports={[report()]} comparisons={comparisons} clients={clients} users={users} archiveMode="archived" />);
    expect(screen.getByText('No archived reports.')).toBeInTheDocument();
  });

  it('filters by archiveMode (active vs archived vs all)', () => {
    const reports = [report({ id: 'active1' }), report({ id: 'archived1', archived_at: '2026-12-01T00:00:00Z' })];
    const { unmount } = render(<FiledReportsList reports={reports} comparisons={comparisons} clients={clients} users={users} archiveMode="active" />);
    expect(screen.getAllByText('Nov 2026')).toHaveLength(1);
    unmount();

    const { unmount: unmount2 } = render(<FiledReportsList reports={reports} comparisons={comparisons} clients={clients} users={users} archiveMode="all" />);
    expect(screen.getAllByText('Nov 2026')).toHaveLength(2);
    unmount2();
  });

  it('shows the comparison\'s scope label (via describeComparisonScope) when showScope is set', () => {
    render(<FiledReportsList reports={[report()]} comparisons={comparisons} clients={clients} users={users} showScope />);
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.getByText(/Filed by Mona Tarek/)).toBeInTheDocument();
  });

  it('makes rows clickable only when onSelectReport is provided, calling it with the right report', () => {
    const onSelectReport = vi.fn();
    const { unmount } = render(<FiledReportsList reports={[report()]} comparisons={comparisons} clients={clients} users={users} />);
    expect(screen.getByRole('button')).toBeDisabled();
    unmount();

    render(<FiledReportsList reports={[report()]} comparisons={comparisons} clients={clients} users={users} onSelectReport={onSelectReport} />);
    const row = screen.getByRole('button');
    expect(row).not.toBeDisabled();
    fireEvent.click(row);
    expect(onSelectReport).toHaveBeenCalledWith(report());
  });
});
