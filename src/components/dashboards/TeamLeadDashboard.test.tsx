// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TeamLeadDashboard } from './TeamLeadDashboard';
import type { AssignmentRecord, BriefRecord, ClientRecord, TaskRecord, UserRecord } from '../../types/database';

// New test file: TeamLeadDashboard.tsx (221 lines) — next-largest untested file after
// ClientPortalLogin.tsx finished. Confirmed standalone (mocked as a stub child in
// DashboardHub.test.tsx; other mentions are explanatory comments). Mocks `./ClientKpiOverview`
// (has its own dedicated test file), same "mock the large embedded child" pattern used elsewhere.
// Uses the real resolveClientsForSubject/getUserCapacityData/isActiveEmployee/isPausedClient/
// getClientServices lib functions — no supabase calls of its own.
vi.mock('./ClientKpiOverview', () => ({
  ClientKpiOverview: ({ clients }: any) => <div data-testid="mock-kpi-overview">{clients.length} clients</div>,
}));

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Kesraa HQ',
    status: 'active',
    renewal_date: null,
    am_agent_id: null,
    services: ['seo'],
    other_services: [],
    ...overrides,
  } as ClientRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Agent',
    role: 'media_buying_team_lead',
    auth_id: 'auth-1',
    deactivated_at: null,
    ...overrides,
  } as UserRecord;
}

function brief(overrides: Partial<BriefRecord> = {}): BriefRecord {
  return { id: 'b1', client_id: 'c1', service_type: 'media_buying', version: 1, ...overrides } as BriefRecord;
}

function baseProps(overrides: Partial<Parameters<typeof TeamLeadDashboard>[0]> = {}) {
  return {
    currentUser: user(),
    users: [],
    clients: [],
    assignments: [],
    tasks: [],
    taskAssignees: [],
    briefs: [],
    onNavigateToModule: vi.fn(),
    ...overrides,
  };
}

describe('TeamLeadDashboard — unconfigured role', () => {
  it('shows a fallback message for a role with no dashboard config', () => {
    render(<TeamLeadDashboard {...baseProps({ currentUser: user({ role: 'executive' }) })} />);
    expect(screen.getByText('No dashboard configured for this role.')).toBeInTheDocument();
  });
});

describe('TeamLeadDashboard — AM team lead vs department team lead', () => {
  it('shows the ClientKpiOverview and hides the "Active Clients" tile only for am_team_lead', () => {
    const { rerender } = render(
      <TeamLeadDashboard {...baseProps({ currentUser: user({ role: 'am_team_lead' }), clients: [client()] })} />
    );
    expect(screen.getByTestId('mock-kpi-overview')).toBeInTheDocument();
    expect(screen.queryByText('Active Clients')).not.toBeInTheDocument();

    rerender(
      <TeamLeadDashboard {...baseProps({ currentUser: user({ role: 'media_buying_team_lead' }), clients: [client()] })} />
    );
    expect(screen.queryByTestId('mock-kpi-overview')).not.toBeInTheDocument();
    expect(screen.getByText('Active Clients')).toBeInTheDocument();
  });

  it('uses scopedClients when provided, overriding resolveClientsForSubject', () => {
    const scopedClients = [client({ id: 'scoped-only' })];
    render(
      <TeamLeadDashboard
        {...baseProps({
          currentUser: user({ role: 'am_team_lead' }),
          clients: [client({ id: 'c1' }), client({ id: 'c2' })],
          scopedClients,
        })}
      />
    );
    expect(screen.getByTestId('mock-kpi-overview')).toHaveTextContent('1 clients');
  });
});

describe('TeamLeadDashboard — stat tiles', () => {
  it('shows Active Clients count (active+renewal) and onboarding caption', () => {
    const clients = [
      client({ id: 'c1', status: 'active', services: ['media_buying'] }),
      client({ id: 'c2', status: 'renewal', services: ['media_buying'] }),
      client({ id: 'c3', status: 'onboarding', services: ['media_buying'] }),
    ];
    render(<TeamLeadDashboard {...baseProps({ clients })} />);
    expect(screen.getByText('Active Clients').parentElement).toHaveTextContent('2');
    expect(screen.getByText('1 onboarding')).toBeInTheDocument();
  });

  it('shows Pending Briefs count for clients missing a brief in this department\'s service', () => {
    const clients = [client({ id: 'c1', services: ['media_buying'] }), client({ id: 'c2', services: ['media_buying'] })];
    const briefs = [brief({ client_id: 'c1', service_type: 'media_buying', version: 1 })];
    render(<TeamLeadDashboard {...baseProps({ clients, briefs })} />);
    expect(screen.getByText('Pending Briefs').parentElement).toHaveTextContent('1');
  });

  it('excludes a paused client from the Pending Briefs / Needs Attention counts', () => {
    const clients = [client({ id: 'c1', services: ['media_buying'], status: 'paused' })];
    render(<TeamLeadDashboard {...baseProps({ clients, briefs: [] })} />);
    expect(screen.getByText('Pending Briefs').parentElement).toHaveTextContent('0');
    expect(screen.getByText('Needs Attention').parentElement).toHaveTextContent('0');
  });

  it('shows "N/A" Team Capacity when there are no tracked department agents', () => {
    render(<TeamLeadDashboard {...baseProps({ users: [] })} />);
    expect(screen.getByText('Team Capacity').parentElement).toHaveTextContent('N/A');
    expect(screen.getByText('No tracked capacity data for this department yet.')).toBeInTheDocument();
  });

  it('shows a computed average utilization across department agents', () => {
    const users = [
      user({ id: 'a1', role: 'media_buying_agent', capacity_limit: 10 } as any),
      user({ id: 'a2', role: 'media_buying_agent', capacity_limit: 10 } as any),
    ];
    render(<TeamLeadDashboard {...baseProps({ users })} />);
    expect(screen.getByText(/Department averaging \d+% utilization across 2 agents\./)).toBeInTheDocument();
  });

  it('excludes an inactive (pending/deactivated) agent from the department agent count', () => {
    const users = [
      user({ id: 'a1', role: 'media_buying_agent', auth_id: null } as any), // pending
      user({ id: 'a2', role: 'media_buying_agent', deactivated_at: '2026-01-01' } as any),
    ];
    render(<TeamLeadDashboard {...baseProps({ users })} />);
    expect(screen.getByText(/0 agents/)).toBeInTheDocument();
  });
});

describe('TeamLeadDashboard — Needs Attention list', () => {
  it('shows the empty message when nothing needs attention', () => {
    render(<TeamLeadDashboard {...baseProps({ clients: [] })} />);
    expect(screen.getByText('Nothing needs attention right now.')).toBeInTheDocument();
  });

  it('lists a client missing its brief with the "Missing brief" label', () => {
    const clients = [client({ id: 'c1', name: 'Kesraa HQ', services: ['media_buying'] })];
    render(<TeamLeadDashboard {...baseProps({ clients, briefs: [] })} />);
    expect(screen.getByText('Kesraa HQ')).toBeInTheDocument();
    expect(screen.getByText('Missing brief')).toBeInTheDocument();
  });

  it('lists a client with an approaching renewal with the "Renewal approaching" label', () => {
    const soon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const clients = [
      client({ id: 'c1', name: 'Kesraa HQ', services: ['media_buying'], renewal_date: soon, status: 'active' }),
    ];
    const briefs = [brief({ client_id: 'c1', service_type: 'media_buying' })]; // has its brief, so only renewal flags it
    render(<TeamLeadDashboard {...baseProps({ clients, briefs })} />);
    expect(screen.getByText('Renewal approaching')).toBeInTheDocument();
  });

  it('caps the Needs Attention list at 6 entries', () => {
    const clients = Array.from({ length: 8 }, (_, i) => client({ id: `c${i}`, name: `Client ${i}`, services: ['media_buying'] }));
    render(<TeamLeadDashboard {...baseProps({ clients, briefs: [] })} />);
    expect(screen.getByText('Needs Attention').parentElement).toHaveTextContent('6');
  });
});

describe('TeamLeadDashboard — navigation', () => {
  it('"Open Full Client List" navigates to this department\'s clients module', () => {
    const onNavigateToModule = vi.fn();
    render(<TeamLeadDashboard {...baseProps({ onNavigateToModule })} />);
    fireEvent.click(screen.getByText('Open Full Client List'));
    expect(onNavigateToModule).toHaveBeenCalledWith('service_briefs');
  });

  it('"Open Capacity Management" and "Open Service Briefs" navigate to their own modules', () => {
    const onNavigateToModule = vi.fn();
    render(<TeamLeadDashboard {...baseProps({ onNavigateToModule })} />);
    fireEvent.click(screen.getByText('Open Capacity Management'));
    expect(onNavigateToModule).toHaveBeenCalledWith('capacity');
    fireEvent.click(screen.getByText('Open Service Briefs'));
    expect(onNavigateToModule).toHaveBeenCalledWith('service_briefs');
  });

  it('am_team_lead\'s client-list button navigates to the onboarding module', () => {
    const onNavigateToModule = vi.fn();
    render(<TeamLeadDashboard {...baseProps({ currentUser: user({ role: 'am_team_lead' }), onNavigateToModule })} />);
    fireEvent.click(screen.getByText('Open Full Client List'));
    expect(onNavigateToModule).toHaveBeenCalledWith('onboarding');
  });
});
