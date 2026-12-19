// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientKpiOverview } from './ClientKpiOverview';
import type { DepartmentComparisonPanel } from './DepartmentComparisonPanel';
import { HeadOfTechnicalDashboard } from './HeadOfTechnicalDashboard';

type DashboardProps = ComponentProps<typeof HeadOfTechnicalDashboard>;
type KpiProps = ComponentProps<typeof ClientKpiOverview>;
type ComparisonProps = ComponentProps<typeof DepartmentComparisonPanel>;
const { kpiProps, comparisonProps } = vi.hoisted(() => ({
  kpiProps: vi.fn<(props: KpiProps) => void>(),
  comparisonProps: vi.fn<(props: ComparisonProps) => void>(),
}));

vi.mock('./ClientKpiOverview', () => ({
  ClientKpiOverview: (props: KpiProps) => {
    kpiProps(props);
    return <h2>Client KPI overview</h2>;
  },
}));

vi.mock('./DepartmentComparisonPanel', () => ({
  DepartmentComparisonPanel: (props: ComparisonProps) => {
    comparisonProps(props);
    return (
      <section>
        <h2>Department comparison</h2>
        {props.onEnsureSocialInsightsSince && (
          <button onClick={() => props.onEnsureSocialInsightsSince?.('2026-11-01')}>Load social history</button>
        )}
        {props.onEnsureSeoInsightsSince && (
          <button onClick={() => props.onEnsureSeoInsightsSince?.('2026-10-01')}>Load SEO history</button>
        )}
      </section>
    );
  },
}));

const data: DashboardProps = {
  clients: [
    { id: 'client-1', name: 'North Studio', status: 'active', services: ['seo'] },
    { id: 'client-2', name: 'Cedar Market', status: 'paused', services: ['branding'] },
  ],
  campaigns: [{ id: 'campaign-1', client_id: 'client-1', platform: 'meta', spend: 400, results: {}, date: '2026-12-01' }],
  tasks: [{
    id: 'task-1', client_id: 'client-1', title: 'Review metrics', description: '',
    created_by: 'user-1', status: 'todo', due_date: '2026-12-12', priority: 'medium',
  }],
  taskAssignees: [{ task_id: 'task-1', user_id: 'user-1' }],
  assignments: [{
    id: 'assignment-1', client_id: 'client-1', service_type: 'seo',
    team_lead_id: 'lead-1', agent_id: 'user-1', assigned_at: '2026-12-01T09:00:00Z',
  }],
  socialInsights: [{ id: 'social-1', client_id: 'client-1', platform: 'instagram', date: '2026-12-01', metrics: { reach: 200 } }],
  seoInsights: [{ id: 'seo-1', client_id: 'client-1', week_start_date: '2026-12-01', organic_traffic: 300 }],
  users: [{ id: 'user-1', name: 'Sara', role: 'seo_agent', auth_id: 'auth-sara' }],
};

beforeEach(() => {
  kpiProps.mockClear();
  comparisonProps.mockClear();
});

describe('HeadOfTechnicalDashboard', () => {
  it('renders the organization-wide KPI overview above the department comparison', () => {
    render(<HeadOfTechnicalDashboard {...data} />);

    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Client KPI overview', 'Department comparison',
    ]);
    expect(kpiProps.mock.lastCall?.[0].clients).toBe(data.clients);
  });

  it('forwards dashboard data to the comparison panel for the three technical services', () => {
    render(<HeadOfTechnicalDashboard {...data} />);

    const props = comparisonProps.mock.lastCall?.[0];
    expect(props?.services).toEqual(['media_buying', 'seo', 'social_media']);
    for (const dataset of ['clients', 'campaigns', 'tasks', 'taskAssignees', 'assignments', 'socialInsights', 'seoInsights', 'users'] as const) {
      expect(props?.[dataset]).toBe(data[dataset]);
    }
  });

  it('forwards the SEO and social history requests to their corresponding callbacks', () => {
    const onEnsureSocialInsightsSince = vi.fn();
    const onEnsureSeoInsightsSince = vi.fn();
    render(<HeadOfTechnicalDashboard
      {...data}
      onEnsureSocialInsightsSince={onEnsureSocialInsightsSince}
      onEnsureSeoInsightsSince={onEnsureSeoInsightsSince}
    />);

    fireEvent.click(screen.getByRole('button', { name: 'Load social history' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load SEO history' }));

    expect(onEnsureSocialInsightsSince).toHaveBeenCalledExactlyOnceWith('2026-11-01');
    expect(onEnsureSeoInsightsSince).toHaveBeenCalledExactlyOnceWith('2026-10-01');
  });

  it('still renders both panels when the history callbacks are omitted', () => {
    render(<HeadOfTechnicalDashboard {...data} />);

    expect(screen.getByRole('heading', { name: 'Client KPI overview' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Department comparison' })).toBeInTheDocument();
    expect(comparisonProps.mock.lastCall?.[0].onEnsureSocialInsightsSince).toBeUndefined();
    expect(comparisonProps.mock.lastCall?.[0].onEnsureSeoInsightsSince).toBeUndefined();
  });
});
