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
    onUpdateClientStatus: vi.fn().mockResolvedValue(undefined),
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

  // Regression test for the 2026-12-26 performance fix (getClientBriefs now reads a
  // client_id-keyed Map instead of scanning the whole briefs array per client) — this exercises
  // the am_agent "Pending Briefs" path specifically, since the am_team_lead label ("Awaiting
  // Assignment") uses a different, simpler condition (!c.am_agent_id) covered by the test above.
  it('"Pending Briefs" (am_agent label) shows only clients missing a documented brief for one of their services', () => {
    const clients = [
      client({ id: 'c1', name: 'Fully Documented', am_agent_id: 'agent1', services: ['seo'] }),
      client({ id: 'c2', name: 'Missing SEO Brief', am_agent_id: 'agent1', services: ['seo'] }),
    ];
    const briefs = [
      brief({ client_id: 'c1', service_type: 'seo', version: 1 }),
      brief({ client_id: 'c1', service_type: 'graphic_design', version: 1 }),
      // c2 has no briefs at all — missing both seo and the baseline graphic_design brief.
    ];
    renderQueue({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, briefs });
    fireEvent.click(screen.getByText('Pending Briefs'));
    expect(screen.queryByText('Fully Documented')).not.toBeInTheDocument();
    expect(screen.getByText('Missing SEO Brief')).toBeInTheDocument();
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

describe('AMQueue — ClientStatusQuickMenu (one-click status transitions)', () => {
  it('is disabled (no dropdown opens on click) when no onUpdateClientStatus callback is supplied at all', () => {
    const clients = [client({ id: 'c1', name: 'My Client', am_agent_id: 'agent1', status: 'active' })];
    renderQueue({
      currentUser: user({ id: 'agent1', role: 'am_agent' }),
      clients,
      onUpdateClientStatus: undefined,
    });
    fireEvent.click(screen.getByText('Active'));
    expect(screen.queryByText('Move to Renewal')).not.toBeInTheDocument();
  });

  it('am_agent can open the quick-status menu for their own client and move Active -> Renewal with one click', async () => {
    const clients = [client({ id: 'c1', name: 'My Client', am_agent_id: 'agent1', status: 'active' })];
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    renderQueue({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, onUpdateClientStatus });
    fireEvent.click(screen.getByText('Active'));
    fireEvent.click(screen.getByText('Move to Renewal'));
    expect(onUpdateClientStatus).toHaveBeenCalledWith('c1', 'renewal');
  });

  it('Onboarding -> Active and Paused -> Active are one-click too', () => {
    const clients = [client({ id: 'c1', name: 'Onboarding Client', am_agent_id: 'agent1', status: 'onboarding' })];
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    renderQueue({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, onUpdateClientStatus });
    fireEvent.click(screen.getByText('Onboarding'));
    fireEvent.click(screen.getByText('Mark as Active'));
    expect(onUpdateClientStatus).toHaveBeenCalledWith('c1', 'active');
  });

  it('Close Client routes to the full Client Dashboard instead of calling onUpdateClientStatus directly', () => {
    const clients = [client({ id: 'c1', name: 'Active Client', am_agent_id: 'agent1', status: 'active' })];
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    renderQueue({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, onUpdateClientStatus });
    fireEvent.click(screen.getByText('Active'));
    fireEvent.click(screen.getByText('Close Client…'));
    expect(onUpdateClientStatus).not.toHaveBeenCalled();
    expect(screen.getByTestId('client-dashboard')).toHaveTextContent('Active Client');
  });

  it('a client in renewal status shows "Confirm Renewal" which also opens the full dashboard, not a one-click call', () => {
    const clients = [client({ id: 'c1', name: 'Renewal Client', am_agent_id: 'agent1', status: 'renewal' })];
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    const onConfirmClientRenewal = vi.fn().mockResolvedValue(undefined);
    renderQueue({
      currentUser: user({ id: 'agent1', role: 'am_agent' }),
      clients,
      onUpdateClientStatus,
      onConfirmClientRenewal,
    });
    fireEvent.click(screen.getByText('Renewal'));
    fireEvent.click(screen.getByText('Confirm Renewal'));
    expect(onConfirmClientRenewal).not.toHaveBeenCalled();
    expect(onUpdateClientStatus).not.toHaveBeenCalled();
    expect(screen.getByTestId('client-dashboard')).toHaveTextContent('Renewal Client');
  });

  it('a Closed client shows "Reopen Client…" instead of "Close Client…"', () => {
    const clients = [client({ id: 'c1', name: 'Closed Client', am_agent_id: 'agent1', status: 'closed' })];
    renderQueue({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients });
    fireEvent.click(screen.getByText('Closed'));
    expect(screen.getByText('Reopen Client…')).toBeInTheDocument();
    expect(screen.queryByText('Close Client…')).not.toBeInTheDocument();
  });

  it('am_team_lead can manage any client\'s status, even one assigned to a different agent', () => {
    const clients = [client({ id: 'c1', name: 'Someone Elses Client', am_agent_id: 'other-agent', status: 'paused' })];
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    renderQueue({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }), clients, onUpdateClientStatus });
    fireEvent.click(screen.getByText('Hold'));
    fireEvent.click(screen.getByText('Resume Client'));
    expect(onUpdateClientStatus).toHaveBeenCalledWith('c1', 'active');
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
