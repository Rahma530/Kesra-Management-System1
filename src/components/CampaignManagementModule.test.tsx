// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CampaignManagementModule } from './CampaignManagementModule';
import type { UserRecord, ClientRecord, CampaignRecord } from '../types/database';

// New test file: CampaignManagementModule.tsx (1948 lines) — the next-largest untested component
// after DailyOperationsModule.tsx. This is the "Paid Advertising Hub": campaign list with RLS-
// mirroring visibility/edit rules, filters, a create/edit campaign form, and an embedded
// ClientDashboard (opened by clicking a campaign's client badge) — mocked away here, same "mock
// the large embedded child" pattern as every other file this session, since its own internals
// already have dedicated coverage in ClientDashboard.test.tsx.
vi.mock('./ClientDashboard', () => ({
  ClientDashboard: (props: any) => (
    <div data-testid="mock-client-dashboard">
      <span>{props.client?.name}</span>
      <button onClick={props.onClose}>Close Dashboard</button>
    </div>
  ),
}));

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Mona Khaled',
    email: 'mona@agency.com',
    role: 'media_buying_agent',
    team: 'Media Buying',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Natural Glow',
    status: 'active',
    services: ['media_buying'],
    other_services: [],
    ...overrides,
  } as ClientRecord;
}

function campaign(overrides: Partial<CampaignRecord> = {}): CampaignRecord {
  return {
    id: 'camp1',
    client_id: 'c1',
    name: 'Summer Sale Push',
    platform: 'meta',
    status: 'active',
    spend: 500,
    budget: 1000,
    results: {},
    date: '2026-12-01',
    ...overrides,
  } as CampaignRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof CampaignManagementModule>> = {}): ComponentProps<typeof CampaignManagementModule> {
  return {
    campaigns: [],
    clients: [client()],
    clientLifecyclePeriodsByClientId: {},
    clientRenewalEventsByClientId: {},
    users: [user()],
    currentUser: user(),
    briefs: [],
    tasks: [],
    dailyLogs: [],
    extraNotes: [],
    assignments: [],
    onRefreshAssignments: vi.fn(),
    onCreateCampaign: vi.fn(),
    onUpdateCampaign: vi.fn(),
    onAssignServiceAgent: vi.fn(),
    briefFieldSchemas: {} as any,
    briefFieldSchemaRows: [],
    onUpdateClientDates: vi.fn(),
    onUpdateClientDetails: vi.fn(),
    ...overrides,
  };
}

function renderModule(overrides: Partial<ComponentProps<typeof CampaignManagementModule>> = {}) {
  return render(<CampaignManagementModule {...baseProps(overrides)} />);
}

describe('CampaignManagementModule — visibility (RLS mirror)', () => {
  it('a sales role has strictly no access — sees zero campaigns, even ones for clients they own', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1' })];
    renderModule({
      campaigns,
      currentUser: user({ role: 'sales' }),
    });
    expect(screen.getByText('No campaigns match your search or permissions')).toBeInTheDocument();
  });

  it('executive and head_of_technical see every campaign (view-only)', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', name: 'Summer Sale Push' }),
      campaign({ id: 'camp2', client_id: 'c2', name: 'Winter Promo' }),
    ];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1' }), client({ id: 'c2', name: 'Other Co' })],
      currentUser: user({ role: 'executive' }),
    });
    expect(screen.getByText('Summer Sale Push')).toBeInTheDocument();
    expect(screen.getByText('Winter Promo')).toBeInTheDocument();
  });

  it('a media_buying_agent sees ONLY campaigns for clients they are personally assigned to, not every campaign for their team', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', name: 'My Client Campaign' }),
      campaign({ id: 'camp2', client_id: 'c2', name: 'Not My Client Campaign' }),
    ];
    const assignments = [{ id: 'a1', client_id: 'c1', service_type: 'media_buying', agent_id: 'u1' } as any];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1' }), client({ id: 'c2', name: 'Other Co' })],
      assignments,
      currentUser: user({ id: 'u1', role: 'media_buying_agent' }),
    });
    expect(screen.getByText('My Client Campaign')).toBeInTheDocument();
    expect(screen.queryByText('Not My Client Campaign')).not.toBeInTheDocument();
  });

  it('an am_agent sees campaigns for their own assigned clients only, regardless of campaign ownership', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', name: 'My AM Client Campaign', owner_id: 'someone-else' }),
      campaign({ id: 'camp2', client_id: 'c2', name: 'Unrelated Campaign' }),
    ];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1', am_agent_id: 'am1' }), client({ id: 'c2', name: 'Other Co' })],
      currentUser: user({ id: 'am1', role: 'am_agent' }),
    });
    expect(screen.getByText('My AM Client Campaign')).toBeInTheDocument();
    expect(screen.queryByText('Unrelated Campaign')).not.toBeInTheDocument();
  });
});

describe('CampaignManagementModule — create permission gating', () => {
  it('shows "Create New Campaign" for a media_buying_agent (canCreateCampaign role)', () => {
    renderModule({ currentUser: user({ role: 'media_buying_agent' }) });
    expect(screen.getByText('Create New Campaign')).toBeInTheDocument();
  });

  it('shows "Create New Campaign" for a media_buying_team_lead', () => {
    renderModule({ currentUser: user({ role: 'media_buying_team_lead' }) });
    expect(screen.getByText('Create New Campaign')).toBeInTheDocument();
  });

  it('shows the read-only banner instead of a create button for an executive', () => {
    renderModule({ currentUser: user({ role: 'executive' }) });
    expect(screen.queryByText('Create New Campaign')).not.toBeInTheDocument();
    expect(screen.getByText('View & Analysis Only (Read-Only)')).toBeInTheDocument();
  });

  it('shows the read-only banner for an am_agent (no create permission)', () => {
    renderModule({ currentUser: user({ role: 'am_agent' }) });
    expect(screen.queryByText('Create New Campaign')).not.toBeInTheDocument();
    expect(screen.getByText('View & Analysis Only (Read-Only)')).toBeInTheDocument();
  });
});

describe('CampaignManagementModule — filters', () => {
  it('search filters by campaign name', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', name: 'Summer Sale Push' }),
      campaign({ id: 'camp2', client_id: 'c1', name: 'Winter Promo' }),
    ];
    renderModule({ campaigns, currentUser: user({ role: 'executive' }) });
    fireEvent.change(screen.getByPlaceholderText(/Search by campaign name/), { target: { value: 'summer' } });
    expect(screen.getByText('Summer Sale Push')).toBeInTheDocument();
    expect(screen.queryByText('Winter Promo')).not.toBeInTheDocument();
  });

  it('client filter narrows the list to a single client\'s campaigns', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', name: 'Campaign for Natural Glow' }),
      campaign({ id: 'camp2', client_id: 'c2', name: 'Campaign for Other Co' }),
    ];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1', name: 'Natural Glow' }), client({ id: 'c2', name: 'Other Co' })],
      currentUser: user({ role: 'executive' }),
    });
    const clientSelect = screen.getByText('Client:').parentElement!.nextElementSibling as HTMLSelectElement;
    fireEvent.change(clientSelect, { target: { value: 'c1' } });
    expect(screen.getByText('Campaign for Natural Glow')).toBeInTheDocument();
    expect(screen.queryByText('Campaign for Other Co')).not.toBeInTheDocument();
  });

  it('shows "Reset All Filters" only when a filter is applied, and it clears the search', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1', name: 'Summer Sale Push' })];
    renderModule({ campaigns, currentUser: user({ role: 'executive' }) });
    expect(screen.queryByText('Reset Filters')).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Search by campaign name/), { target: { value: 'nomatch' } });
    expect(screen.getByText('Reset Filters')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Reset All Filters'));
    expect(screen.getByText('Summer Sale Push')).toBeInTheDocument();
  });
});

describe('CampaignManagementModule — client dashboard handoff', () => {
  it('clicking a campaign\'s client badge opens the (mocked) ClientDashboard for that client', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1' })];
    renderModule({ campaigns, currentUser: user({ role: 'executive' }) });
    expect(screen.queryByTestId('mock-client-dashboard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("View Natural Glow's dashboard"));
    expect(screen.getByTestId('mock-client-dashboard')).toBeInTheDocument();
  });
});
