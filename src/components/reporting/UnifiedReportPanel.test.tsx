// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { UnifiedReportPanel, DirectAiSummaryPanel } from './ComparisonDisplay';
import type { ClientComparisonRecord } from '../../types/database';

// Third batch on reporting/ComparisonDisplay.tsx (1154 lines) — closes out this file: the first two
// batches covered its pure exported logic/FiledReportsList and ComparisonCard/DeltaBadge/
// ServiceMetricsCard. This one covers UnifiedReportPanel (AM-only "one combined narrative across
// every active service" action, with PDF + branded-HTML export) and DirectAiSummaryPanel (the
// "generate AI summary up front, computing a comparison first if needed" action reused by both
// ClientDashboard.tsx and ReportsHub.tsx). downloadReportPdf/buildUnifiedReportHtml/
// downloadHtmlReport/resolveReportBrand are mocked — none of them are this panel's own logic, and
// downloadHtmlReport's real Blob/URL.createObjectURL path isn't meaningful to exercise in jsdom.

vi.mock('../../lib/pdfExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/pdfExport')>();
  return { ...actual, downloadReportPdf: vi.fn().mockResolvedValue(undefined) };
});
vi.mock('../../lib/reportHtmlExport', () => ({
  buildUnifiedReportHtml: vi.fn().mockResolvedValue('<html></html>'),
  downloadHtmlReport: vi.fn(),
}));
vi.mock('../../lib/reportBranding', () => ({
  resolveReportBrand: vi.fn().mockReturnValue(null),
}));

import { downloadReportPdf } from '../../lib/pdfExport';
import { buildUnifiedReportHtml, downloadHtmlReport } from '../../lib/reportHtmlExport';

function comparison(overrides: Partial<ClientComparisonRecord> = {}): ClientComparisonRecord {
  return {
    id: 'cmp1',
    client_id: 'c1',
    agent_id: null,
    covered_client_ids: null,
    row_kind: 'comparison',
    period_current: '2026-11',
    period_previous: '2026-10',
    metrics_current: { media_buying: { spend: 100 } as any },
    metrics_previous: {},
    delta: {},
    ...overrides,
  } as ClientComparisonRecord;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('UnifiedReportPanel', () => {
  it('shows no Generate button when there is no comparison and no onEnsureComparison', () => {
    render(<UnifiedReportPanel latestComparison={null} onGenerateUnifiedReport={vi.fn()} />);
    expect(screen.queryByText('Generate Unified Report')).not.toBeInTheDocument();
    expect(screen.getByText(/Generate a comparison below first/)).toBeInTheDocument();
  });

  it('shows the button when onEnsureComparison is available even with no comparison yet', () => {
    render(<UnifiedReportPanel latestComparison={null} onGenerateUnifiedReport={vi.fn()} onEnsureComparison={vi.fn()} />);
    expect(screen.getByText('Generate Unified Report')).toBeInTheDocument();
    expect(screen.getByText(/Generates a comparison for the period selected below/)).toBeInTheDocument();
  });

  it('shows an ineligibility note when the latest comparison exists but has no buildable metrics', () => {
    const c = comparison({ metrics_current: {}, metrics_previous: {} });
    render(<UnifiedReportPanel latestComparison={c} onGenerateUnifiedReport={vi.fn()} />);
    expect(screen.queryByText('Generate Unified Report')).not.toBeInTheDocument();
    expect(screen.getByText(/isn't eligible yet/)).toBeInTheDocument();
  });

  it('generates using the existing latestComparison directly, without needing onEnsureComparison', async () => {
    const onGenerateUnifiedReport = vi.fn().mockResolvedValue({ ok: true, result: { narrative: 'All services are doing well.', recommendations: ['Keep it up'] } });
    render(<UnifiedReportPanel latestComparison={comparison()} onGenerateUnifiedReport={onGenerateUnifiedReport} />);

    fireEvent.click(screen.getByText('Generate Unified Report'));
    expect(await screen.findByText('All services are doing well.')).toBeInTheDocument();
    expect(screen.getByText('Keep it up')).toBeInTheDocument();
    expect(screen.getByText('Regenerate Unified Report')).toBeInTheDocument();
    expect(onGenerateUnifiedReport).toHaveBeenCalledWith(expect.objectContaining({ period_current: '2026-11' }));
  });

  it('computes a comparison on demand via onEnsureComparison when none exists yet, then generates from it', async () => {
    const ensured = comparison({ id: 'ensured-cmp' });
    const onEnsureComparison = vi.fn().mockResolvedValue(ensured);
    const onGenerateUnifiedReport = vi.fn().mockResolvedValue({ ok: true, result: { narrative: 'Narrative from ensured comparison.', recommendations: [] } });
    render(<UnifiedReportPanel latestComparison={null} onGenerateUnifiedReport={onGenerateUnifiedReport} onEnsureComparison={onEnsureComparison} />);

    fireEvent.click(screen.getByText('Generate Unified Report'));
    expect(await screen.findByText('Narrative from ensured comparison.')).toBeInTheDocument();
    expect(onEnsureComparison).toHaveBeenCalledTimes(1);
    expect(onGenerateUnifiedReport).toHaveBeenCalledWith(expect.objectContaining({ period_current: '2026-11' }));
  });

  it('shows the generation error message when onGenerateUnifiedReport fails', async () => {
    const onGenerateUnifiedReport = vi.fn().mockResolvedValue({ ok: false, message: 'ai-router is unavailable' });
    render(<UnifiedReportPanel latestComparison={comparison()} onGenerateUnifiedReport={onGenerateUnifiedReport} />);
    fireEvent.click(screen.getByText('Generate Unified Report'));
    expect(await screen.findByText('ai-router is unavailable')).toBeInTheDocument();
  });

  it('downloads a PDF and a branded HTML report built from the generated result', async () => {
    const onGenerateUnifiedReport = vi.fn().mockResolvedValue({ ok: true, result: { narrative: 'Narrative text', recommendations: ['Do X'] } });
    render(<UnifiedReportPanel latestComparison={comparison()} onGenerateUnifiedReport={onGenerateUnifiedReport} clientCompany="Fast Growth" />);
    fireEvent.click(screen.getByText('Generate Unified Report'));
    await screen.findByText('Narrative text');

    fireEvent.click(screen.getByText('Download PDF'));
    await vi.waitFor(() => expect(downloadReportPdf).toHaveBeenCalledTimes(1));
    expect((downloadReportPdf as any).mock.calls[0][0]).toEqual(
      expect.objectContaining({ filename: 'unified-client-report-2026-11.pdf', subtitle: '2026-11 vs 2026-10' })
    );

    fireEvent.click(screen.getByText('Download HTML'));
    await vi.waitFor(() => expect(buildUnifiedReportHtml).toHaveBeenCalledTimes(1));
    expect(downloadHtmlReport).toHaveBeenCalledWith('<html></html>', 'unified-client-report-2026-11.html');
  });

  it('shows a PDF error message, independent of the HTML download, if the PDF export fails', async () => {
    (downloadReportPdf as any).mockRejectedValueOnce(new Error('boom'));
    const onGenerateUnifiedReport = vi.fn().mockResolvedValue({ ok: true, result: { narrative: 'Narrative text', recommendations: [] } });
    render(<UnifiedReportPanel latestComparison={comparison()} onGenerateUnifiedReport={onGenerateUnifiedReport} />);
    fireEvent.click(screen.getByText('Generate Unified Report'));
    await screen.findByText('Narrative text');
    fireEvent.click(screen.getByText('Download PDF'));
    expect(await screen.findByText('Could not generate the PDF — try again.')).toBeInTheDocument();
  });
});

describe('DirectAiSummaryPanel', () => {
  it('computes a comparison first via onEnsureComparison, then requests the AI summary and displays it', async () => {
    const row = comparison();
    const onEnsureComparison = vi.fn().mockResolvedValue(row);
    const onGenerateAiSummary = vi.fn().mockResolvedValue({
      ok: true,
      result: { summary: 'Overall summary', by_service: [{ service: 'media_buying', text: 'Spend rose' }], recommendations: ['Increase budget'] },
    });
    render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={onGenerateAiSummary} />);

    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText('Overall summary')).toBeInTheDocument();
    expect(screen.getByText('Spend rose')).toBeInTheDocument();
    expect(screen.getByText('Increase budget')).toBeInTheDocument();
    expect(screen.getByText('Regenerate AI Summary')).toBeInTheDocument();
    expect(onEnsureComparison).toHaveBeenCalledTimes(1);
    expect(onGenerateAiSummary).toHaveBeenCalledWith(expect.objectContaining({ period_current: '2026-11' }));
  });

  it('shows a generation error message when onEnsureComparison returns null (period could not be calculated)', async () => {
    const onEnsureComparison = vi.fn().mockResolvedValue(null);
    render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={vi.fn()} />);
    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText('The selected period could not be calculated, so no AI summary was requested.')).toBeInTheDocument();
  });

  it('shows an ineligibility note (never calling onGenerateAiSummary) when the ensured row has no buildable metrics for this viewer', async () => {
    const row = comparison({ metrics_current: {}, metrics_previous: {} });
    const onEnsureComparison = vi.fn().mockResolvedValue(row);
    const onGenerateAiSummary = vi.fn();
    render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={onGenerateAiSummary} />);
    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText(/isn't eligible yet for an AI summary|That period isn't eligible/)).toBeInTheDocument();
    expect(onGenerateAiSummary).not.toHaveBeenCalled();
  });

  it('respects a viewerServiceFilter when deciding eligibility and building the payload', async () => {
    const row = comparison({ metrics_current: { media_buying: { spend: 100 } as any }, metrics_previous: {} });
    const onEnsureComparison = vi.fn().mockResolvedValue(row);
    const onGenerateAiSummary = vi.fn().mockResolvedValue({ ok: true, result: { summary: 'ok', by_service: [], recommendations: [] } });
    render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={onGenerateAiSummary} viewerServiceFilter={['seo']} />);
    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText(/isn't eligible/)).toBeInTheDocument();
    expect(onGenerateAiSummary).not.toHaveBeenCalled();
  });

  it('shows the generation error message when onGenerateAiSummary resolves ok:false', async () => {
    const onEnsureComparison = vi.fn().mockResolvedValue(comparison());
    const onGenerateAiSummary = vi.fn().mockResolvedValue({ ok: false, message: 'ai-router rejected the request' });
    render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={onGenerateAiSummary} />);
    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText('ai-router rejected the request')).toBeInTheDocument();
  });

  it('shows a generic unavailable message, without crashing, if onEnsureComparison itself throws', async () => {
    const onEnsureComparison = vi.fn().mockRejectedValue(new Error('network down'));
    render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={vi.fn()} />);
    fireEvent.click(screen.getByText('Generate AI Summary'));
    expect(await screen.findByText('AI Summary is unavailable right now. The calculated metrics and saved reports were not changed.')).toBeInTheDocument();
  });

  it('clears a previous result when the mode switches between comparison and period_summary', async () => {
    const onEnsureComparison = vi.fn().mockResolvedValue(comparison());
    const onGenerateAiSummary = vi.fn().mockResolvedValue({ ok: true, result: { summary: 'Comparison-mode summary', by_service: [], recommendations: [] } });
    const { rerender } = render(<DirectAiSummaryPanel mode="comparison" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={onGenerateAiSummary} />);
    fireEvent.click(screen.getByText('Generate AI Summary'));
    await screen.findByText('Comparison-mode summary');

    rerender(<DirectAiSummaryPanel mode="period_summary" onEnsureComparison={onEnsureComparison} onGenerateAiSummary={onGenerateAiSummary} />);
    expect(screen.queryByText('Comparison-mode summary')).not.toBeInTheDocument();
    expect(screen.getByText('Generate AI Summary')).toBeInTheDocument();
  });
});
