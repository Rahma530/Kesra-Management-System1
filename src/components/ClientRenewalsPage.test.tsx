// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ClientRenewalsPage } from './ClientRenewalsPage';
import type { UserRecord, ClientRecord, ClientRenewalPaymentRecord } from '../types/database';

// New test file: ClientRenewalsPage.tsx (5082 lines) — the AM Renewal page (Due/Achievements/New
// Client/Upsell/Percentage/Team Performance tabs). No ClientDashboard or @dnd-kit dependency here
// (confirmed via grep), so no large-embedded-child mock is needed; this file is self-contained.
// This first batch covers the page's own core, pure logic — the pieces every tab and every row
// depends on — without opening any of the heavier Record Payment/Upsell/Percentage popovers:
// agent/team-lead/management visibility scoping (visibleAgentIds / amRenewalClients), the Due vs.
// Achievements (Renewal) classification, and the sub-tab segmented control's own counts.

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
    am_agent_id: 'agent1',
    renewal_date: '2026-12-25',
    renewal_history_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  } as ClientRecord;
}

function payment(overrides: Partial<ClientRenewalPaymentRecord> = {}): ClientRenewalPaymentRecord {
  return {
    id: 'p1',
    client_id: 'c1',
    renewal_sequence: 1,
    amount_paid: 1000,
    payment_date: '2026-12-01',
    payment_channel: 'bank_transfer',
    created_at: '2026-12-01T00:00:00Z',
    recorded_by: 'agent1',
    ...overrides,
  } as ClientRenewalPaymentRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof ClientRenewalsPage>> = {}) {
  return {
    clients: [] as ClientRecord[],
    clientContracts: [],
    onUploadClientContract: vi.fn().mockResolvedValue(undefined),
    clientRenewalPayments: [] as ClientRenewalPaymentRecord[],
    clientRenewalEventsByClientId: {},
    clientUpsellEvents: [],
    clientPercentageAgreements: [],
    renewalEmployeeTargets: [],
    renewalOverallTargets: [],
    users: [] as UserRecord[],
    canManageTargets: false,
    onRecordRenewalPayment: vi.fn().mockResolvedValue(undefined),
    onAddRenewalInstallment: vi.fn().mockResolvedValue(undefined),
    onSetEmployeeTarget: vi.fn().mockResolvedValue(undefined),
    onSetOverallTarget: vi.fn().mockResolvedValue(undefined),
    onRecordUpsell: vi.fn().mockResolvedValue(undefined),
    onUpdateUpsellEvent: vi.fn().mockResolvedValue(undefined),
    onDeleteUpsellEvent: vi.fn().mockResolvedValue(undefined),
    onRecordPercentageAgreement: vi.fn().mockResolvedValue(undefined),
    onUpdatePercentageAgreement: vi.fn().mockResolvedValue(undefined),
    onDeletePercentageAgreement: vi.fn().mockResolvedValue(undefined),
    onUndoClientRenewalRegistration: vi.fn().mockResolvedValue(undefined),
    onUpdateRenewalEvent: vi.fn().mockResolvedValue(undefined),
    onDeleteRenewalEvent: vi.fn().mockResolvedValue(undefined),
    onUpdateRenewalPayment: vi.fn().mockResolvedValue(undefined),
    onDeleteRenewalPayment: vi.fn().mockResolvedValue(undefined),
    upsellServiceOptions: [],
    onAddUpsellServiceOption: vi.fn().mockResolvedValue(undefined),
    onDeleteUpsellServiceOption: vi.fn().mockResolvedValue(undefined),
    serviceTeamSizes: [],
    onSetServiceTeamSize: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderPage(overrides: Partial<ComponentProps<typeof ClientRenewalsPage>> = {}) {
  return render(<ClientRenewalsPage {...(baseProps(overrides) as any)} />);
}

describe('ClientRenewalsPage — agent/team-lead/management visibility scoping', () => {
  it('an am_agent sees only clients assigned to them (am_agent_id), even those Sales originally registered', () => {
    const clients = [
      client({ id: 'c1', name: 'My Client', am_agent_id: 'me' }),
      client({ id: 'c2', name: 'Other Agent Client', am_agent_id: 'other-agent' }),
    ];
    renderPage({ clients, currentUser: user({ id: 'me', role: 'am_agent' }) });
    // Default tab is "Due" — both clients have a renewal_date, so both would show if visible.
    expect(screen.getAllByText('My Client').length).toBeGreaterThan(0);
    expect(screen.queryByText('Other Agent Client')).not.toBeInTheDocument();
  });

  it('an am_team_lead sees their own clients plus every agent who reports to them (by manager_id OR shared team)', () => {
    const clients = [
      client({ id: 'c1', name: 'Reports Via Manager Id', am_agent_id: 'agent-a' }),
      client({ id: 'c2', name: 'Reports Via Shared Team', am_agent_id: 'agent-b' }),
      client({ id: 'c3', name: 'Different Team Agent', am_agent_id: 'agent-c' }),
    ];
    const users = [
      user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }),
      user({ id: 'agent-a', role: 'am_agent', manager_id: 'lead1', team: 'Account Management' }),
      // No manager_id set for this one (owner's 2026-12-03 bug report scenario) — still included
      // via the shared-team fallback.
      user({ id: 'agent-b', role: 'am_agent', manager_id: null as any, team: 'Account Management' }),
      user({ id: 'agent-c', role: 'am_agent', manager_id: null as any, team: 'Other Team' }),
    ];
    renderPage({ clients, users, currentUser: user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }) });
    expect(screen.getAllByText('Reports Via Manager Id').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Reports Via Shared Team').length).toBeGreaterThan(0);
    expect(screen.queryByText('Different Team Agent')).not.toBeInTheDocument();
  });

  it('executive/head_of_technical (management) see every agent\'s clients, with no restriction', () => {
    const clients = [
      client({ id: 'c1', name: 'Agent A Client', am_agent_id: 'agent-a' }),
      client({ id: 'c2', name: 'Agent B Client', am_agent_id: 'agent-b' }),
    ];
    renderPage({ clients, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getAllByText('Agent A Client').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Agent B Client').length).toBeGreaterThan(0);
  });

  it('a client with no am_agent_id at all never appears, for any role', () => {
    const clients = [client({ id: 'c1', name: 'Unassigned Client', am_agent_id: null as any })];
    renderPage({ clients, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.queryByText('Unassigned Client')).not.toBeInTheDocument();
  });
});

describe('ClientRenewalsPage — Due vs. Renewal (Achievements) classification', () => {
  it('a client with no payment on file for their latest cycle shows under "Due"', () => {
    const clients = [client({ id: 'c1', name: 'Not Yet Renewed', renewal_history_count: 0 })];
    renderPage({ clients, currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.getAllByText('Not Yet Renewed').length).toBeGreaterThan(0);
    expect(screen.getByText(/^Due \(/)).toHaveTextContent('Due (1)');
  });

  it('a client with a confirmed cycle payment on file counts under "Renewal", not "Due"', () => {
    const clients = [client({ id: 'c1', name: 'Already Renewed', renewal_history_count: 1 })];
    const clientRenewalPayments = [payment({ client_id: 'c1', renewal_sequence: 1 })];
    renderPage({ clients, clientRenewalPayments, currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.getByText(/^Renewal \(/)).toHaveTextContent('Renewal (1)');
    fireEvent.click(screen.getByText(/^Renewal \(/));
    expect(screen.getAllByText('Already Renewed').length).toBeGreaterThan(0);
  });

  it('a client with no renewal_date at all is excluded from "Due" entirely', () => {
    const clients = [client({ id: 'c1', name: 'No Renewal Date', renewal_date: null as any })];
    renderPage({ clients, currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.queryByText('No Renewal Date')).not.toBeInTheDocument();
    expect(screen.getByText(/^Due \(/)).toHaveTextContent('Due (0)');
  });
});

describe('ClientRenewalsPage — sub-tab segmented control', () => {
  it('"Team Performance" tab is only offered to management/team-lead roles, not a plain agent', () => {
    renderPage({ currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.queryByText('Team Performance')).not.toBeInTheDocument();
  });

  it('"Team Performance" tab is offered to an am_team_lead', () => {
    renderPage({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }) });
    expect(screen.getByText('Team Performance')).toBeInTheDocument();
  });

  it('the "Achievements" combined tab\'s count sums renewals + upsells + new-client events + percentage agreements', () => {
    const clients = [
      client({ id: 'c1', name: 'Renewed Client', renewal_history_count: 1 }),
      client({
        id: 'c2',
        name: 'Self Added Client',
        am_renewal_registered_by: 'agent1',
        // New-client events are counted only within the page's default From/To range (this
        // calendar month), matched against the client's own created_at (registration date).
        created_at: '2026-12-05T00:00:00Z',
      }),
    ];
    const clientRenewalPayments = [payment({ client_id: 'c1', renewal_sequence: 1 })];
    const clientUpsellEvents = [
      {
        id: 'up1',
        client_id: 'c1',
        services_added: [],
        other_services_added: [],
        previous_renewal_value: null,
        new_renewal_value: 1000,
        added_value: 500,
        recorded_by: 'agent1',
        created_at: '2026-12-01T00:00:00Z',
        payment_channel: null,
      } as any,
    ];
    renderPage({
      clients,
      clientRenewalPayments,
      clientUpsellEvents,
      currentUser: user({ id: 'agent1', role: 'am_agent' }),
    });
    // 1 renewal + 1 upsell + 1 new-client registration + 0 percentage agreements = 3.
    expect(screen.getByText(/^Achievements \(/)).toHaveTextContent('Achievements (3)');
  });
});
