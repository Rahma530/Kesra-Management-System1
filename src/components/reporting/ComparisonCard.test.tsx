// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ComparisonCard, DeltaBadge, ServiceMetricsCard } from './ComparisonDisplay';
import type { ClientComparisonRecord } from '../../types/database';

// Second batch on reporting/ComparisonDisplay.tsx (1154 lines) — the first batch covered its pure
// exported logic (formatMetricValue/formatPeriodLabel/describeComparisonScope, the CAMPAIGN_SUMMARY
// payload builder, work-item batching/retry, FiledReportsList). This batch covers ComparisonCard
// itself (DeltaBadge/ServiceMetricsCard included, as its direct building blocks) — the single
// generated-comparison display used by both ClientDashboard.tsx and ReportsHub.tsx. downloadReportPdf
// is mocked (it drives real jsPDF/font-loading work unrelated to this component's own logic); the
// rule-based narrative itself reuses the real generateComparisonNarrative (already covered by
// reportingEngine.test.ts) since it's deterministic and cheap to exercise for real here.

vi.mock('../../lib/pdfExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/pdfExport')>();
  return { ...actual, downloadReportPdf: vi.fn().mockResolvedValue(undefined) };
});

import { downloadReportPdf } from '../../lib/pdfExport';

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
    ai_recommendations_text: null,
    ...overrides,
  } as ClientComparisonRecord;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('DeltaBadge', () => {
  it('renders an em dash for null/undefined, a plain value for zero, and a sign for positive/negative', () => {
    const { rerender } = render(<DeltaBadge value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();

    rerender(<DeltaBadge value={0} />);
    expect(screen.getByText('0%')).toBeInTheDocument();

    rerender(<DeltaBadge value={12} />);
    expect(screen.getByText('+12%')).toBeInTheDocument();

    rerender(<DeltaBadge value={-8} />);
    expect(screen.getByText('-8%')).toBeInTheDocument();
  });
});

describe('ServiceMetricsCard', () => {
  it('renders nothing when both current and previous are absent', () => {
    const { container } = render(<ServiceMetricsCard serviceKey="media_buying" title="Media Buying" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a previous → current arrow with a delta badge in comparison mode', () => {
    render(
      <ServiceMetricsCard
        serviceKey="media_buying"
        title="Media Buying"
        current={{ spend: 1200, roas: 3 }}
        previous={{ spend: 1000, roas: 2.5 }}
        delta={{ spend: 20, roas: 20 }}
      />
    );
    expect(screen.getByText('1,000 SAR → 1,200 SAR')).toBeInTheDocument();
    expect(screen.getAllByText('+20%')).toHaveLength(2);
  });

  it('shows only the current totals, no arrow or delta, when flat (period_summary)', () => {
    render(
      <ServiceMetricsCard serviceKey="seo" title="SEO (Delivery)" current={{ completed_tasks: 10 }} flat />
    );
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.queryByText(/→/)).not.toBeInTheDocument();
  });
});

describe('ComparisonCard', () => {
  it('shows the period-vs-period label for a comparison row, and a "Period Report" badge with no "vs" for a period_summary row', () => {
    const { unmount } = render(<ComparisonCard comparison={comparison()} />);
    expect(screen.getByText('Nov 2026 vs Oct 2026')).toBeInTheDocument();
    unmount();

    render(<ComparisonCard comparison={comparison({ row_kind: 'period_summary', period_previous: null })} />);
    expect(screen.getByText('Nov 2026')).toBeInTheDocument();
    expect(screen.getByText('Period Report')).toBeInTheDocument();
  });

  it('hides a service card the viewerServiceFilter excludes, even when that service has data', () => {
    const c = comparison({
      metrics_current: { media_buying: { spend: 100 } as any, seo: { completed_tasks: 5 } as any },
      metrics_previous: {},
    });
    render(<ComparisonCard comparison={c} viewerServiceFilter={['seo']} />);
    expect(screen.queryByText('Media Buying')).not.toBeInTheDocument();
    expect(screen.getByText('SEO (Delivery)')).toBeInTheDocument();
  });

  it('shows "Platform not connected yet" for an unconnected service instead of its numbers', () => {
    const c = comparison({ metrics_current: { media_buying: { spend: 100 } as any }, metrics_previous: {} });
    render(<ComparisonCard comparison={c} unconnectedServices={['media_buying']} />);
    expect(screen.getByText('Platform not connected yet')).toBeInTheDocument();
    expect(screen.queryByText(/SAR/)).not.toBeInTheDocument();
  });

  it('shows the anomaly panel only when anomalyFlags are passed', () => {
    const { unmount } = render(<ComparisonCard comparison={comparison()} />);
    expect(screen.queryByText(/Anomaly detected/)).not.toBeInTheDocument();
    unmount();

    render(
      <ComparisonCard
        comparison={comparison()}
        anomalyFlags={[{ service: 'media_buying', metricLabel: 'ROAS', currentValue: 1.2, baselineValue: 3, pctBelowBaseline: 60, confidence: 'high' }] as any}
      />
    );
    expect(screen.getByText(/Anomaly detected/)).toBeInTheDocument();
    expect(screen.getByText(/60% below the baseline/)).toBeInTheDocument();
  });

  it('renders the real rule-based narrative (via generateComparisonNarrative) for a comparison row, and none for a period_summary row', () => {
    const c = comparison({
      metrics_current: { media_buying: { spend: 120, conversions: 8 } as any },
      metrics_previous: { media_buying: { spend: 100, conversions: 10 } as any },
      delta: { media_buying: { spend: 20, conversions: -20 } },
    });
    const { unmount } = render(<ComparisonCard comparison={c} />);
    expect(screen.getByText(/efficiency declined/)).toBeInTheDocument();
    unmount();

    render(<ComparisonCard comparison={comparison({ row_kind: 'period_summary', period_previous: null })} />);
    expect(screen.queryByText(/Summary:/)).not.toBeInTheDocument();
  });

  it('uses the scoped narrative recommendation (not the persisted ai_recommendations_text) once a viewerServiceFilter is set', () => {
    const c = comparison({
      metrics_current: { media_buying: { spend: 120, conversions: 8 } as any },
      metrics_previous: { media_buying: { spend: 100, conversions: 10 } as any },
      delta: { media_buying: { spend: 20, conversions: -20 } },
      ai_recommendations_text: 'A persisted recommendation written from unfiltered data',
    });
    const { unmount } = render(<ComparisonCard comparison={c} />);
    expect(screen.getByText('A persisted recommendation written from unfiltered data')).toBeInTheDocument();
    unmount();

    render(<ComparisonCard comparison={c} viewerServiceFilter={['media_buying']} />);
    expect(screen.queryByText('A persisted recommendation written from unfiltered data')).not.toBeInTheDocument();
    expect(screen.getByText(/Recommend reallocating budget/)).toBeInTheDocument();
  });

  it('downloads a PDF built from the already-filtered narrative when "Download PDF" is clicked', async () => {
    const c = comparison({
      metrics_current: { media_buying: { spend: 120, conversions: 8 } as any },
      metrics_previous: { media_buying: { spend: 100, conversions: 10 } as any },
      delta: { media_buying: { spend: 20, conversions: -20 } },
    });
    render(<ComparisonCard comparison={c} subtitle="Natural Glow" />);

    fireEvent.click(screen.getByText('Download PDF'));
    await vi.waitFor(() => expect(downloadReportPdf).toHaveBeenCalledTimes(1));
    const call = (downloadReportPdf as any).mock.calls[0][0];
    expect(call.filename).toBe('campaign-summary-2026-11.pdf');
    expect(call.subtitle).toBe('Natural Glow — 2026-11 vs 2026-10');
    expect(call.paragraphs.find((p: any) => p.heading === 'Summary').body).toMatch(/efficiency declined/);
  });

  it('shows an error message if the PDF download fails, without crashing', async () => {
    (downloadReportPdf as any).mockRejectedValueOnce(new Error('boom'));
    const c = comparison({ metrics_current: { media_buying: { spend: 100 } as any }, metrics_previous: {} });
    render(<ComparisonCard comparison={c} />);
    fireEvent.click(screen.getByText('Download PDF'));
    expect(await screen.findByText('Could not generate the PDF — try again.')).toBeInTheDocument();
  });

  it('only shows "Generate AI Summary" when onGenerateAiSummary is provided AND the comparison has a buildable payload', () => {
    const c = comparison({ metrics_current: { media_buying: { spend: 100 } as any }, metrics_previous: {} });
    const { unmount } = render(<ComparisonCard comparison={c} />);
    expect(screen.queryByText('Generate AI Summary')).not.toBeInTheDocument();
    unmount();

    const onGenerateAiSummary = vi.fn();
    const { unmount: unmount2 } = render(<ComparisonCard comparison={c} onGenerateAiSummary={onGenerateAiSummary} />);
    expect(screen.getByText('Generate AI Summary')).toBeInTheDocument();
    unmount2();

    // An unbuildable comparison (bad period label) never shows the button even with the handler.
    const unbuildable = comparison({ period_current: 'not-a-label', metrics_current: { media_buying: { spend: 100 } as any } });
    render(<ComparisonCard comparison={unbuildable} onGenerateAiSummary={onGenerateAiSummary} />);
    expect(screen.queryByText('Generate AI Summary')).not.toBeInTheDocument();
  });

  it('generates and displays an AI summary, then shows "Regenerate AI Summary" after a result exists', async () => {
    const c = comparison({ metrics_current: { media_buying: { spend: 100, roas: 3 } as any }, metrics_previous: {} });
    const onGenerateAiSummary = vi.fn().mockResolvedValue({
      ok: true,
      result: { summary: 'AI generated summary text', by_service: [{ service: 'media_buying', text: 'Spend is up' }], recommendations: ['Increase budget'] },
    });
    render(<ComparisonCard comparison={c} onGenerateAiSummary={onGenerateAiSummary} />);

    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText('AI generated summary text')).toBeInTheDocument();
    expect(screen.getByText('Spend is up')).toBeInTheDocument();
    expect(screen.getByText('Increase budget')).toBeInTheDocument();
    expect(screen.getByText('Regenerate AI Summary')).toBeInTheDocument();

    expect(onGenerateAiSummary).toHaveBeenCalledWith(
      expect.objectContaining({ period_current: '2026-11', metrics: expect.any(Array) })
    );
  });

  it('shows the AI summary error message when generation fails', async () => {
    const c = comparison({ metrics_current: { media_buying: { spend: 100 } as any }, metrics_previous: {} });
    const onGenerateAiSummary = vi.fn().mockResolvedValue({ ok: false, message: 'AI service unavailable' });
    render(<ComparisonCard comparison={c} onGenerateAiSummary={onGenerateAiSummary} />);

    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText('AI service unavailable')).toBeInTheDocument();
  });

  it('shows "Generate Report" only when both canGenerateReport and onGenerateReport are provided, and calls it on click', () => {
    const onGenerateReport = vi.fn();
    const { unmount } = render(<ComparisonCard comparison={comparison()} canGenerateReport />);
    expect(screen.queryByText('Generate Report')).not.toBeInTheDocument();
    unmount();

    render(<ComparisonCard comparison={comparison()} canGenerateReport onGenerateReport={onGenerateReport} />);
    fireEvent.click(screen.getByText('Generate Report'));
    expect(onGenerateReport).toHaveBeenCalledTimes(1);
  });
});
