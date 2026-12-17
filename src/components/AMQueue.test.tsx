// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AMQueue } from './AMQueue';
import type { UserRecord, ClientRecord, BriefRecord } from '../types/database';

// New test file: AMQueue.tsx (1839 lines) — "Client Onboarding & Reception" / "My Assigned
// Clients". Embeds ClientDashboard.tsx (~4440 lines, its own future dedicated test target) as the
// row-click/"View Dashboard" destination, so that's mocked here (the same "mock the large embedded
// child" pattern used for ReportsHub.tsx's ReportDraftWorkspace/ComparisonDisplay earlier). This
// batch covers AMQueue's OWN real, unmocked logic: the access gate, visible-client scoping
// (am_agent vs. am_team_lead, inhouse clients excluded), the Client Portfolio table's full filter
// chain (search/status/company/missing-dates/pending-briefs/documented-briefs/renewal-soon) and its
// 3 sort modes (including localStorage persistence), and the clickable Overview Stats Bar cards
// that drive those same filters. Drag-and-drop reorder, the Board view, and the Merge Clients flow
// are left for a later batch.

vi.mock('./ClientDashboard', () => ({
  ClientDashboard: (props: any) => <div data-testid="client-dashboard">{props.client?.name}</div>,
}));
vi.mock('./ClientKanbanColumn', () => ({
  ClientKanbanColumn: (props: any) => <div data-testid={`kanban-${props.status}`}>{props.clients.length}</div>,
}));
vi.mock('./MergeClientsModal', () => ({
  MergeClientsModal: () => null,
}));

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    email: 'sara@agency.com',
    role: 'am_agent',
    team: 'Account Management',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Natural Glow',
    status: 'active',
    is_inhouse: false,
    start_date: '2026-01-01',
    renewal_date: '2027-01-01',
    created_at: '2026-01-01T10:00:00Z',
    ...overrides,
  } as ClientRecord;
}

function brief(overrides: Partial<BriefRecord> = {}): BriefRecord {
  return {
    id: 'b1',
    client_id: 'c1',
    service_type: 'social_media',
    version: 1,
    submitted_by: 'u1',
    fields: {},
    ...overrides,
  } as BriefRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof AMQueue>> = {}) {
  return {
    clients: [] as ClientRecord[],
    clientLifecyclePeriodsByClientId: {},
    clientRenewalEventsByClientId: {},
    users: [] as UserRecord[],
    briefs: [] as BriefRecord[],
    onRefreshAssignments: vi.fn().mockResolvedValue(undefined),
    onAssignAMAgent: vi.fn().mockResolvedValue(undefined),
    onAssignServiceAgent: vi.fn().mockResolvedValue(undefined),
    onSaveBrief: vi.fn().mockResolvedValue(undefined),
    briefFieldSchemas: {} as any,
    briefFieldSchemaRows: [],
    onUpdateClientDates: vi.fn().mockResolvedValue(undefined),
    onUpdateClientDetails: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderQueue(overrides: Partial<ComponentProps<typeof AMQueue>> = {}) {
  return render(<AMQueue {...(baseProps(overrides) as any)} />);
}

beforeEach(() => {
  window.localStorage.clear();
  // jsdom has no scrollIntoView implementation; every stats-bar card click calls it unconditionally.
  Element.prototype.scrollIntoView = vi.fn();
});

describe('AMQueue — access gate', () => {
  it('blocks a role that is not AM/executive/head_of_technical', () => {
    renderQueue({ currentUser: user({ role: 'seo_agent' as any }) });
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
  });

  it('renders the portfolio for an am_agent', () => {
    renderQueue({ currentUser: user({ role: 'am_agent' }), clients: [client()] });
    expect(screen.queryByText('Access Restricted')).not.toBeInTheDocument();
    expect(screen.getByText('My Assigned Clients')).toBeInTheDocument();
  });
});

describe('AMQueue — visible-client scoping', () => {
  it('shows an am_agent only their own assigned clients, excluding another agent\'s', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' }),
      client({ id: 'c2', name: 'Other Client', am_agent_id: 'other-agent' }),
    ];
    renderQueue({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients });
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.queryByText('Other Client')).not.toBeInTheDocument();
  });

  it('shows an am_team_lead every external client, regardless of am_agent_id', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' }),
      client({ id: 'c2', name: 'Other Client', am_agent_id: 'other-agent' }),
    ];
    renderQueue({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }), clients });
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.getByText('Other Client')).toBeInTheDocument();
  });

  it('excludes an inhouse client (is_inhouse: true) from the portfolio entirely, even for a team lead', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow' }),
      client({ id: 'c2', name: 'Kesraa Internal', is_inhouse: true }),
    ];
    renderQueue({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }), clients });
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.queryByText('Kesraa Internal')).not.toBeInTheDocument();
  });
});

describe('AMQueue — Client Portfolio filtering', () => {
  it('narrows the table by a client-name search', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow' }),
      client({ id: 'c2', name: 'Desert Rose' }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.change(screen.getByPlaceholderText('Search name or phone...'), { target: { value: 'desert' } });
    expect(screen.queryByText('Natural Glow')).not.toBeInTheDocument();
    expect(screen.getByText('Desert Rose')).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === 'STRONG' && el.textContent === '1')).toBeInTheDocument();
  });

  it('filters by status via the status <select>', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', status: 'active' }),
      client({ id: 'c2', name: 'New Signup', status: 'onboarding' }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.change(screen.getByDisplayValue(/All \(/), { target: { value: 'onboarding' } });
    expect(screen.queryByText('Natural Glow')).not.toBeInTheDocument();
    expect(screen.getByText('New Signup')).toBeInTheDocument();
  });

  it('"Clients with Missing Dates" card toggles a filter to only clients missing start_date/renewal_date', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', start_date: '2026-01-01', renewal_date: '2027-01-01' }),
      client({ id: 'c2', name: 'Incomplete Co', start_date: null as any, renewal_date: null as any }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.click(screen.getByText('Clients with Missing Dates'));
    expect(screen.queryByText('Natural Glow')).not.toBeInTheDocument();
    expect(screen.getByText('Incomplete Co')).toBeInTheDocument();
    // Clicking again clears it.
    fireEvent.click(screen.getByText('Clients with Missing Dates'));
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
  });

  it('"Documented Briefs" card shows only clients with at least one submitted brief', () => {
    const clients = [
      client({ id: 'c1', name: 'Has A Brief' }),
      client({ id: 'c2', name: 'No Briefs Yet' }),
    ];
    const briefs = [brief({ client_id: 'c1' })];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients, briefs });
    fireEvent.click(screen.getByText('Documented Briefs'));
    expect(screen.getByText('Has A Brief')).toBeInTheDocument();
    expect(screen.queryByText('No Briefs Yet')).not.toBeInTheDocument();
  });

  it('"Awaiting Assignment" (team lead label for Pending Briefs) shows only clients with no am_agent_id', () => {
    const clients = [
      client({ id: 'c1', name: 'Assigned Co', am_agent_id: 'agent1' }),
      client({ id: 'c2', name: 'Unassigned Co', am_agent_id: null as any }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.click(screen.getByText('Awaiting Assignment'));
    expect(screen.queryByText('Assigned Co')).not.toBeInTheDocument();
    expect(screen.getByText('Unassigned Co')).toBeInTheDocument();
  });

  it('"Renewals Due Soon" shows only clients whose renewal_date falls within the next 7 days', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const clients = [
      client({ id: 'c1', name: 'Renewing Soon', renewal_date: '2026-12-20', status: 'active' }),
      client({ id: 'c2', name: 'Renewing Later', renewal_date: '2027-06-01', status: 'active' }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.click(screen.getByText('Renewals Due Soon'));
    expect(screen.getByText('Renewing Soon')).toBeInTheDocument();
    expect(screen.queryByText('Renewing Later')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});

describe('AMQueue — Client Portfolio sort modes', () => {
  it('"Status" sort keeps Closed clients at the bottom regardless of join date', () => {
    const clients = [
      client({ id: 'c1', name: 'Closed Co', status: 'closed', created_at: '2026-06-01T00:00:00Z' }),
      client({ id: 'c2', name: 'Active Co', status: 'active', created_at: '2026-01-01T00:00:00Z' }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    const rows = screen.getAllByText(/Co$/).map((el) => el.textContent);
    expect(rows.indexOf('Active Co')).toBeLessThan(rows.indexOf('Closed Co'));
  });

  it('"Newest First" orders same-status clients by created_at descending', () => {
    const clients = [
      client({ id: 'c1', name: 'Older Co', status: 'active', created_at: '2026-01-01T00:00:00Z' }),
      client({ id: 'c2', name: 'Newer Co', status: 'active', created_at: '2026-06-01T00:00:00Z' }),
    ];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.click(screen.getByText('Newest First'));
    const rows = screen.getAllByText(/Co$/).map((el) => el.textContent);
    expect(rows.indexOf('Newer Co')).toBeLessThan(rows.indexOf('Older Co'));
  });

  it('remembers the chosen sort mode in localStorage across remounts', () => {
    const clients = [client()];
    const { unmount } = renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    fireEvent.click(screen.getByRole('button', { name: 'Manual' }));
    expect(window.localStorage.getItem('amqueue_portfolio_sort_mode')).toBe('manual');
    unmount();

    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    // The active sort-mode button gets the purple "selected" background; re-reads from
    // localStorage on mount, so "Manual" (not the "status" default) should start selected.
    const manualButton = screen.getByRole('button', { name: 'Manual' });
    expect(manualButton.style.background).toBe('var(--purple-light)');
  });
});

describe('AMQueue — opening the Client Dashboard', () => {
  it('opens the (mocked) ClientDashboard when a portfolio row is clicked', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow' })];
    renderQueue({ currentUser: user({ role: 'am_team_lead' }), clients });
    expect(screen.queryByTestId('client-dashboard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Natural Glow'));
    expect(screen.getByTestId('client-dashboard')).toHaveTextContent('Natural Glow');
  });
});
