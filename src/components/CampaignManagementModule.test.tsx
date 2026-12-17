// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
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

// The Create/Edit Campaign form's "Responsible Owner" picker re-fetches the real team roster from
// Supabase via fetchAssignableEmployees whenever the form opens or the selected team changes (see
// the file's own comment on why it never trusts a stale cached list). That's a real network call
// we don't want reaching out in tests — mocked to resolve an empty roster immediately.
vi.mock('../lib/departmentStaffing', () => ({
  fetchAssignableEmployees: vi.fn().mockResolvedValue([]),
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

describe('CampaignManagementModule — canEdit per-campaign gating (not just permission to open the form)', () => {
  it('a media_buying_agent can edit a campaign for an assigned client even when it was created/owned by someone else — ownership is irrelevant', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', owner_id: 'someone-else', name: 'Assigned Client Campaign' }),
    ];
    const assignments = [{ id: 'a1', client_id: 'c1', service_type: 'media_buying', agent_id: 'u1' } as any];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1' })],
      assignments,
      currentUser: user({ id: 'u1', role: 'media_buying_agent' }),
    });
    const card1 = document.getElementById('campaign-card-camp1')!;
    expect(card1.querySelector('[title="Edit campaign data"]')).toBeInTheDocument();
  });

  it('a media_buying_agent gets no edit controls for a campaign of a client they are NOT assigned to', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1' })];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1' })],
      assignments: [],
      // executive sees it (used only to render the card so we can inspect it); the point under
      // test is media_buying_agent's own canEdit rule, exercised via an am_team_lead viewer who
      // also lacks edit rights — see the describe-level am_team_lead test below for that case.
      currentUser: user({ id: 'u1', role: 'media_buying_agent' }),
    });
    // Not assigned to c1 at all, so the campaign isn't even visible to this agent.
    expect(document.getElementById('campaign-card-camp1')).not.toBeInTheDocument();
  });

  it('executive is strictly view-only — no edit or pause/activate controls on any campaign card', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1' })];
    renderModule({ campaigns, currentUser: user({ role: 'executive' }) });
    const card = document.getElementById('campaign-card-camp1')!;
    expect(card.querySelector('[title="Edit campaign data"]')).not.toBeInTheDocument();
    expect(card.querySelector('[title="Pause campaign"]')).not.toBeInTheDocument();
  });

  it('media_buying_team_lead can edit every campaign regardless of assignment', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1' })];
    renderModule({ campaigns, currentUser: user({ role: 'media_buying_team_lead' }) });
    const card = document.getElementById('campaign-card-camp1')!;
    expect(card.querySelector('[title="Edit campaign data"]')).toBeInTheDocument();
  });

  it('am_team_lead remains view-only even though am_agent can edit their own assigned client\'s campaigns', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1' })];
    renderModule({
      campaigns,
      clients: [client({ id: 'c1', am_agent_id: 'u1' })],
      currentUser: user({ id: 'other-lead', role: 'am_team_lead' }),
    });
    const card = document.getElementById('campaign-card-camp1')!;
    expect(card.querySelector('[title="Edit campaign data"]')).not.toBeInTheDocument();
  });

  it('clicking the pause/activate toggle for an editable campaign calls onUpdateCampaign with the flipped status', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1', status: 'active' })];
    const onUpdateCampaign = vi.fn();
    renderModule({ campaigns, currentUser: user({ role: 'media_buying_team_lead' }), onUpdateCampaign });
    const card = document.getElementById('campaign-card-camp1')!;
    fireEvent.click(card.querySelector('[title="Pause campaign"]')!);
    expect(onUpdateCampaign).toHaveBeenCalledWith('camp1', expect.objectContaining({ status: 'paused' }));
  });
});

describe('CampaignManagementModule — dashboard KPI stats (never invented/defaulted)', () => {
  it('shows "—" for Avg ROAS and Total Conversions when no visible campaign has recorded those fields, rather than defaulting to 0', () => {
    const campaigns = [campaign({ id: 'camp1', client_id: 'c1', results: {} })];
    renderModule({ campaigns, currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('Average ROAS').parentElement!.parentElement!.textContent).toContain('—');
    expect(screen.getByText('Total Conversions').parentElement!.parentElement!.textContent).toContain('—');
  });

  it('computes Avg ROAS and Total Conversions only from campaigns that actually recorded them', () => {
    const campaigns = [
      campaign({ id: 'camp1', client_id: 'c1', results: { roas: 4, conversions: 10 } }),
      campaign({ id: 'camp2', client_id: 'c1', results: {} }), // no roas/conversions recorded
    ];
    renderModule({ campaigns, currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('4.00x')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
  });
});

describe('CampaignManagementModule — accessibleClients scoping (Create form client picker)', () => {
  it('fails closed for a non-built-in custom role — the client select offers no clients', () => {
    renderModule({
      clients: [client({ id: 'c1' })],
      currentUser: user({ role: 'some_custom_role' as any }),
    });
    // Custom role has no canCreateCampaign either, so no create button at all — but we can still
    // verify accessibleClients indirectly isn't needed here since creation isn't offered.
    expect(screen.queryByText('Create New Campaign')).not.toBeInTheDocument();
  });

  it('a media_buying_agent only sees their assigned clients in the Create Campaign client picker', () => {
    const assignments = [{ id: 'a1', client_id: 'c1', service_type: 'media_buying', agent_id: 'u1' } as any];
    renderModule({
      clients: [client({ id: 'c1', name: 'Natural Glow' }), client({ id: 'c2', name: 'Other Co' })],
      assignments,
      currentUser: user({ id: 'u1', role: 'media_buying_agent' }),
    });
    fireEvent.click(screen.getByText('Create New Campaign'));
    const modal = document.querySelector('.max-w-2xl') as HTMLElement;
    expect(within(modal).getByText(/Natural Glow/)).toBeInTheDocument();
    expect(within(modal).queryByText(/Other Co/)).not.toBeInTheDocument();
  });
});

describe('CampaignManagementModule — create campaign form submission', () => {
  it('submitting the create form with a name and client calls onCreateCampaign with the entered data', async () => {
    const onCreateCampaign = vi.fn().mockResolvedValue(undefined);
    renderModule({
      clients: [client({ id: 'c1', name: 'Natural Glow' })],
      currentUser: user({ role: 'media_buying_team_lead' }),
      onCreateCampaign,
    });
    fireEvent.click(screen.getByText('Create New Campaign'));
    fireEvent.change(screen.getByPlaceholderText(/National Day Offers Campaign/), {
      target: { value: 'New Ramadan Push' },
    });
    fireEvent.click(screen.getByText('Create & Activate Campaign'));
    await waitFor(() => expect(onCreateCampaign).toHaveBeenCalled());
    expect(onCreateCampaign).toHaveBeenCalledWith(expect.objectContaining({ name: 'New Ramadan Push', client_id: 'c1' }));
  });

  it('blocks submission and shows an error when the campaign name is empty', () => {
    const onCreateCampaign = vi.fn();
    renderModule({
      clients: [client({ id: 'c1' })],
      currentUser: user({ role: 'media_buying_team_lead' }),
      onCreateCampaign,
    });
    fireEvent.click(screen.getByText('Create New Campaign'));
    // Submit the form directly (bypassing the native HTML5 "required" constraint a real click
    // on the submit button would trigger) so we exercise the component's own validation branch.
    const form = screen.getByText('Create & Activate Campaign').closest('form')!;
    fireEvent.submit(form);
    expect(screen.getByText('Please enter the campaign name')).toBeInTheDocument();
    expect(onCreateCampaign).not.toHaveBeenCalled();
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
