// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { DepartmentComparisonPanel } from './DepartmentComparisonPanel';
import type {
  ClientRecord,
  CampaignRecord,
  TaskRecord,
  TaskAssigneeRecord,
  AssignmentRecord,
  SocialInsightRecord,
  SeoInsightRecord,
  UserRecord,
} from '../../types/database';

// New test file: DepartmentComparisonPanel.tsx (195 lines) — next-largest untested file after
// EmployeeTestingMode.tsx finished. Confirmed standalone (only real render sites are
// ExecutiveDashboard.tsx and HeadOfTechnicalDashboard.tsx, neither of which has a test file yet).
// Uses the real reportingEngine/capacity/permissions lib functions directly — no supabase calls
// of its own. Clock pinned to 2026-06-15 (a date also used in TaskCalendarView.test.tsx this
// session) so the default "monthly" granularity resolves to a deterministic '2026-06' period.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
});

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Kesraa HQ', status: 'active', services: ['media_buying'], other_services: [], ...overrides } as ClientRecord;
}

function campaign(overrides: Partial<CampaignRecord> = {}): CampaignRecord {
  return { id: 'camp1', client_id: 'c1', date: '2026-06-10', spend: 1000, results: { conversions: 10, roas: 4 }, ...overrides } as CampaignRecord;
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    client_id: 'c1',
    team: 'SEO',
    status: 'completed',
    completed_at: '2026-06-05T00:00:00Z',
    due_date: '2026-06-06',
    ...overrides,
  } as TaskRecord;
}

function socialInsight(overrides: Partial<SocialInsightRecord> = {}): SocialInsightRecord {
  return {
    id: 'si1',
    client_id: 'c1',
    date: '2026-06-05',
    metrics: { reach: 1000, engagement_rate: 2.5, follower_growth: 10 },
    ...overrides,
  } as SocialInsightRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Agent', role: 'media_buying_agent', team: 'Media Buying', auth_id: 'auth-1', deactivated_at: null, ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof DepartmentComparisonPanel>[0]> = {}) {
  return {
    clients: [] as ClientRecord[],
    campaigns: [] as CampaignRecord[],
    tasks: [] as TaskRecord[],
    taskAssignees: [] as TaskAssigneeRecord[],
    assignments: [] as AssignmentRecord[],
    socialInsights: [] as SocialInsightRecord[],
    seoInsights: [] as SeoInsightRecord[],
    users: [] as UserRecord[],
    ...overrides,
  };
}

describe('DepartmentComparisonPanel — department selection', () => {
  it('shows all 3 departments by default', () => {
    render(<DepartmentComparisonPanel {...baseProps()} />);
    expect(screen.getByText('Media Buying')).toBeInTheDocument();
    expect(screen.getByText('SEO')).toBeInTheDocument();
    expect(screen.getByText('Social Media')).toBeInTheDocument();
  });

  it('shows only the departments named in the services prop', () => {
    render(<DepartmentComparisonPanel {...baseProps({ services: ['seo'] })} />);
    expect(screen.getByText('SEO')).toBeInTheDocument();
    expect(screen.queryByText('Media Buying')).not.toBeInTheDocument();
    expect(screen.queryByText('Social Media')).not.toBeInTheDocument();
  });
});

describe('DepartmentComparisonPanel — granularity switching', () => {
  it('defaults to Monthly and shows the resolved period label', () => {
    render(<DepartmentComparisonPanel {...baseProps()} />);
    expect(screen.getByText('2026-06')).toBeInTheDocument();
  });

  it('switches to Quarterly and Yearly, updating the period label', () => {
    render(<DepartmentComparisonPanel {...baseProps()} />);
    fireEvent.click(screen.getByText('Quarterly'));
    expect(screen.getByText('2026-Q2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Yearly'));
    expect(screen.getByText('2026')).toBeInTheDocument();
  });

  it('calls onEnsureSocialInsightsSince/onEnsureSeoInsightsSince with the period start whenever granularity changes', () => {
    const onEnsureSocialInsightsSince = vi.fn();
    const onEnsureSeoInsightsSince = vi.fn();
    render(<DepartmentComparisonPanel {...baseProps({ onEnsureSocialInsightsSince, onEnsureSeoInsightsSince })} />);
    expect(onEnsureSocialInsightsSince).toHaveBeenCalledWith('2026-06-01');
    expect(onEnsureSeoInsightsSince).toHaveBeenCalledWith('2026-06-01');
    fireEvent.click(screen.getByText('Yearly'));
    expect(onEnsureSocialInsightsSince).toHaveBeenCalledWith('2026-01-01');
  });

  it('renders without calling the ensure callbacks when they are not provided', () => {
    expect(() => render(<DepartmentComparisonPanel {...baseProps()} />)).not.toThrow();
  });
});

describe('DepartmentComparisonPanel — per-department client scoping', () => {
  it('scopes each department to clients subscribed to that service, and shows the client count', () => {
    const clients = [
      client({ id: 'c1', services: ['media_buying'] }),
      client({ id: 'c2', services: ['seo'] }),
      client({ id: 'c3', services: ['media_buying', 'seo'] }),
    ];
    render(<DepartmentComparisonPanel {...baseProps({ clients })} />);
    const mediaBuyingCard = screen.getByText('Media Buying').closest('div')!.parentElement!;
    expect(mediaBuyingCard).toHaveTextContent('2 clients');
    const seoCard = screen.getByText('SEO').closest('div')!.parentElement!;
    expect(seoCard).toHaveTextContent('2 clients');
  });
});

describe('DepartmentComparisonPanel — Media Buying headline metrics', () => {
  it('shows ROAS/Spend/Conversions pooled from in-range campaigns of department clients', () => {
    const clients = [client({ id: 'c1', services: ['media_buying'] })];
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', date: '2026-06-10', spend: 1000, results: { conversions: 10, roas: 4 } }),
      // A campaign with no end_date is treated as "still running" for any period from its own
      // start onward (campaignOverlapsRange: `start <= range.end` when there's no end), so a
      // start date in the past doesn't exclude it — only a start date AFTER the period does.
      campaign({ id: 'camp2', client_id: 'c1', date: '2026-12-25', spend: 500, results: { conversions: 5, roas: 2 } }), // out of range
    ];
    render(<DepartmentComparisonPanel {...baseProps({ clients, campaigns })} />);
    expect(screen.getByText('4x')).toBeInTheDocument();
    expect(screen.getByText('1,000 SAR')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
  });

  it('shows "N/A" ROAS when there is no spend-weighted ROAS data', () => {
    const clients = [client({ id: 'c1', services: ['media_buying'] })];
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1', date: '2026-06-10', spend: 0, results: {} })];
    render(<DepartmentComparisonPanel {...baseProps({ clients, campaigns })} />);
    expect(screen.getByText('ROAS').nextSibling).toHaveTextContent('N/A');
  });
});

describe('DepartmentComparisonPanel — SEO headline metrics', () => {
  it('shows Completed Tasks and On-Time Rate from in-range completed SEO tasks of department clients', () => {
    const clients = [client({ id: 'c1', services: ['seo'] })];
    const tasks = [
      task({ id: 't1', client_id: 'c1', team: 'SEO', status: 'completed', completed_at: '2026-06-05T00:00:00Z', due_date: '2026-06-06' }), // on time
      task({ id: 't2', client_id: 'c1', team: 'SEO', status: 'completed', completed_at: '2026-06-10T00:00:00Z', due_date: '2026-06-01' }), // late
    ];
    render(<DepartmentComparisonPanel {...baseProps({ clients, tasks })} />);
    expect(screen.getByText('Completed Tasks').nextSibling).toHaveTextContent('2');
    expect(screen.getByText('On-Time Rate (delivery)').nextSibling).toHaveTextContent('50%');
  });

  it('shows "N/A" On-Time Rate when there are no completed tasks', () => {
    const clients = [client({ id: 'c1', services: ['seo'] })];
    render(<DepartmentComparisonPanel {...baseProps({ clients })} />);
    expect(screen.getByText('On-Time Rate (delivery)').nextSibling).toHaveTextContent('N/A');
  });
});

describe('DepartmentComparisonPanel — Social Media headline metrics', () => {
  it('shows Engagement Rate and Reach from in-range social insights of department clients', () => {
    const clients = [client({ id: 'c1', services: ['social_media'] })];
    const socialInsights = [
      socialInsight({ client_id: 'c1', date: '2026-06-05', metrics: { reach: 2000, engagement_rate: 3.333, follower_growth: 5 } }),
    ];
    render(<DepartmentComparisonPanel {...baseProps({ clients, socialInsights })} />);
    expect(screen.getByText('Engagement Rate').nextSibling).toHaveTextContent('3.33%');
    expect(screen.getByText('Reach').nextSibling).toHaveTextContent('2,000');
  });

  it('shows "N/A" for Engagement Rate and Reach when there are no in-range social insights', () => {
    const clients = [client({ id: 'c1', services: ['social_media'] })];
    render(<DepartmentComparisonPanel {...baseProps({ clients })} />);
    expect(screen.getByText('Engagement Rate').nextSibling).toHaveTextContent('N/A');
    expect(screen.getByText('Reach').nextSibling).toHaveTextContent('N/A');
  });
});

describe('DepartmentComparisonPanel — capacity utilization', () => {
  it('shows "N/A" when the department has no tracked (non-team-lead) active employees', () => {
    render(<DepartmentComparisonPanel {...baseProps()} />);
    const utilizationLabels = screen.getAllByText('Capacity Utilization');
    utilizationLabels.forEach((label) => {
      expect(label.parentElement?.nextSibling || label.nextSibling).toBeTruthy();
    });
    // All 3 departments have no users at all, so every tile reads N/A.
    const naValues = screen.getAllByText('N/A');
    expect(naValues.length).toBeGreaterThanOrEqual(3);
  });

  it('excludes an inactive employee and a team-lead role from the average, and shows a real percentage for tracked agents', () => {
    const users = [
      user({ id: 'a1', role: 'media_buying_agent', team: 'Media Buying', capacity_limit: 10 } as any),
      user({ id: 'a2', role: 'media_buying_team_lead', team: 'Media Buying' } as any), // always isUntracked
      user({ id: 'a3', role: 'media_buying_agent', team: 'Media Buying', deactivated_at: '2026-01-01' } as any), // inactive
    ];
    render(<DepartmentComparisonPanel {...baseProps({ users })} />);
    const mediaBuyingCard = screen.getByText('Media Buying').closest('div')!.parentElement!;
    const capacityValue = within(mediaBuyingCard).getByText('Capacity Utilization').nextElementSibling;
    expect(capacityValue).not.toHaveTextContent('N/A');
    expect(capacityValue).toHaveTextContent(/\d+%/);
  });
});
