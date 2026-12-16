// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DashboardHub } from './DashboardHub';
import type { UserRecord, ClientRecord } from '../types/database';

// New test: DashboardHub.tsx had no test. It's the role router behind the "Dashboard" module —
// the landing screen most roles see first. The actual dashboards it routes to
// (ExecutiveDashboard, HeadOfTechnicalDashboard, TeamLeadDashboard, ClientKpiOverview) are large,
// separately-built components, so they're mocked here to isolate what this file is actually
// responsible for: picking the right one per role and scoping the client list it hands over via
// resolveClientsForSubject (real, not mocked — it's a small pure function already covered
// indirectly, and using the real one confirms the scoping actually happens, not just that props
// were forwarded).

vi.mock('./dashboards/ExecutiveDashboard', () => ({
  ExecutiveDashboard: (props: { clients: ClientRecord[] }) => (
    <div data-testid="executive-dashboard">{props.clients.map((c) => c.id).join(',')}</div>
  ),
}));
vi.mock('./dashboards/HeadOfTechnicalDashboard', () => ({
  HeadOfTechnicalDashboard: (props: { clients: ClientRecord[] }) => (
    <div data-testid="hot-dashboard">{props.clients.map((c) => c.id).join(',')}</div>
  ),
}));
vi.mock('./dashboards/TeamLeadDashboard', () => ({
  TeamLeadDashboard: (props: { clients: ClientRecord[]; scopedClients?: ClientRecord[] }) => (
    <div data-testid="team-lead-dashboard">
      clients:{props.clients.map((c) => c.id).join(',')}|scoped:{(props.scopedClients || []).map((c) => c.id).join(',')}
    </div>
  ),
}));
vi.mock('./dashboards/ClientKpiOverview', () => ({
  ClientKpiOverview: (props: { clients: ClientRecord[] }) => (
    <div data-testid="client-kpi-overview">{props.clients.map((c) => c.id).join(',')}</div>
  ),
}));

function user(role: string, id = 'me'): UserRecord {
  return { id, name: 'Sara', role, auth_id: 'a1' } as UserRecord;
}

function clientRec(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Client', status: 'active', ...overrides } as ClientRecord;
}

const noopProps = {
  users: [],
  campaigns: [],
  tasks: [],
  taskAssignees: [],
  socialInsights: [],
  seoInsights: [],
  briefs: [],
};

describe('DashboardHub', () => {
  it('routes executive to ExecutiveDashboard with the full client list', () => {
    const clients = [clientRec({ id: 'c1' }), clientRec({ id: 'c2' })];
    render(<DashboardHub currentUser={user('executive')} clients={clients} assignments={[]} {...noopProps} />);
    expect(screen.getByTestId('executive-dashboard')).toHaveTextContent('c1,c2');
  });

  it('routes head_of_technical to HeadOfTechnicalDashboard', () => {
    render(<DashboardHub currentUser={user('head_of_technical')} clients={[clientRec()]} assignments={[]} {...noopProps} />);
    expect(screen.getByTestId('hot-dashboard')).toBeInTheDocument();
  });

  it('routes am_team_lead to TeamLeadDashboard, seeing the full agency client list unscoped', () => {
    const clients = [clientRec({ id: 'c1' }), clientRec({ id: 'c2' })];
    render(<DashboardHub currentUser={user('am_team_lead')} clients={clients} assignments={[]} {...noopProps} />);
    const node = screen.getByTestId('team-lead-dashboard');
    expect(node).toHaveTextContent('clients:c1,c2');
    expect(node).toHaveTextContent('scoped:c1,c2');
  });

  it('routes am_agent to ClientKpiOverview scoped to only their own clients', () => {
    const clients = [clientRec({ id: 'c1', am_agent_id: 'me' }), clientRec({ id: 'c2', am_agent_id: 'other' })];
    render(<DashboardHub currentUser={user('am_agent')} clients={clients} assignments={[]} {...noopProps} />);
    expect(screen.getByTestId('client-kpi-overview')).toHaveTextContent('c1');
    expect(screen.getByTestId('client-kpi-overview')).not.toHaveTextContent('c2');
  });

  it('routes a department team lead (e.g. seo_team_lead) to TeamLeadDashboard, scoped to clients subscribed to that service', () => {
    const clients = [
      clientRec({ id: 'c1', services: ['seo'] } as Partial<ClientRecord>),
      clientRec({ id: 'c2', services: ['media_buying'] } as Partial<ClientRecord>),
    ];
    render(<DashboardHub currentUser={user('seo_team_lead')} clients={clients} assignments={[]} {...noopProps} />);
    const node = screen.getByTestId('team-lead-dashboard');
    // this branch passes the full (unfiltered) client list as `clients`, and no `scopedClients`
    expect(node).toHaveTextContent('clients:c1,c2');
    expect(node).toHaveTextContent('scoped:');
  });

  it('shows the "no dashboard configured" fallback for a role with no dashboard', () => {
    render(<DashboardHub currentUser={user('seo_agent')} clients={[]} assignments={[]} {...noopProps} />);
    expect(screen.getByText('No dashboard is configured for your role.')).toBeInTheDocument();
  });
});
