import { describe, expect, it } from 'vitest';
import {
  aggregateMediaBuyingMetrics,
  aggregateSeoMetrics,
  aggregateSocialMetrics,
  clientHasService,
  comparisonLabelToRange,
  computeClientTaskCompletionStats,
  computeComparisonDelta,
  customPeriod,
  detectClientAnomalies,
  detectClientAnomaliesFromRows,
  generateClientComparison,
  generateComparisonNarrative,
  generatePeriodSummary,
  monthLabelToRange,
  resolveDepartmentClients,
} from './reportingEngine';
import type {
  CampaignRecord,
  ClientComparisonRecord,
  ClientRecord,
  SeoInsightRecord,
  SocialInsightRecord,
  TaskRecord,
} from '../types/database';

// New tests (Phase 2 of the coverage roadmap) for reportingEngine.ts — the metric aggregation,
// delta/narrative, anomaly-detection, and task-completion-stats logic behind the Reports Hub,
// none of which was exercised by any existing test. resolveComparisonPeriods/resolveClientsForSubject/
// serviceFilterForRole are already covered elsewhere (ComparisonDisplay.test.ts,
// customRolesAndCapabilities.test.ts) and are not repeated here.

const client = (overrides: Partial<ClientRecord>): ClientRecord =>
  ({ id: 'client', name: 'Client', services: [], other_services: [], am_agent_id: null, ...overrides }) as ClientRecord;

describe('monthLabelToRange / comparisonLabelToRange', () => {
  it('monthLabelToRange reverses a monthly label into its full-month range', () => {
    expect(monthLabelToRange('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
  });

  it('monthLabelToRange handles a leap-year February', () => {
    expect(monthLabelToRange('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
  });

  it('monthLabelToRange returns null for a non-monthly label', () => {
    expect(monthLabelToRange('2026-Q1')).toBeNull();
    expect(monthLabelToRange('2026')).toBeNull();
  });

  it('comparisonLabelToRange resolves a monthly label', () => {
    expect(comparisonLabelToRange('2026-10')).toEqual({ start: '2026-10-01', end: '2026-10-31' });
  });

  it('comparisonLabelToRange resolves a quarterly label', () => {
    expect(comparisonLabelToRange('2026-Q4')).toEqual({ start: '2026-10-01', end: '2026-12-31' });
  });

  it('comparisonLabelToRange resolves a yearly label', () => {
    expect(comparisonLabelToRange('2026')).toEqual({ start: '2026-01-01', end: '2026-12-31' });
  });

  it('comparisonLabelToRange resolves a custom/weekly start_end label', () => {
    expect(comparisonLabelToRange('2026-10-12_2026-10-18')).toEqual({ start: '2026-10-12', end: '2026-10-18' });
  });

  it('comparisonLabelToRange returns null for a garbage label', () => {
    expect(comparisonLabelToRange('not-a-label')).toBeNull();
  });
});

describe('customPeriod', () => {
  it('builds a start_end label from the given range', () => {
    expect(customPeriod({ start: '2026-01-01', end: '2026-01-15' })).toEqual({
      label: '2026-01-01_2026-01-15',
      range: { start: '2026-01-01', end: '2026-01-15' },
    });
  });
});

describe('clientHasService / resolveDepartmentClients', () => {
  const seoClient = client({ id: 'seo-client', services: ['seo'] });
  const mediaClient = client({ id: 'media-client', other_services: ['media_buying'] });
  const bothClient = client({ id: 'both-client', services: ['seo', 'media_buying'] });
  const neitherClient = client({ id: 'neither-client' });

  it('clientHasService checks both services and other_services', () => {
    expect(clientHasService(seoClient, 'seo')).toBe(true);
    expect(clientHasService(mediaClient, 'media_buying')).toBe(true);
    expect(clientHasService(neitherClient, 'seo')).toBe(false);
  });

  it('resolveDepartmentClients filters to clients subscribing to the given service', () => {
    const clients = [seoClient, mediaClient, bothClient, neitherClient];
    expect(resolveDepartmentClients('seo', clients).map((c) => c.id).sort()).toEqual(['both-client', 'seo-client']);
    expect(resolveDepartmentClients('media_buying', clients).map((c) => c.id).sort()).toEqual(['both-client', 'media-client']);
  });
});

const range = { start: '2026-10-01', end: '2026-10-31' };

describe('aggregateMediaBuyingMetrics', () => {
  const campaign = (overrides: Partial<CampaignRecord>): CampaignRecord =>
    ({ id: 'c', client_id: 'client', spend: 0, start_date: '2026-10-01', ...overrides }) as CampaignRecord;

  it('sums spend/conversions and recomputes CPA from pooled totals, not per-campaign averages', () => {
    const campaigns = [
      campaign({ id: 'a', spend: 100, results: { conversions: 10 } }),
      campaign({ id: 'b', spend: 400, results: { conversions: 40 } }),
    ];
    const metrics = aggregateMediaBuyingMetrics(campaigns, ['client'], range);
    expect(metrics.spend).toBe(500);
    expect(metrics.conversions).toBe(50);
    expect(metrics.cpa).toBe(10);
  });

  it('weights ROAS by spend rather than a flat per-campaign average', () => {
    const campaigns = [
      campaign({ id: 'small', spend: 100, results: { roas: 10 } }),
      campaign({ id: 'big', spend: 900, results: { roas: 2 } }),
    ];
    const metrics = aggregateMediaBuyingMetrics(campaigns, ['client'], range);
    // weighted: (100*10 + 900*2) / 1000 = 2.8, not the flat average of 6.
    expect(metrics.roas).toBe(2.8);
  });

  it('excludes campaigns for other clients and campaigns outside the range', () => {
    const campaigns = [
      campaign({ id: 'other-client', client_id: 'other', spend: 1000, results: { conversions: 100 } }),
      campaign({ id: 'before-range', spend: 1000, start_date: '2026-09-01', end_date: '2026-09-15', results: { conversions: 100 } }),
      campaign({ id: 'in-range', spend: 50, results: { conversions: 5 } }),
    ];
    const metrics = aggregateMediaBuyingMetrics(campaigns, ['client'], range);
    expect(metrics.spend).toBe(50);
    expect(metrics.conversions).toBe(5);
  });

  it('a still-running campaign (no end_date) counts for any period from its start onward', () => {
    const campaigns = [campaign({ id: 'ongoing', spend: 20, start_date: '2026-09-01', results: { conversions: 2 } })];
    const metrics = aggregateMediaBuyingMetrics(campaigns, ['client'], range);
    expect(metrics.spend).toBe(20);
  });

  it('cpa/roas are null when there is no usable denominator', () => {
    const campaigns = [campaign({ id: 'no-results', spend: 50 })];
    const metrics = aggregateMediaBuyingMetrics(campaigns, ['client'], range);
    expect(metrics.cpa).toBeNull();
    expect(metrics.roas).toBeNull();
  });
});

describe('aggregateSeoMetrics', () => {
  const task = (overrides: Partial<TaskRecord>): TaskRecord =>
    ({ id: 't', client_id: 'client', team: 'SEO', status: 'completed', due_date: '2026-10-20', completed_at: '2026-10-15T10:00:00Z', ...overrides }) as TaskRecord;

  it('counts completed SEO tasks within the period and computes the pooled on-time rate', () => {
    const tasks = [
      task({ id: 'on-time', completed_at: '2026-10-15T10:00:00Z', due_date: '2026-10-20' }),
      task({ id: 'late', completed_at: '2026-10-25T10:00:00Z', due_date: '2026-10-20' }),
      task({ id: 'not-seo', team: 'Media Buying' }),
      task({ id: 'not-done', status: 'in_progress', completed_at: undefined }),
      task({ id: 'other-client', client_id: 'other' }),
    ];
    const metrics = aggregateSeoMetrics(tasks, [], ['client'], range);
    expect(metrics.completed_tasks).toBe(2);
    expect(metrics.on_time_rate).toBe(50);
  });

  it('on_time_rate is null when no tasks completed', () => {
    const metrics = aggregateSeoMetrics([], [], ['client'], range);
    expect(metrics.completed_tasks).toBe(0);
    expect(metrics.on_time_rate).toBeNull();
  });

  it('averages organic_traffic/keywords_top10_count and sums backlinks_acquired across periodic rows', () => {
    const insight = (overrides: Partial<SeoInsightRecord>): SeoInsightRecord =>
      ({ id: 'i', client_id: 'client', week_start_date: '2026-10-05', ...overrides }) as SeoInsightRecord;
    const seoInsights = [
      insight({ id: 'a', organic_traffic: 1000, keywords_top10_count: 10, backlinks_acquired: 5 }),
      insight({ id: 'b', organic_traffic: 2000, keywords_top10_count: 20, backlinks_acquired: 7 }),
      insight({ id: 'outside', week_start_date: '2026-09-01', organic_traffic: 9999 }),
    ];
    const metrics = aggregateSeoMetrics([], seoInsights, ['client'], range);
    expect(metrics.organic_traffic).toBe(1500);
    expect(metrics.keywords_top10_count).toBe(15);
    expect(metrics.backlinks_acquired).toBe(12);
  });
});

describe('aggregateSocialMetrics', () => {
  const insight = (overrides: Partial<SocialInsightRecord>): SocialInsightRecord =>
    ({ id: 'i', client_id: 'client', date: '2026-10-10', metrics: {}, ...overrides }) as SocialInsightRecord;

  it('averages reach/engagement_rate and sums follower_growth across matching rows', () => {
    const insights = [
      insight({ id: 'a', metrics: { reach: 1000, engagement_rate: 4, follower_growth: 10 } }),
      insight({ id: 'b', metrics: { reach: 2000, engagement_rate: 6, follower_growth: 20 } }),
      insight({ id: 'other-client', client_id: 'other', metrics: { reach: 9999 } }),
      insight({ id: 'outside-range', date: '2026-09-01', metrics: { reach: 9999 } }),
    ];
    const metrics = aggregateSocialMetrics(insights, ['client'], range);
    expect(metrics.reach).toBe(1500);
    expect(metrics.engagement_rate).toBe(5);
    expect(metrics.follower_growth).toBe(30);
  });

  it('returns nulls when there are no matching rows', () => {
    const metrics = aggregateSocialMetrics([], ['client'], range);
    expect(metrics).toEqual({ reach: null, engagement_rate: null, follower_growth: null });
  });
});

describe('computeComparisonDelta', () => {
  it('computes a positive percentage change', () => {
    const delta = computeComparisonDelta(
      { media_buying: { spend: 150, roas: null, conversions: null, cpa: null } },
      { media_buying: { spend: 100, roas: null, conversions: null, cpa: null } }
    );
    expect(delta.media_buying?.spend).toBe(50);
  });

  it('returns 0 when both previous and current are 0', () => {
    const delta = computeComparisonDelta(
      { media_buying: { spend: 0, roas: null, conversions: null, cpa: null } },
      { media_buying: { spend: 0, roas: null, conversions: null, cpa: null } }
    );
    expect(delta.media_buying?.spend).toBe(0);
  });

  it('returns null (undefined % change) when previous is 0 and current is not', () => {
    const delta = computeComparisonDelta(
      { media_buying: { spend: 100, roas: null, conversions: null, cpa: null } },
      { media_buying: { spend: 0, roas: null, conversions: null, cpa: null } }
    );
    expect(delta.media_buying?.spend).toBeNull();
  });

  it('returns null when either side is missing entirely', () => {
    const delta = computeComparisonDelta(
      { media_buying: { spend: 100, roas: null, conversions: null, cpa: null } },
      {}
    );
    expect(delta.media_buying?.spend).toBeNull();
  });

  it('omits a service block entirely when neither side has it', () => {
    const delta = computeComparisonDelta({}, {});
    expect(delta).toEqual({});
  });
});

describe('generateComparisonNarrative', () => {
  it('flags a Media Buying efficiency decline (spend up, conversions down)', () => {
    const { summary, recommendations } = generateComparisonNarrative(
      { media_buying: { spend: 150, roas: null, conversions: 80, cpa: null } },
      { media_buying: { spend: 100, roas: null, conversions: 100, cpa: null } },
      { media_buying: { spend: 50, roas: null, conversions: -20, cpa: null } }
    );
    expect(summary).toContain('efficiency declined');
    expect(recommendations).toContain('reallocating budget');
  });

  it('flags a strong ROAS improvement', () => {
    const { summary } = generateComparisonNarrative(
      { media_buying: { spend: 100, roas: 5, conversions: null, cpa: null } },
      { media_buying: { spend: 100, roas: 4, conversions: null, cpa: null } },
      { media_buying: { spend: 0, roas: 25, conversions: null, cpa: null } }
    );
    expect(summary).toContain('strong improvement');
  });

  it('flags Social Media engagement decline and follower growth separately', () => {
    const { summary, recommendations } = generateComparisonNarrative(
      { social_media: { reach: null, engagement_rate: 2, follower_growth: 50 } },
      { social_media: { reach: null, engagement_rate: 3, follower_growth: 10 } },
      { social_media: { reach: null, engagement_rate: -20, follower_growth: 25 } }
    );
    expect(summary).toContain('engagement declined significantly');
    expect(summary).toContain('strong audience growth');
    expect(recommendations).toContain('A/B testing');
  });

  it('reports SEO delivery slowdown when completed tasks dropped and on-time rate declined together', () => {
    const { summary } = generateComparisonNarrative(
      { seo: { completed_tasks: 3, on_time_rate: 60, organic_traffic: null, keywords_top10_count: null, backlinks_acquired: null } },
      { seo: { completed_tasks: 5, on_time_rate: 90, organic_traffic: null, keywords_top10_count: null, backlinks_acquired: null } },
      {}
    );
    expect(summary).toContain('delivery pace slowed');
  });

  it('reports consistent SEO delivery otherwise', () => {
    const { summary } = generateComparisonNarrative(
      { seo: { completed_tasks: 5, on_time_rate: 90, organic_traffic: null, keywords_top10_count: null, backlinks_acquired: null } },
      { seo: { completed_tasks: 3, on_time_rate: 60, organic_traffic: null, keywords_top10_count: null, backlinks_acquired: null } },
      {}
    );
    expect(summary).toContain('consistent delivery maintained');
  });

  it('falls back to the default "no significant changes" text when nothing crosses a threshold', () => {
    const { summary, recommendations } = generateComparisonNarrative({}, {}, {});
    expect(summary).toBe('No significant changes to report this period.');
    expect(recommendations).toBe('No specific recommendations — performance is stable.');
  });
});

describe('generateClientComparison / generatePeriodSummary — service scoping', () => {
  const seoClient = client({ id: 'seo-client', services: ['seo'] });
  const mediaClient = client({ id: 'media-client', services: ['media_buying'] });
  const tasks: TaskRecord[] = [];
  const campaigns: CampaignRecord[] = [
    {
      id: 'c1',
      client_id: 'media-client',
      spend: 100,
      start_date: '2026-10-01',
      platform: 'meta',
      date: '2026-10-01',
      results: { conversions: 10 },
    } as CampaignRecord,
  ];

  it('only computes a service block for clients that actually subscribe to it', () => {
    const result = generateClientComparison(
      [seoClient, mediaClient],
      customPeriod(range),
      customPeriod({ start: '2026-09-01', end: '2026-09-30' }),
      campaigns,
      tasks,
      [],
      []
    );
    expect(result.metrics_current.media_buying).toBeDefined();
    expect(result.metrics_current.seo).toBeDefined();
    expect(result.metrics_current.social_media).toBeUndefined();
    expect(result.covered_client_ids).toEqual(['seo-client', 'media-client']);
    expect(result.row_kind).toBe('comparison');
  });

  it('respects an explicit serviceFilter even when a pooled client subscribes to more', () => {
    const bothClient = client({ id: 'both', services: ['seo', 'media_buying'] });
    const result = generateClientComparison(
      [bothClient],
      customPeriod(range),
      customPeriod({ start: '2026-09-01', end: '2026-09-30' }),
      campaigns.map((c) => ({ ...c, client_id: 'both' })),
      tasks,
      [],
      [],
      ['seo']
    );
    expect(result.metrics_current.media_buying).toBeUndefined();
  });

  it('generatePeriodSummary has no previous period, empty delta, and null recommendations', () => {
    const result = generatePeriodSummary([mediaClient], customPeriod(range), campaigns, tasks, [], []);
    expect(result.row_kind).toBe('period_summary');
    expect(result.period_previous).toBeNull();
    expect(result.metrics_previous).toEqual({});
    expect(result.delta).toEqual({});
    expect(result.ai_recommendations_text).toBeNull();
  });
});

describe('detectClientAnomalies', () => {
  const comparisonRow = (overrides: Partial<ClientComparisonRecord>): ClientComparisonRecord =>
    ({ id: 'row', client_id: 'client', period_current: '2026-09', metrics_current: {}, metrics_previous: {}, delta: {}, ai_recommendations_text: null, agent_id: null, row_kind: 'comparison', ...overrides }) as ClientComparisonRecord;

  it('returns null when there are fewer than 2 historical rows for the client', () => {
    expect(detectClientAnomalies('client', [comparisonRow({ period_current: '2026-10' })])).toBeNull();
    expect(detectClientAnomalies('client', [])).toBeNull();
  });

  it('flags a metric that dropped well below its rolling baseline', () => {
    const rows = [
      comparisonRow({ id: 'r1', period_current: '2026-07', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'r2', period_current: '2026-08', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'r3', period_current: '2026-09', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'latest', period_current: '2026-10', metrics_current: { media_buying: { spend: 0, roas: 1, conversions: 0, cpa: null } } }),
    ];
    const result = detectClientAnomalies('client', rows);
    expect(result?.latestComparisonId).toBe('latest');
    const roasFlag = result?.flags.find((f) => f.metricLabel === 'ROAS');
    expect(roasFlag).toBeDefined();
    expect(roasFlag?.pctBelowBaseline).toBe(75);
    expect(roasFlag?.confidence).toBe('normal');
  });

  it('marks confidence "low" when the baseline is drawn from just 1 prior period', () => {
    const rows = [
      comparisonRow({ id: 'r1', period_current: '2026-09', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'latest', period_current: '2026-10', metrics_current: { media_buying: { spend: 0, roas: 1, conversions: 0, cpa: null } } }),
    ];
    const result = detectClientAnomalies('client', rows);
    const roasFlag = result?.flags.find((f) => f.metricLabel === 'ROAS');
    expect(roasFlag?.confidence).toBe('low');
  });

  it('never flags a metric that stayed within the drop threshold', () => {
    const rows = [
      comparisonRow({ id: 'r1', period_current: '2026-09', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'latest', period_current: '2026-10', metrics_current: { media_buying: { spend: 0, roas: 3.9, conversions: 0, cpa: null } } }),
    ];
    const result = detectClientAnomalies('client', rows);
    expect(result?.flags).toHaveLength(0);
  });

  it('excludes agent-pooled rows (client_id null) and rows for other clients', () => {
    const rows = [
      comparisonRow({ id: 'pooled', client_id: null as unknown as string, period_current: '2026-09' }),
      comparisonRow({ id: 'other', client_id: 'other-client', period_current: '2026-09' }),
      comparisonRow({ id: 'latest', period_current: '2026-10' }),
    ];
    expect(detectClientAnomalies('client', rows)).toBeNull();
  });

  // 2026-12-26 CPU-load fix (ReportsHub.tsx's anomaliesByClientId): detectClientAnomaliesFromRows
  // is the extracted core that a caller building anomalies for many clients at once can call with
  // an already-grouped-by-client_id row list, instead of re-filtering the whole comparisons array
  // per client via detectClientAnomalies. Must produce byte-identical results to the original
  // function when given that same client's own rows pre-filtered (any order — it sorts itself).
  it('detectClientAnomaliesFromRows produces identical results to detectClientAnomalies given the same client\'s pre-filtered rows', () => {
    const rows = [
      comparisonRow({ id: 'r1', period_current: '2026-07', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'r2', period_current: '2026-08', metrics_current: { media_buying: { spend: 0, roas: 4, conversions: 0, cpa: null } } }),
      comparisonRow({ id: 'latest', period_current: '2026-10', metrics_current: { media_buying: { spend: 0, roas: 1, conversions: 0, cpa: null } } }),
    ];
    const viaWrapper = detectClientAnomalies('client', rows);
    const viaRows = detectClientAnomaliesFromRows(rows);
    expect(viaRows).toEqual(viaWrapper);
    expect(viaRows?.flags.find((f) => f.metricLabel === 'ROAS')).toBeDefined();
  });

  it('detectClientAnomaliesFromRows returns null when given fewer than 2 rows', () => {
    expect(detectClientAnomaliesFromRows([])).toBeNull();
    expect(detectClientAnomaliesFromRows([comparisonRow({ period_current: '2026-10' })])).toBeNull();
  });
});

describe('computeClientTaskCompletionStats', () => {
  const task = (overrides: Partial<TaskRecord>): TaskRecord =>
    ({ id: 't', client_id: 'client', status: 'completed', due_date: '2026-10-20', completed_at: '2026-10-15T10:00:00Z', ...overrides }) as TaskRecord;

  it('counts total tasks for the client regardless of status, and on-time rate among completed-in-range only', () => {
    const tasks = [
      task({ id: 'on-time' }),
      task({ id: 'late', completed_at: '2026-10-25T10:00:00Z' }),
      task({ id: 'open', status: 'in_progress', completed_at: undefined }),
      task({ id: 'other-client', client_id: 'other' }),
    ];
    const stats = computeClientTaskCompletionStats(tasks, 'client', range);
    expect(stats.totalTasks).toBe(3);
    expect(stats.completedTasks).toBe(2);
    expect(stats.onTimeRate).toBe(50);
  });

  it('onTimeRate is null when nothing completed in the range', () => {
    const stats = computeClientTaskCompletionStats([task({ id: 'open', status: 'todo', completed_at: undefined })], 'client', range);
    expect(stats.onTimeRate).toBeNull();
  });
});
