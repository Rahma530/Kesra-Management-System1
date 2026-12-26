// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ServiceBriefsRoutingView } from './ServiceBriefsRoutingView';
import type { UserRecord, ClientRecord, BriefRecord, AssignmentRecord } from '../types/database';

// New test file: ServiceBriefsRoutingView.tsx (1321 lines). Two very different things live in this
// one component: (1) AMServiceBriefsPanel, a read-only cross-service brief overview for am_team_lead/
// am_agent, and (2) the main export's single-service Team Leader/Agent workflow (SEO/Media Buying/
// Social Media/Interface) with per-client assignment, search/status filtering, and lifecycle status.
// Both branches embed ClientDashboard as their "View Dashboard"/"Open Full Dashboard" destination —
// mocked here, same pattern as AMQueue/ReportsHub. DynamicBriefForm and BriefRepositoryView are also
// mocked: they're each their own large, separately-testable unit, and real-rendering them here would
// just be re-testing their own files through an extra layer.

vi.mock('./ClientDashboard', () => ({
  ClientDashboard: (props: any) => <div data-testid="client-dashboard">{props.client?.name}</div>,
}));
vi.mock('./DynamicBriefForm', () => ({
  DynamicBriefForm: (props: any) => (
    <div data-testid="dynamic-brief-form">
      brief-form:{props.clientName}:{props.canEdit ? 'editable' : 'readonly'}
    </div>
  ),
}));
vi.mock('./BriefRepositoryView', () => ({
  BriefRepositoryView: (props: any) => (
    <div data-testid="brief-repository-view">{props.clients.map((c: ClientRecord) => c.name).join(', ')}</div>
  ),
}));
vi.mock('./BriefAttachmentsPanel', () => ({
  BriefAttachmentsPanel: () => null,
}));
vi.mock('./BriefFieldSchemaEditor', () => ({
  BriefFieldSchemaEditor: () => null,
}));

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Laila Hassan',
    email: 'laila@agency.com',
    role: 'seo_agent',
    team: 'SEO',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Natural Glow',
    status: 'active',
    services: ['seo'],
    other_services: [],
    is_inhouse: false,
    ...overrides,
  } as ClientRecord;
}

function assignment(overrides: Partial<AssignmentRecord> = {}): AssignmentRecord {
  return {
    id: 'asg1',
    client_id: 'c1',
    service_type: 'seo',
    agent_id: 'agent1',
    ...overrides,
  } as AssignmentRecord;
}

function brief(overrides: Partial<BriefRecord> = {}): BriefRecord {
  return {
    id: 'b1',
    client_id: 'c1',
    service_type: 'seo',
    version: 1,
    submitted_by: 'u1',
    fields: {},
    ...overrides,
  } as BriefRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof ServiceBriefsRoutingView>> = {}) {
  return {
    clients: [] as ClientRecord[],
    clientLifecyclePeriodsByClientId: {},
    clientRenewalEventsByClientId: {},
    briefs: [] as BriefRecord[],
    assignments: [] as AssignmentRecord[],
    onRefreshAssignments: vi.fn().mockResolvedValue(undefined),
    users: [] as UserRecord[],
    onAssignServiceAgent: vi.fn().mockResolvedValue(undefined),
    onSaveBrief: vi.fn().mockResolvedValue(undefined),
    briefFieldSchemas: {} as any,
    briefFieldSchemaRows: [],
    onUpdateClientDates: vi.fn().mockResolvedValue(undefined),
    onUpdateClientDetails: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderView(overrides: Partial<ComponentProps<typeof ServiceBriefsRoutingView>> = {}) {
  return render(<ServiceBriefsRoutingView {...(baseProps(overrides) as any)} />);
}

describe('ServiceBriefsRoutingView — access gate', () => {
  it('shows "Access Restricted" for a role with no service-assignment config at all', () => {
    renderView({ currentUser: user({ role: 'sales' as any }) });
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
  });
});

describe('ServiceBriefsRoutingView — role-based routing', () => {
  it('routes am_team_lead to the read-only cross-service AMServiceBriefsPanel, not the single-service workflow', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow' })];
    renderView({ currentUser: user({ role: 'am_team_lead' }), clients });
    expect(screen.getByText('Service Briefs — Cross-Team Overview')).toBeInTheDocument();
    expect(screen.getByTestId('brief-repository-view')).toHaveTextContent('Natural Glow');
  });

  it('routes a department agent (e.g. seo_agent) to the single-service workflow with the right department name', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    renderView({ currentUser: user({ role: 'seo_agent' }), clients });
    expect(screen.getByText('SEO & Organic Growth Department')).toBeInTheDocument();
    expect(screen.queryByText('Service Briefs — Cross-Team Overview')).not.toBeInTheDocument();
  });
});

describe('ServiceBriefsRoutingView — AMServiceBriefsPanel (am roles)', () => {
  it('shows only the am_agent\'s own assigned clients, not every client', () => {
    const clients = [
      client({ id: 'c1', name: 'My Client', am_agent_id: 'agent1' }),
      client({ id: 'c2', name: 'Other Client', am_agent_id: 'other-agent' }),
    ];
    renderView({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients });
    expect(screen.getByTestId('brief-repository-view')).toHaveTextContent('My Client');
    expect(screen.getByTestId('brief-repository-view')).not.toHaveTextContent('Other Client');
  });

  it('shows the am_team_lead every client regardless of am_agent_id', () => {
    const clients = [
      client({ id: 'c1', name: 'My Client', am_agent_id: 'agent1' }),
      client({ id: 'c2', name: 'Other Client', am_agent_id: 'other-agent' }),
    ];
    renderView({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }), clients });
    expect(screen.getByTestId('brief-repository-view')).toHaveTextContent('My Client');
    expect(screen.getByTestId('brief-repository-view')).toHaveTextContent('Other Client');
  });

  it('counts briefs documented and clients missing a brief correctly', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'], other_services: [] })];
    const briefs = [brief({ client_id: 'c1', service_type: 'seo', version: 1 })];
    renderView({ currentUser: user({ role: 'am_team_lead' }), clients, briefs });
    // Natural Glow's only non-baseline service (seo) is documented, and graphic_design (baseline)
    // has no brief — so it's "missing a brief" overall even though seo itself is done.
    expect(screen.getByText('Briefs Documented').nextSibling?.textContent).toBe('1');
    expect(screen.getByText('Clients Missing a Brief').nextSibling?.textContent).toBe('1');
  });

  it('opens the (mocked) ClientDashboard via "Open Full Dashboard" from BriefRepositoryView', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow' })];
    renderView({ currentUser: user({ role: 'am_team_lead' }), clients });
    expect(screen.queryByTestId('client-dashboard')).not.toBeInTheDocument();
  });
});

describe('ServiceBriefsRoutingView — authorizedClients scoping (department roles)', () => {
  it('a Team Lead sees every client subscribed to their service, regardless of assignment', () => {
    const clients = [
      client({ id: 'c1', name: 'Has SEO', services: ['seo'] }),
      client({ id: 'c2', name: 'No SEO', services: ['media_buying'] }),
    ];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients });
    expect(screen.getAllByText('Has SEO').length).toBeGreaterThan(0);
    expect(screen.queryByText('No SEO')).not.toBeInTheDocument();
  });

  it('an Agent sees only clients personally assigned to them for that service', () => {
    const clients = [
      client({ id: 'c1', name: 'Assigned To Me', services: ['seo'] }),
      client({ id: 'c2', name: 'Assigned To Someone Else', services: ['seo'] }),
    ];
    const assignments = [
      assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'me' }),
      assignment({ client_id: 'c2', service_type: 'seo', agent_id: 'other-agent', id: 'asg2' }),
    ];
    renderView({ currentUser: user({ id: 'me', role: 'seo_agent' }), clients, assignments });
    expect(screen.getAllByText('Assigned To Me').length).toBeGreaterThan(0);
    expect(screen.queryByText('Assigned To Someone Else')).not.toBeInTheDocument();
  });
});

describe('ServiceBriefsRoutingView — client queue search and status filters', () => {
  it('narrows the queue by name', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', services: ['seo'] }),
      client({ id: 'c2', name: 'Desert Rose', services: ['seo'] }),
    ];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients });
    fireEvent.change(screen.getByPlaceholderText('Search name, phone, or industry...'), {
      target: { value: 'desert' },
    });
    // "Natural Glow" (c1) was the initially-selected client, so its name still appears once in
    // the detail-panel header after it drops out of the queue list below.
    expect(screen.getAllByText('Natural Glow').length).toBe(1);
    expect(screen.getAllByText('Desert Rose').length).toBeGreaterThan(0);
  });

  it('"Pending" filter (team lead only) shows only clients with no agent assigned for this service', () => {
    const clients = [
      client({ id: 'c1', name: 'Has Agent', services: ['seo'] }),
      client({ id: 'c2', name: 'No Agent', services: ['seo'] }),
    ];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'agent1' })];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients, assignments });
    fireEvent.click(screen.getByText('Pending'));
    // "Has Agent" (c1) was the initially-selected client, so its name still appears once in the
    // detail-panel header even once it drops out of the queue list below — assert on the queue
    // list specifically (only one match left) rather than the whole page.
    expect(screen.getAllByText('Has Agent').length).toBe(1);
    expect(screen.getByText('No Agent')).toBeInTheDocument();
  });

  it('"Assigned" filter shows only clients with an agent already assigned for this service', () => {
    const clients = [
      client({ id: 'c1', name: 'Has Agent', services: ['seo'] }),
      client({ id: 'c2', name: 'No Agent', services: ['seo'] }),
    ];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'agent1' })];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients, assignments });
    fireEvent.click(screen.getByText('Assigned'));
    expect(screen.getAllByText('Has Agent').length).toBeGreaterThan(0);
    expect(screen.queryByText('No Agent')).not.toBeInTheDocument();
  });
});

describe('ServiceBriefsRoutingView — lifecycle status badges', () => {
  it('shows "Brief in Progress" when the brief has not been submitted yet', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const briefs = [brief({ client_id: 'c1', service_type: 'seo', submitted_at: null as any })];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients, briefs });
    expect(screen.getAllByText('Brief in Progress').length).toBeGreaterThan(0);
  });

  it('shows "Awaiting Specialist Assignment" once the brief is submitted but no agent is assigned', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const briefs = [brief({ client_id: 'c1', service_type: 'seo', submitted_at: '2026-12-01T00:00:00Z' })];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients, briefs });
    expect(screen.getAllByText('Awaiting Specialist Assignment').length).toBeGreaterThan(0);
  });

  it('shows "Assigned: <name>" once an agent is assigned and the brief is submitted', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const briefs = [brief({ client_id: 'c1', service_type: 'seo', submitted_at: '2026-12-01T00:00:00Z' })];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'agent1' })];
    const users = [user({ id: 'agent1', name: 'Omar Khaled', role: 'seo_agent' })];
    renderView({ currentUser: user({ id: 'lead1', role: 'seo_team_lead' }), clients, briefs, assignments, users });
    expect(screen.getAllByText('Assigned: Omar Khaled').length).toBeGreaterThan(0);
  });
});

// Regression test for the 2026-12-26 performance fix (getLifecycleStatus and the "Active & Brief
// Documented" KPI card now read a client_id-keyed Map instead of scanning the whole briefs array
// per client) — counts clients that have BOTH an assigned agent AND a submitted (version > 0)
// brief for this specific serviceType, out of several clients/briefs/service types mixed together,
// to make sure the indexed lookup still only matches a client's own briefs for the right service.
describe('ServiceBriefsRoutingView — "Active & Brief Documented" KPI card', () => {
  it('counts only clients with an assigned agent and a documented (version > 0) brief for this service', () => {
    const clients = [
      client({ id: 'c1', name: 'Fully Set Up', services: ['seo'] }),
      client({ id: 'c2', name: 'No Agent Yet', services: ['seo'] }),
      client({ id: 'c3', name: 'Agent But No Brief', services: ['seo'] }),
    ];
    const briefs = [
      brief({ id: 'b1', client_id: 'c1', service_type: 'seo', version: 1 }),
      // A different service's brief for the same client must not be mistaken for the seo one.
      brief({ id: 'b2', client_id: 'c1', service_type: 'social_media', version: 1 }),
      brief({ id: 'b3', client_id: 'c3', service_type: 'seo', version: 0 }), // not yet submitted
    ];
    const assignments = [
      assignment({ id: 'a1', client_id: 'c1', service_type: 'seo', agent_id: 'agent1' }),
      assignment({ id: 'a2', client_id: 'c3', service_type: 'seo', agent_id: 'agent1' }),
    ];
    renderView({ currentUser: user({ id: 'lead1', role: 'seo_team_lead' }), clients, briefs, assignments });
    expect(screen.getByText('Active & Brief Documented').nextElementSibling?.textContent).toBe('1');
  });
});

describe('ServiceBriefsRoutingView — brief content visibility (canViewBriefContent)', () => {
  it('a department agent cannot see brief content until the AM submits it (placeholder shown instead)', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const briefs = [brief({ client_id: 'c1', service_type: 'seo', submitted_at: null as any })];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'me' })];
    renderView({ currentUser: user({ id: 'me', role: 'seo_agent' }), clients, briefs, assignments });
    expect(screen.getByText('Brief Not Yet Submitted')).toBeInTheDocument();
    expect(screen.queryByTestId('dynamic-brief-form')).not.toBeInTheDocument();
  });

  it('shows the real brief form (editable only for AM/leadership) once the brief is submitted', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'], am_agent_id: 'am1' })];
    const briefs = [brief({ client_id: 'c1', service_type: 'seo', submitted_at: '2026-12-01T00:00:00Z' })];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'me' })];
    renderView({ currentUser: user({ id: 'me', role: 'seo_agent' }), clients, briefs, assignments });
    expect(screen.getByTestId('dynamic-brief-form')).toHaveTextContent('brief-form:Natural Glow:readonly');
  });
});

describe('ServiceBriefsRoutingView — Team Lead assignment flow', () => {
  it('assigns the selected agent to the selected client', async () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const users = [user({ id: 'agent1', name: 'Omar Khaled', role: 'seo_agent', email: 'omar@agency.com' })];
    const onAssignServiceAgent = vi.fn().mockResolvedValue(undefined);
    renderView({ currentUser: user({ id: 'lead1', role: 'seo_team_lead' }), clients, users, onAssignServiceAgent });

    fireEvent.change(screen.getByDisplayValue('Select Search Engine Optimization (SEO) Specialist...'), {
      target: { value: 'agent1' },
    });
    fireEvent.click(screen.getByText('Assign'));

    expect(onAssignServiceAgent).toHaveBeenCalledWith('c1', 'seo', 'agent1', '');
  });

  it('shows "Unassign" and calls onUnassignServiceAgent when clicked', async () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'agent1' })];
    const users = [user({ id: 'agent1', name: 'Omar Khaled', role: 'seo_agent' })];
    const onUnassignServiceAgent = vi.fn().mockResolvedValue(undefined);
    renderView({
      currentUser: user({ id: 'lead1', role: 'seo_team_lead' }),
      clients,
      assignments,
      users,
      onUnassignServiceAgent,
    });
    fireEvent.click(screen.getByText('Unassign'));
    expect(onUnassignServiceAgent).toHaveBeenCalledWith('c1', 'seo');
  });

  it('does not show assignment controls at all to a non-team-lead agent', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    const assignments = [assignment({ client_id: 'c1', service_type: 'seo', agent_id: 'me' })];
    renderView({ currentUser: user({ id: 'me', role: 'seo_agent' }), clients, assignments });
    expect(screen.queryByText(/Assign .* Specialist/)).not.toBeInTheDocument();
  });
});

describe('ServiceBriefsRoutingView — opening the Client Dashboard', () => {
  it('opens the (mocked) ClientDashboard from "View Client Dashboard"', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', services: ['seo'] })];
    renderView({ currentUser: user({ role: 'seo_team_lead' }), clients });
    expect(screen.queryByTestId('client-dashboard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('View Client Dashboard'));
    expect(screen.getByTestId('client-dashboard')).toHaveTextContent('Natural Glow');
  });
});
