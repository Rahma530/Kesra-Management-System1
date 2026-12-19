// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientComparisonRecord, ClientRecord, ReportRecord, ServiceType } from '../../types/database';
import type { ServiceMetricsCard } from './ComparisonDisplay';
import { MonthlyReportDraftView } from './MonthlyReportDraftView';

const { metricsCard } = vi.hoisted(() => ({ metricsCard: vi.fn() }));
vi.mock('./ComparisonDisplay', () => ({
  ServiceMetricsCard: (props: ComponentProps<typeof ServiceMetricsCard>) => {
    metricsCard(props);
    return <h5>{props.title}</h5>;
  },
}));

type DraftProps = ComponentProps<typeof MonthlyReportDraftView>;

const client: ClientRecord = {
  id: 'client-1',
  name: 'Example Client',
  services: ['media_buying', 'social_media', 'seo'],
  status: 'active',
};
const report: ReportRecord = {
  id: 'report-1',
  client_id: client.id,
  type: 'client',
  period: '2026-11',
  generated_by: 'user-1',
  comparison_id: 'comparison-1',
  status: 'draft',
  current_version_id: 'version-1',
};
const comparison: ClientComparisonRecord = {
  id: 'comparison-1',
  client_id: client.id,
  row_kind: 'period_summary',
  period_current: report.period,
  period_previous: null,
  metrics_current: {
    media_buying: { spend: 400, roas: 2, conversions: 20, cpa: 20 },
    social_media: { reach: 1200, engagement_rate: 4, follower_growth: null },
    seo: { completed_tasks: 5, on_time_rate: 100 },
  },
  metrics_previous: {},
  delta: {},
};
const emptySchemas: DraftProps['briefFieldSchemas'] = {
  media_buying: [], social_media: [], seo: [], interface: [], creation: [],
  branding: [], graphic_design: [], moderation: [],
};

function renderDraft(overrides: Partial<DraftProps> = {}) {
  const onApprove = vi.fn<DraftProps['onApprove']>().mockResolvedValue(undefined);
  const onClose = vi.fn<DraftProps['onClose']>();
  render(
    <MonthlyReportDraftView
      client={client}
      report={report}
      comparison={comparison}
      briefs={[]}
      tasks={[]}
      briefFieldSchemas={emptySchemas}
      canApprove
      onApprove={onApprove}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onApprove, onClose };
}

beforeEach(() => {
  metricsCard.mockClear();
});

describe('MonthlyReportDraftView', () => {
  it('shows the client, report status and period, and wires the close button', () => {
    const { onClose, onApprove } = renderDraft();

    const heading = screen.getByRole('heading', { name: /^Monthly Report Draft — Example Client/ });
    expect(within(heading).getByText('draft')).toBeInTheDocument();
    expect(screen.getByText(/^Period:/)).toHaveTextContent('Period: 2026-11');
    fireEvent.click(screen.getByRole('button', { name: '' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('passes saved current-period metrics to all three cards in flat mode for an unfiltered viewer', () => {
    renderDraft();

    expect(screen.getByRole('heading', { name: 'Performance This Period' })).toBeInTheDocument();
    expect(metricsCard.mock.calls).toEqual([
      [{ serviceKey: 'media_buying', title: 'Media Buying', current: comparison.metrics_current.media_buying, flat: true }],
      [{ serviceKey: 'social_media', title: 'Social Media', current: comparison.metrics_current.social_media, flat: true }],
      [{ serviceKey: 'seo', title: 'SEO (Delivery)', current: comparison.metrics_current.seo, flat: true }],
    ]);
  });

  it.each<{ filter: ServiceType[]; visible: ServiceType[] }>([
    { filter: ['seo'], visible: ['seo'] },
    { filter: ['media_buying', 'social_media'], visible: ['media_buying', 'social_media'] },
    { filter: [], visible: [] },
  ])('passes metrics only for services allowed by $filter', ({ filter, visible }) => {
    renderDraft({ viewerServiceFilter: filter });

    expect(metricsCard.mock.calls.map(([props]) => props.serviceKey)).toEqual(visible);
  });

  it('omits the performance section when there is no saved comparison', () => {
    renderDraft({ comparison: null });

    expect(screen.queryByRole('heading', { name: 'Performance This Period' })).not.toBeInTheDocument();
    expect(metricsCard).not.toHaveBeenCalled();
  });

  it('warns about legacy reports and does not include current task or brief data', () => {
    renderDraft({
      tasks: [{
        id: 'task-1', client_id: client.id, title: 'Current live task', description: '',
        created_by: 'user-1', status: 'completed', due_date: '2026-11-15', priority: 'medium',
      }],
      briefs: [{
        id: 'brief-1', client_id: client.id, service_type: 'seo', fields: { goal: 'Current live brief goal' },
        submitted_by: 'user-1', version: 1, custom_field_defs: [],
      }],
      briefFieldSchemas: { ...emptySchemas, seo: [{ key: 'goal', label: 'Goal', type: 'text' }] },
    });

    expect(screen.getByText(/Legacy report: the saved comparison above is preserved/)).toBeInTheDocument();
    expect(screen.queryByText('Current live task')).not.toBeInTheDocument();
    expect(screen.queryByText('Current live brief goal')).not.toBeInTheDocument();
  });

  it('prevents repeat approval while the callback is pending and restores the button when it finishes', async () => {
    const { onApprove } = renderDraft();
    let finishApproval!: () => void;
    onApprove.mockReturnValueOnce(new Promise<void>((resolve) => { finishApproval = resolve; }));

    fireEvent.click(screen.getByRole('button', { name: 'Approve & Mark Final' }));
    const pending = screen.getByRole('button', { name: 'Approving...' });
    expect(pending).toBeDisabled();
    fireEvent.click(pending);
    expect(onApprove).toHaveBeenCalledExactlyOnceWith();

    await act(async () => { finishApproval(); });
    expect(screen.getByRole('button', { name: 'Approve & Mark Final' })).toBeEnabled();
  });

  it('explains the approval restriction for a viewer without permission', () => {
    const { onApprove } = renderDraft({ canApprove: false });

    expect(screen.getByText(/Only the account's AM team\/leadership can approve/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('blocks approval of a draft without an immutable saved version even for an approver', () => {
    const { onApprove } = renderDraft({ report: { ...report, current_version_id: null } });

    expect(screen.getByText(/legacy draft cannot be approved.*no immutable saved content version/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('shows final status and omits approval actions for a finalized report', () => {
    renderDraft({ report: { ...report, status: 'final' } });

    const heading = screen.getByRole('heading', { name: /^Monthly Report Draft — Example Client/ });
    expect(within(heading).getByText('final')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/legacy draft cannot be approved/)).not.toBeInTheDocument();
  });
});
