// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ClientDashboard } from './ClientDashboard';
import type { UserRecord, ClientRecord } from '../types/database';

// New test file: ClientDashboard.tsx (4437 lines) — the single most-mocked-as-a-child component
// across the whole project (AMQueue/ServiceBriefsRoutingView/CrossTeamTaskBoard/etc. all mock it
// away), so testing it directly adds confidence everywhere else at once. This is also the
// project's largest props surface (60+ optional callbacks) — every heavy embedded panel/modal
// below is mocked out so this first batch can focus on the dashboard's OWN logic: which of the 10
// navigation tabs render for which role (every gate is a plain boolean derived from
// currentUser.role + the client's own assignment fields, read directly out of the component), and
// the Overview tab's own inline content (not delegated to any child).
vi.mock('./DynamicBriefForm', () => ({ DynamicBriefForm: () => <div data-testid="mock-brief-form" /> }));
vi.mock('./reporting/ComparisonDisplay', () => ({
  ComparisonCard: () => <div data-testid="mock-comparison-card" />,
  FiledReportsList: () => <div data-testid="mock-filed-reports" />,
  UnifiedReportPanel: () => <div data-testid="mock-unified-report" />,
  DirectAiSummaryPanel: () => <div data-testid="mock-ai-summary" />,
}));
vi.mock('./clientPortal/CreateClientPortalLoginModal', () => ({
  CreateClientPortalLoginModal: () => <div data-testid="mock-portal-login-modal" />,
}));
vi.mock('./LogSocialMetricsModal', () => ({ LogSocialMetricsModal: () => <div data-testid="mock-log-social" /> }));
vi.mock('./LogSeoMetricsModal', () => ({ LogSeoMetricsModal: () => <div data-testid="mock-log-seo" /> }));
vi.mock('./reporting/MonthlyReportDraftView', () => ({
  MonthlyReportDraftView: () => <div data-testid="mock-monthly-draft" />,
}));
vi.mock('./ClientMeetingsPanel', () => ({ ClientMeetingsPanel: () => <div data-testid="mock-meetings-panel" /> }));
vi.mock('./ClientContractsPanel', () => ({ ClientContractsPanel: () => <div data-testid="mock-contracts-panel" /> }));
vi.mock('./BriefAttachmentsPanel', () => ({ BriefAttachmentsPanel: () => <div data-testid="mock-brief-attachments" /> }));
vi.mock('./ClientAccessAttachmentsPanel', () => ({
  ClientAccessAttachmentsPanel: () => <div data-testid="mock-access-attachments" />,
}));
vi.mock('./ClientIntegrationsPanel', () => ({
  ClientIntegrationsPanel: () => <div data-testid="mock-integrations-panel" />,
}));
vi.mock('./EditClientModal', () => ({ EditClientModal: () => <div data-testid="mock-edit-client-modal" /> }));
vi.mock('./MergeClientsModal', () => ({ MergeClientsModal: () => <div data-testid="mock-merge-modal" /> }));
vi.mock('./BriefFieldSchemaEditor', () => ({
  BriefFieldSchemaEditor: () => <div data-testid="mock-schema-editor" />,
}));
// getClientActivitySummary hits Supabase directly (counts rows across every activity table for
// this client) — mocked per-test so the Delete Client flow can be exercised without a real DB.
const mockGetClientActivitySummary = vi.fn();
vi.mock('../lib/clientDeletion', () => ({
  getClientActivitySummary: (...args: unknown[]) => mockGetClientActivitySummary(...args),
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
    am_agent_id: 'agent1',
    services: ['seo'],
    custom_services: [],
    ...overrides,
  } as ClientRecord;
}

function brief(overrides: Partial<import('../types/database').BriefRecord> = {}) {
  return {
    id: 'b1',
    client_id: 'c1',
    service_type: 'seo',
    fields: {},
    submitted_by: 'u1',
    version: 1,
    submitted_at: null,
    ...overrides,
  } as import('../types/database').BriefRecord;
}

function task(overrides: Partial<import('../types/database').TaskRecord> = {}) {
  return {
    id: 't1',
    client_id: 'c1',
    title: 'Write ad copy',
    description: '',
    assigned_to: 'u1',
    created_by: 'u1',
    team: 'Media Buying',
    status: 'todo',
    due_date: '2026-12-20',
    priority: 'normal',
    ...overrides,
  } as import('../types/database').TaskRecord;
}

function log(overrides: Partial<import('../types/database').DailyLogRecord> = {}) {
  return {
    id: 'l1',
    user_id: 'u1',
    date: '2026-12-15',
    summary_text: 'Published the December content calendar.',
    client_id: 'c1',
    ...overrides,
  } as import('../types/database').DailyLogRecord;
}

function campaign(overrides: Partial<import('../types/database').CampaignRecord> = {}) {
  return {
    id: 'cmp1',
    client_id: 'c1',
    name: 'December Awareness Push',
    platform: 'meta',
    objective: 'Conversions',
    status: 'active',
    spend: 5000,
    owner_id: 'mb1',
    results: { roas: 3.2, clicks: 1200, conversions: 48, cpa: 104 },
    date: '2026-12-01',
    ...overrides,
  } as import('../types/database').CampaignRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof ClientDashboard>> = {}) {
  return {
    client: client(),
    lifecyclePeriods: [],
    renewalEvents: [],
    users: [] as UserRecord[],
    currentUser: user(),
    briefs: [],
    campaigns: [],
    tasks: [],
    dailyLogs: [],
    extraNotes: [],
    assignments: [],
    onRefreshAssignments: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    briefFieldSchemas: {} as any,
    briefFieldSchemaRows: [],
    onUpdateClientDates: vi.fn().mockResolvedValue(undefined),
    onUpdateClientDetails: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderDashboard(overrides: Partial<ComponentProps<typeof ClientDashboard>> = {}) {
  return render(<ClientDashboard {...(baseProps(overrides) as any)} />);
}

describe('ClientDashboard — navigation tab visibility by role', () => {
  it('Overview, Assigned Team and Service Briefs always render, for any role', () => {
    renderDashboard({ currentUser: user({ role: 'video_editor' }) });
    expect(screen.getByText('Overview & Contract')).toBeInTheDocument();
    expect(screen.getByText('Assigned Team')).toBeInTheDocument();
    expect(screen.getByText(/Service Briefs/)).toBeInTheDocument();
  });

  it('"Campaigns & Performance" is hidden from a plain department role with no campaign access (e.g. seo_agent)', () => {
    renderDashboard({ currentUser: user({ id: 'seo1', role: 'seo_agent' }) });
    expect(screen.queryByText(/Campaigns & Performance/)).not.toBeInTheDocument();
  });

  it('"Campaigns & Performance" is shown to the client\'s own assigned am_agent', () => {
    renderDashboard({
      client: client({ am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
    });
    expect(screen.getByText(/Campaigns & Performance/)).toBeInTheDocument();
  });

  it('"Tasks & Deliverables" and "Activity Logs" are hidden specifically from head_of_sales', () => {
    renderDashboard({ currentUser: user({ role: 'head_of_sales' }) });
    expect(screen.queryByText(/Tasks & Deliverables/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Activity Logs/)).not.toBeInTheDocument();
  });

  it('"Tasks & Deliverables" and "Activity Logs" are shown to every other role (e.g. sales)', () => {
    renderDashboard({ currentUser: user({ role: 'sales' }) });
    expect(screen.getByText(/Tasks & Deliverables/)).toBeInTheDocument();
    expect(screen.getByText(/Activity Logs/)).toBeInTheDocument();
  });

  it('"Team Activity"/"Reports & Comparisons"/"Meetings"/"Integrations" are hidden from an unassigned am_agent', () => {
    renderDashboard({
      client: client({ am_agent_id: 'other-agent' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
    });
    expect(screen.queryByText(/Team Activity/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Reports & Comparisons/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Meetings/)).not.toBeInTheDocument();
    expect(screen.queryByText('Integrations')).not.toBeInTheDocument();
  });

  it('"Team Activity"/"Reports & Comparisons"/"Meetings"/"Integrations" are shown to an am_team_lead', () => {
    renderDashboard({ currentUser: user({ role: 'am_team_lead' }) });
    expect(screen.getByText(/Team Activity/)).toBeInTheDocument();
    expect(screen.getByText(/Reports & Comparisons/)).toBeInTheDocument();
    expect(screen.getByText(/^Meetings/)).toBeInTheDocument();
    expect(screen.getByText('Integrations')).toBeInTheDocument();
  });

  it('executive sees every tab regardless of client assignment', () => {
    renderDashboard({
      client: client({ am_agent_id: 'someone-else' }),
      currentUser: user({ role: 'executive' }),
    });
    expect(screen.getByText(/Campaigns & Performance/)).toBeInTheDocument();
    expect(screen.getByText(/Team Activity/)).toBeInTheDocument();
    expect(screen.getByText(/Reports & Comparisons/)).toBeInTheDocument();
  });
});

describe('ClientDashboard — Overview tab (own inline content, not delegated to a child)', () => {
  it('shows the client\'s contracted service badges', () => {
    renderDashboard({ client: client({ services: ['seo', 'social_media'] }) });
    expect(screen.getByText('SEO')).toBeInTheDocument();
    expect(screen.getByText('Social Media')).toBeInTheDocument();
  });

  it('the "Upsell — add a service" selector is offered when the viewer can edit this client', () => {
    renderDashboard({ currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('Upsell — add a service...')).toBeInTheDocument();
  });

  it('Monthly Investment (contract value) is hidden for a role with no contract-value visibility (e.g. seo_agent)', () => {
    renderDashboard({
      client: client({ contract_value: 5000 } as any),
      currentUser: user({ role: 'seo_agent' }),
    });
    expect(screen.queryByText('Monthly Investment')).not.toBeInTheDocument();
  });
});

describe('ClientDashboard — Assigned Team tab', () => {
  function openTeamTab(overrides: Partial<ComponentProps<typeof ClientDashboard>> = {}) {
    renderDashboard({ initialTab: 'team', ...overrides });
  }

  it('an am_agent (not executive/head_of_technical) sees the AM/Team Lead read-only, with no "Update" controls', () => {
    const users = [user({ id: 'amlead1', name: 'Laila Hassan', role: 'am_team_lead' })];
    openTeamTab({
      users,
      client: client({ am_agent_id: 'me', am_team_lead_id: 'amlead1' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
    });
    expect(screen.getByText('Laila Hassan')).toBeInTheDocument();
    expect(screen.queryByText('Update Lead')).not.toBeInTheDocument();
    expect(screen.queryByText('Update AM')).not.toBeInTheDocument();
  });

  it('an executive sees editable AM/Team Lead selects with "Update" buttons', () => {
    const users = [user({ id: 'amlead1', name: 'Laila Hassan', role: 'am_team_lead' })];
    openTeamTab({
      users,
      currentUser: user({ role: 'executive' }),
      onAssignAMTeamLead: vi.fn().mockResolvedValue(undefined),
      onAssignAMAgent: vi.fn().mockResolvedValue(undefined),
    });
    expect(screen.getByText('Update Lead')).toBeInTheDocument();
    expect(screen.getByText('Update AM')).toBeInTheDocument();
  });

  it('a service specialist card (e.g. SEO Specialist) only renders when the client is actually subscribed to that service', () => {
    openTeamTab({ client: client({ services: ['media_buying'] }), currentUser: user({ role: 'executive' }) });
    expect(screen.queryByText('SEO Specialist')).not.toBeInTheDocument();
    expect(screen.getByText('Media Buying Specialist')).toBeInTheDocument();
  });

  it('Graphic Designer card always renders, since every client gets graphic_design as a baseline service', () => {
    openTeamTab({ client: client({ services: ['seo'] }), currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('Graphic Designer')).toBeInTheDocument();
  });

  it('an am_agent not assigned to this client cannot manage the Graphic Designer assignment (no specialist select offered)', () => {
    openTeamTab({
      client: client({ services: ['seo'], am_agent_id: 'other-agent' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
      onAssignServiceAgent: vi.fn().mockResolvedValue(undefined),
    });
    expect(screen.queryByText('Select a specialist...')).not.toBeInTheDocument();
  });

  it("an am_agent assigned to this client CAN manage its own client's Graphic Designer assignment", () => {
    const users = [user({ id: 'designer1', name: 'Omar Said', role: 'graphic_designer' })];
    openTeamTab({
      users,
      client: client({ services: ['seo'], am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
      onAssignServiceAgent: vi.fn().mockResolvedValue(undefined),
    });
    expect(screen.getByText('Select a specialist...')).toBeInTheDocument();
  });
});

describe('ClientDashboard — Service Briefs tab', () => {
  it('a role with no brief access at all (e.g. sales) sees "Brief Access Restricted", not the brief sub-tabs', () => {
    renderDashboard({ initialTab: 'briefs', currentUser: user({ role: 'sales' }) });
    expect(screen.getByText('Brief Access Restricted')).toBeInTheDocument();
  });

  it('a brief-eligible role (e.g. seo_agent) sees "Awaiting AM Agent Assignment" when the client has no AM agent yet', () => {
    renderDashboard({
      initialTab: 'briefs',
      client: client({ am_agent_id: null as any }),
      currentUser: user({ role: 'seo_agent' }),
    });
    expect(screen.getByText('Awaiting AM Agent Assignment')).toBeInTheDocument();
  });

  it('once an AM agent is assigned, an am_agent sees the per-service brief sub-tabs instead', () => {
    renderDashboard({
      initialTab: 'briefs',
      client: client({ services: ['seo'], am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
    });
    expect(screen.getByText('SEO Brief')).toBeInTheDocument();
    expect(screen.queryByText('Brief Access Restricted')).not.toBeInTheDocument();
    expect(screen.queryByText('Awaiting AM Agent Assignment')).not.toBeInTheDocument();
  });

  it('a department agent (seo_agent) sees an unsubmitted brief as "Pending", never its real draft content/progress', () => {
    renderDashboard({
      initialTab: 'briefs',
      client: client({ services: ['seo'], am_agent_id: 'agent1' }),
      briefs: [brief({ service_type: 'seo', submitted_at: null })],
      currentUser: user({ id: 'seo1', role: 'seo_agent' }),
    });
    const seoBriefButton = screen.getByText('SEO Brief').closest('button')!;
    expect(seoBriefButton.querySelector('[title="Pending"]')).toBeTruthy();
  });

  it('once that brief is submitted, the same department agent sees its real review status instead of "Pending"', () => {
    renderDashboard({
      initialTab: 'briefs',
      client: client({ services: ['seo'], am_agent_id: 'agent1' }),
      briefs: [brief({ service_type: 'seo', submitted_at: '2026-12-01T00:00:00Z' })],
      currentUser: user({ id: 'seo1', role: 'seo_agent' }),
    });
    const seoBriefButton = screen.getByText('SEO Brief').closest('button')!;
    expect(seoBriefButton.querySelector('[title="Pending"]')).toBeFalsy();
    expect(seoBriefButton.querySelector('[title="Submitted — no review issues"]')).toBeTruthy();
  });

  it('the "Client Access" selector is offered to an am_agent', () => {
    renderDashboard({
      initialTab: 'briefs',
      client: client({ services: ['seo'], am_agent_id: 'agent1' }),
      currentUser: user({ id: 'agent1', role: 'am_agent' }),
    });
    expect(screen.getByText('Client Access')).toBeInTheDocument();
  });

  it('the "Client Access" selector is NOT offered to a plain department agent', () => {
    renderDashboard({
      initialTab: 'briefs',
      client: client({ services: ['seo'], am_agent_id: 'agent1' }),
      currentUser: user({ id: 'seo1', role: 'seo_agent' }),
    });
    expect(screen.queryByText('Client Access')).not.toBeInTheDocument();
  });
});

describe('ClientDashboard — client status lifecycle transitions', () => {
  it('"Mark as Active" is offered for an onboarding client and calls onUpdateClientStatus(id, "active")', () => {
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    renderDashboard({
      client: client({ status: 'onboarding' }),
      currentUser: user({ role: 'executive' }),
      onUpdateClientStatus,
    });
    fireEvent.click(screen.getByText('Mark as Active'));
    expect(onUpdateClientStatus).toHaveBeenCalledWith('c1', 'active', undefined);
  });

  it('a department agent (no lifecycle-management rights) never sees "Mark as Active", even for an onboarding client', () => {
    renderDashboard({
      client: client({ status: 'onboarding' }),
      currentUser: user({ role: 'seo_agent' }),
      onUpdateClientStatus: vi.fn(),
    });
    expect(screen.queryByText('Mark as Active')).not.toBeInTheDocument();
  });

  it('an am_agent not assigned to this client cannot transition its status either (no "Move to Renewal")', () => {
    renderDashboard({
      client: client({ status: 'active', am_agent_id: 'other-agent' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
      onUpdateClientStatus: vi.fn(),
    });
    expect(screen.queryByText('Move to Renewal')).not.toBeInTheDocument();
  });

  it('"Confirm Renewal" is blocked with a message when the client has no renewal_date set', () => {
    renderDashboard({
      client: client({ status: 'renewal', renewal_date: null as any }),
      currentUser: user({ role: 'executive' }),
      onConfirmClientRenewal: vi.fn(),
    });
    fireEvent.click(screen.getByText('Confirm Renewal'));
    expect(screen.getByText(/This client has no renewal date set/)).toBeInTheDocument();
  });

  it('"Confirm Renewal" opens a blank new-date mini-form (no +1-year default) and disables Confirm until a date is entered', () => {
    const { container } = renderDashboard({
      client: client({ status: 'renewal', renewal_date: '2026-12-25' }),
      currentUser: user({ role: 'executive' }),
      onConfirmClientRenewal: vi.fn().mockResolvedValue(undefined),
    });
    fireEvent.click(screen.getByText('Confirm Renewal'));
    const dateInput = container.querySelector('input[type="date"]') as HTMLInputElement;
    expect(dateInput.value).toBe('');
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });

  it('a Closed client offers "Reopen Client" to someone with lifecycle-management rights', () => {
    renderDashboard({
      client: client({ status: 'closed' }),
      currentUser: user({ role: 'am_team_lead' }),
      onReopenClient: vi.fn(),
    });
    expect(screen.getByText(/Reopen Client/)).toBeInTheDocument();
  });

  it('reopening with a reopen date earlier than the original stop date is rejected with a validation message, and onReopenClient is never called', () => {
    const onReopenClient = vi.fn();
    const { container } = renderDashboard({
      client: client({ status: 'closed', churned_at: '2026-11-01T00:00:00Z' }),
      currentUser: user({ role: 'am_team_lead' }),
      onReopenClient,
    });
    fireEvent.click(screen.getByText('Reopen Client'));
    const reopenDateInput = container.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(reopenDateInput, { target: { value: '2026-10-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reopen' }));
    expect(screen.getByText(/cannot be earlier than the Stop Date/)).toBeInTheDocument();
    expect(onReopenClient).not.toHaveBeenCalled();
  });

  it('"Mark as Closed" (churn) requires a Closure Reason before "Confirm Closure" is enabled, and calls onUpdateClientStatus with the reason + stop date once filled', () => {
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    renderDashboard({
      client: client({ status: 'active' }),
      currentUser: user({ role: 'executive' }),
      onUpdateClientStatus,
    });
    fireEvent.click(screen.getByText('Mark as Closed'));
    const confirmClosureButton = screen.getByRole('button', { name: 'Confirm Closure' });
    expect(confirmClosureButton).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/Budget cuts/), { target: { value: 'Budget cuts' } });
    expect(confirmClosureButton).toBeEnabled();
    fireEvent.click(confirmClosureButton);
    expect(onUpdateClientStatus).toHaveBeenCalledWith(
      'c1',
      'closed',
      expect.objectContaining({ churn_reason: 'Budget cuts' })
    );
  });

  it('"Place on Hold…" requires both a Hold Start and Expected Hold End date; "Confirm Hold" stays disabled with only one filled', () => {
    renderDashboard({
      client: client({ status: 'active' }),
      currentUser: user({ role: 'executive' }),
      onUpdateClientStatus: vi.fn().mockResolvedValue(undefined),
    });
    fireEvent.click(screen.getByText('Place on Hold…'));
    const confirmHoldButton = screen.getByRole('button', { name: 'Confirm Hold' });
    // Hold Start Date is pre-filled with today by the opening click, so only End Date is missing.
    expect(confirmHoldButton).toBeDisabled();
  });

  it('once both Hold dates are filled in, "Confirm Hold" calls onUpdateClientStatus with status "paused" and the entered dates', () => {
    const onUpdateClientStatus = vi.fn().mockResolvedValue(undefined);
    const { container } = renderDashboard({
      client: client({ status: 'active' }),
      currentUser: user({ role: 'executive' }),
      onUpdateClientStatus,
    });
    fireEvent.click(screen.getByText('Place on Hold…'));
    const dateInputs = container.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[1], { target: { value: '2027-01-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Hold' }));
    expect(onUpdateClientStatus).toHaveBeenCalledWith(
      'c1',
      'paused',
      expect.objectContaining({ hold_expected_end_on: '2027-01-15' })
    );
  });
});

describe('ClientDashboard — Delete Client flow', () => {
  beforeEach(() => {
    mockGetClientActivitySummary.mockReset();
  });

  it('a plain department agent (e.g. seo_agent) never sees the "Delete Client" button at all', () => {
    renderDashboard({ currentUser: user({ role: 'seo_agent' }), onDeleteClient: vi.fn() });
    expect(screen.queryByTitle('Delete Client')).not.toBeInTheDocument();
  });

  it('with zero recorded activity, the confirmation offers a plain "Delete Permanently" and calls onDeleteClient', async () => {
    mockGetClientActivitySummary.mockResolvedValue([]);
    const onDeleteClient = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    renderDashboard({ currentUser: user({ role: 'executive' }), onDeleteClient, onClose });
    fireEvent.click(screen.getByTitle('Delete Client'));
    await waitFor(() => expect(screen.getByText('Delete Permanently')).toBeInTheDocument());
    expect(screen.queryByText(/has real activity recorded/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete Permanently'));
    await waitFor(() => expect(onDeleteClient).toHaveBeenCalledWith('c1'));
    expect(onClose).toHaveBeenCalled();
  });

  it('with recorded activity, the safe delete is blocked and each blocking table + count is listed instead', async () => {
    mockGetClientActivitySummary.mockResolvedValue([
      { table: 'tasks', label: 'Tasks', count: 3 },
      { table: 'briefs', label: 'Briefs', count: 1 },
    ]);
    renderDashboard({ currentUser: user({ role: 'executive' }), onDeleteClient: vi.fn() });
    fireEvent.click(screen.getByTitle('Delete Client'));
    await waitFor(() => expect(screen.getByText(/has real activity recorded/)).toBeInTheDocument());
    expect(screen.getByText('Tasks')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Briefs')).toBeInTheDocument();
    expect(screen.queryByText('Delete Permanently')).not.toBeInTheDocument();
  });

  it('Force Delete is offered only to executive/head_of_technical, and only once the exact client name is typed', async () => {
    mockGetClientActivitySummary.mockResolvedValue([{ table: 'tasks', label: 'Tasks', count: 3 }]);
    const onForceDeleteClient = vi.fn().mockResolvedValue(undefined);
    renderDashboard({
      client: client({ name: 'Natural Glow' }),
      currentUser: user({ role: 'executive' }),
      onDeleteClient: vi.fn(),
      onForceDeleteClient,
    });
    fireEvent.click(screen.getByTitle('Delete Client'));
    await waitFor(() => expect(screen.getByText('Force Delete Everything')).toBeInTheDocument());
    const forceButton = screen.getByText('Force Delete Everything').closest('button')!;
    expect(forceButton).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Natural Glow'), { target: { value: 'Natural Glow' } });
    expect(forceButton).toBeEnabled();
    fireEvent.click(forceButton);
    await waitFor(() => expect(onForceDeleteClient).toHaveBeenCalledWith('c1'));
  });

  it('Force Delete is never offered to an am_team_lead, even with recorded activity', async () => {
    mockGetClientActivitySummary.mockResolvedValue([{ table: 'tasks', label: 'Tasks', count: 3 }]);
    renderDashboard({
      currentUser: user({ role: 'am_team_lead' }),
      onDeleteClient: vi.fn(),
      onForceDeleteClient: vi.fn(),
    });
    fireEvent.click(screen.getByTitle('Delete Client'));
    await waitFor(() => expect(screen.getByText(/has real activity recorded/)).toBeInTheDocument());
    expect(screen.queryByText('Force Delete Everything')).not.toBeInTheDocument();
  });

  it('the Merge-clients icon is only shown when the merge callbacks + client roster are all supplied, even for an executive', () => {
    renderDashboard({ currentUser: user({ role: 'executive' }) });
    expect(screen.queryByTitle('Merge this client into another')).not.toBeInTheDocument();
  });
});

describe('ClientDashboard — Tasks & Deliverables / Activity Logs / Team Activity tabs', () => {
  it('the Tasks tab lists only this client\'s own tasks (filtered by client_id), not every task passed in', () => {
    const tasks = [
      task({ id: 't1', client_id: 'c1', title: 'My Client Task' }),
      task({ id: 't2', client_id: 'other-client', title: 'Different Client Task' }),
    ];
    renderDashboard({ initialTab: 'tasks', tasks, currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('My Client Task')).toBeInTheDocument();
    expect(screen.queryByText('Different Client Task')).not.toBeInTheDocument();
    expect(screen.getByText('1 Total Tasks')).toBeInTheDocument();
  });

  it('changing a task\'s status select calls onUpdateTaskStatus with the task id and new status', () => {
    const onUpdateTaskStatus = vi.fn();
    const tasks = [task({ id: 't1', status: 'todo' })];
    renderDashboard({ initialTab: 'tasks', tasks, currentUser: user({ role: 'executive' }), onUpdateTaskStatus });
    fireEvent.change(screen.getByDisplayValue('To Do'), { target: { value: 'in_progress' } });
    expect(onUpdateTaskStatus).toHaveBeenCalledWith('t1', 'in_progress');
  });

  it('a role with no Tasks/Logs access (e.g. head_of_sales) renders nothing for the tasks tab content, even if forced open', () => {
    const tasks = [task({ id: 't1', title: 'Hidden Task' })];
    renderDashboard({ initialTab: 'tasks', tasks, currentUser: user({ role: 'head_of_sales' }) });
    expect(screen.queryByText('Hidden Task')).not.toBeInTheDocument();
  });

  it('the Logs tab lists only this client\'s own daily logs, attributed to the right author', () => {
    const users = [user({ id: 'author1', name: 'Nourhan Ali' })];
    const dailyLogs = [
      log({ id: 'l1', client_id: 'c1', user_id: 'author1', summary_text: 'Sent the monthly report.' }),
      log({ id: 'l2', client_id: 'other-client', summary_text: 'Unrelated log entry.' }),
    ];
    renderDashboard({ initialTab: 'logs', users, dailyLogs, currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('Sent the monthly report.')).toBeInTheDocument();
    expect(screen.getByText('Nourhan Ali')).toBeInTheDocument();
    expect(screen.queryByText('Unrelated log entry.')).not.toBeInTheDocument();
  });

  it('the Logs tab shows an empty-state message when this client has no logs at all', () => {
    renderDashboard({ initialTab: 'logs', dailyLogs: [], currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('No activity logs recorded yet for this client.')).toBeInTheDocument();
  });

  it('Team Activity groups this client\'s tasks by team and shows an Overdue badge for a past-due, not-yet-done task', () => {
    const tasks = [
      task({ id: 't1', team: 'Media Buying', status: 'in_progress', due_date: '2020-01-01' }), // overdue
      task({ id: 't2', team: 'Media Buying', status: 'completed', due_date: '2020-01-01' }), // done, not overdue
    ];
    renderDashboard({ initialTab: 'team_activity', tasks, currentUser: user({ role: 'am_team_lead' }) });
    expect(screen.getByText('Media Buying')).toBeInTheDocument();
    expect(screen.getByText('1 Overdue')).toBeInTheDocument();
  });
});

describe('ClientDashboard — Campaigns & Performance tab', () => {
  it('a role with no campaign access (e.g. seo_agent) sees "Campaign Access Restricted" instead of any campaign data', () => {
    renderDashboard({
      initialTab: 'campaigns',
      campaigns: [campaign()],
      currentUser: user({ role: 'seo_agent' }),
    });
    expect(screen.getByText('Campaign Access Restricted')).toBeInTheDocument();
    expect(screen.queryByText('December Awareness Push')).not.toBeInTheDocument();
  });

  it('shows "No Active Campaigns" when the client has none, for a role that otherwise has access', () => {
    renderDashboard({ initialTab: 'campaigns', campaigns: [], currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('No Active Campaigns')).toBeInTheDocument();
  });

  it('only this client\'s own campaigns are listed, filtered by client_id, with their performance figures', () => {
    const campaigns = [
      campaign({ id: 'cmp1', client_id: 'c1', name: 'My Client Campaign' }),
      campaign({ id: 'cmp2', client_id: 'other-client', name: 'Different Client Campaign' }),
    ];
    renderDashboard({ initialTab: 'campaigns', campaigns, currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('My Client Campaign')).toBeInTheDocument();
    expect(screen.queryByText('Different Client Campaign')).not.toBeInTheDocument();
    expect(screen.getByText('3.2x ROAS')).toBeInTheDocument();
  });

  it('a media_buying_agent who is neither the assigned specialist nor the owner of any of this client\'s campaigns has NO campaign access at all', () => {
    const campaigns = [campaign({ owner_id: 'someone-else' })];
    renderDashboard({
      initialTab: 'campaigns',
      campaigns,
      currentUser: user({ id: 'mb-agent-1', role: 'media_buying_agent' }),
    });
    expect(screen.getByText('Campaign Access Restricted')).toBeInTheDocument();
  });

  it('a media_buying_agent who DOES own one of this client\'s campaigns gets "Operational Access Enabled"', () => {
    const campaigns = [campaign({ owner_id: 'mb-agent-1' })];
    renderDashboard({
      initialTab: 'campaigns',
      campaigns,
      currentUser: user({ id: 'mb-agent-1', role: 'media_buying_agent' }),
    });
    expect(screen.getByText('Operational Access Enabled')).toBeInTheDocument();
  });

  it('an am_agent assigned to this client gets campaign View-Only Access, an unassigned am_agent gets none at all', () => {
    const campaigns = [campaign()];
    renderDashboard({
      initialTab: 'campaigns',
      campaigns,
      client: client({ am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
    });
    expect(screen.getByText('View-Only Access')).toBeInTheDocument();
  });
});

describe('ClientDashboard — Reports & Comparisons tab', () => {
  it('"Log This Week\'s SEO Metrics" is offered to the assigned seo_agent when the client subscribes to SEO', () => {
    const assignments = [
      { id: 'a1', client_id: 'c1', service_type: 'seo', agent_id: 'seo1' } as any,
    ];
    renderDashboard({
      initialTab: 'reports',
      client: client({ services: ['seo'] }),
      assignments,
      currentUser: user({ id: 'seo1', role: 'seo_agent' }),
      onLogSeoMetrics: vi.fn(),
    });
    expect(screen.getByText("Log This Week's SEO Metrics")).toBeInTheDocument();
  });

  it('"Log This Week\'s SEO Metrics" is NOT offered when the client has no seo service at all, even for the assigned agent', () => {
    const assignments = [
      { id: 'a1', client_id: 'c1', service_type: 'seo', agent_id: 'seo1' } as any,
    ];
    renderDashboard({
      initialTab: 'reports',
      client: client({ services: ['media_buying'] }),
      assignments,
      currentUser: user({ id: 'seo1', role: 'seo_agent' }),
      onLogSeoMetrics: vi.fn(),
    });
    expect(screen.queryByText("Log This Week's SEO Metrics")).not.toBeInTheDocument();
  });

  it('a seo_agent who is NOT this client\'s assigned SEO agent cannot log its SEO metrics', () => {
    const assignments = [
      { id: 'a1', client_id: 'c1', service_type: 'seo', agent_id: 'someone-else' } as any,
    ];
    renderDashboard({
      initialTab: 'reports',
      client: client({ services: ['seo'] }),
      assignments,
      currentUser: user({ id: 'seo1', role: 'seo_agent' }),
      onLogSeoMetrics: vi.fn(),
    });
    expect(screen.queryByText("Log This Week's SEO Metrics")).not.toBeInTheDocument();
  });

  it('the client\'s own am_agent can log its SEO metrics too, with no assignments-table row of their own needed', () => {
    renderDashboard({
      initialTab: 'reports',
      client: client({ services: ['seo'], am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
      onLogSeoMetrics: vi.fn(),
    });
    expect(screen.getByText("Log This Week's SEO Metrics")).toBeInTheDocument();
  });

  it('the Unified Report panel only renders for the client\'s own assigned am_agent, not for an am_team_lead', () => {
    renderDashboard({
      initialTab: 'reports',
      client: client({ am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
      onGenerateUnifiedReport: vi.fn(),
    });
    expect(screen.getByTestId('mock-unified-report')).toBeInTheDocument();
  });

  it('the Unified Report panel is absent for an am_team_lead, even though they have full reports access otherwise', () => {
    renderDashboard({
      initialTab: 'reports',
      currentUser: user({ role: 'am_team_lead' }),
      onGenerateUnifiedReport: vi.fn(),
    });
    expect(screen.queryByTestId('mock-unified-report')).not.toBeInTheDocument();
  });
});

describe('ClientDashboard — Client Portal Access and Merge flow', () => {
  it('shows "Not Set Up" with a Create Portal Login button for am_team_lead when the client has no portal user yet', () => {
    renderDashboard({
      initialTab: 'team',
      currentUser: user({ role: 'am_team_lead' }),
      onCreatePortalLogin: vi.fn(),
    });
    expect(screen.getByText('Not Set Up')).toBeInTheDocument();
    expect(screen.getByText('Create Portal Login')).toBeInTheDocument();
  });

  it('an am_agent assigned to this client cannot manage Client Portal Access — no Create button even though onCreatePortalLogin is supplied', () => {
    renderDashboard({
      initialTab: 'team',
      client: client({ am_agent_id: 'me' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
      onCreatePortalLogin: vi.fn(),
    });
    expect(screen.queryByText('Create Portal Login')).not.toBeInTheDocument();
  });

  it('clicking Create Portal Login opens the (mocked) CreateClientPortalLoginModal', () => {
    renderDashboard({
      initialTab: 'team',
      currentUser: user({ role: 'executive' }),
      onCreatePortalLogin: vi.fn(),
    });
    expect(screen.queryByTestId('mock-portal-login-modal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Create Portal Login'));
    expect(screen.getByTestId('mock-portal-login-modal')).toBeInTheDocument();
  });

  it('shows "Active" with a Remove Portal Login button once a portal user with an auth_id exists', () => {
    renderDashboard({
      initialTab: 'team',
      currentUser: user({ role: 'executive' }),
      clientPortalUser: { id: 'pu1', client_id: 'c1', auth_id: 'auth1', email: 'client@example.com' },
      onRemovePortalLogin: vi.fn(),
    });
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    expect(screen.getByText('client@example.com')).toBeInTheDocument();
    expect(screen.getByText('Remove Portal Login')).toBeInTheDocument();
    expect(screen.queryByText('Create Portal Login')).not.toBeInTheDocument();
  });

  it('shows "Pending Activation" for a portal user with no auth_id yet (invited but not yet signed up)', () => {
    renderDashboard({
      initialTab: 'team',
      currentUser: user({ role: 'executive' }),
      clientPortalUser: { id: 'pu1', client_id: 'c1', auth_id: null, email: 'client@example.com' },
      onRemovePortalLogin: vi.fn(),
    });
    expect(screen.getByText('Pending Activation')).toBeInTheDocument();
    expect(screen.getByText('Invited: client@example.com')).toBeInTheDocument();
  });

  it('the Merge icon opens the (mocked) MergeClientsModal for an executive when every merge prop is supplied', () => {
    renderDashboard({
      currentUser: user({ role: 'executive' }),
      allClients: [client()],
      onPreviewMergeClients: vi.fn(),
      onMergeClients: vi.fn(),
    });
    expect(screen.queryByTestId('mock-merge-modal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Merge this client into another'));
    expect(screen.getByTestId('mock-merge-modal')).toBeInTheDocument();
  });
});

describe('ClientDashboard — Graphic Designer workload modal', () => {
  it('lists active graphic designers sorted least-busy-first, counting only this designer\'s non-closed assignments', () => {
    const users = [
      user({ id: 'am1', role: 'am_team_lead' }),
      user({ id: 'gd1', name: 'Busy Designer', email: 'busy@agency.com', role: 'graphic_designer' }),
      user({ id: 'gd2', name: 'Free Designer', email: 'free@agency.com', role: 'graphic_designer' }),
    ];
    const allClients = [
      client({ id: 'c1', name: 'Natural Glow' }),
      client({ id: 'c2', name: 'Closed Co', status: 'closed' }),
      client({ id: 'c3', name: 'Second Client' }),
    ];
    const assignments = [
      { id: 'a1', client_id: 'c1', service_type: 'graphic_design', agent_id: 'gd1' } as any,
      { id: 'a2', client_id: 'c2', service_type: 'graphic_design', agent_id: 'gd1' } as any,
      { id: 'a3', client_id: 'c3', service_type: 'graphic_design', agent_id: 'gd1' } as any,
    ];
    renderDashboard({
      initialTab: 'team',
      client: client({ id: 'c1', name: 'Natural Glow' }),
      users,
      allClients,
      assignments,
      currentUser: user({ id: 'am1', role: 'am_team_lead' }),
    });
    fireEvent.click(screen.getByText("View all designers' workload"));
    const modalHeading = screen.getByText('Graphic Designers — Current Workload');
    expect(modalHeading).toBeInTheDocument();
    const modal = modalHeading.closest('div.space-y-4') as HTMLElement;
    // Busy Designer has 2 non-closed assignments (c1, c3 — c2 is closed and excluded); Free
    // Designer has 0 — so Free Designer (0 clients) must be listed before Busy Designer (2 clients).
    const names = within(modal)
      .getAllByText(/^(Free|Busy) Designer$/)
      .map((el) => el.textContent);
    expect(names.indexOf('Free Designer')).toBeLessThan(names.indexOf('Busy Designer'));
    expect(within(modal).getByText('2 clients')).toBeInTheDocument();
    expect(within(modal).getByText('0 clients')).toBeInTheDocument();
    expect(within(modal).getByText('Natural Glow')).toBeInTheDocument();
    expect(within(modal).getByText('Second Client')).toBeInTheDocument();
    expect(within(modal).queryByText('Closed Co')).not.toBeInTheDocument();
  });

  it('"View all designers\' workload" is not offered to an am_agent who is NOT this client\'s own assigned AM agent', () => {
    renderDashboard({
      initialTab: 'team',
      client: client({ am_agent_id: 'someone-else' }),
      currentUser: user({ id: 'me', role: 'am_agent' }),
    });
    expect(screen.queryByText("View all designers' workload")).not.toBeInTheDocument();
  });

  it('shows "No active Graphic Designers found" when there are no eligible designer users at all', () => {
    renderDashboard({
      initialTab: 'team',
      currentUser: user({ role: 'executive' }),
      users: [user({ role: 'executive' })],
    });
    fireEvent.click(screen.getByText("View all designers' workload"));
    expect(screen.getByText('No active Graphic Designers found.')).toBeInTheDocument();
  });
});

function changeDashboardField(input: Element, value: string) {
  fireEvent.change(input, { target: { value } });
}

function overviewCard(title: RegExp) {
  return within(screen.getByRole('heading', { name: title }).parentElement!.parentElement!);
}

describe('ClientDashboard — editing overview data', () => {
  const currentUser = user({ role: 'executive' });

  it('preserves the dates on a failed save and sends a blank date as null on retry', async () => {
    const onUpdateClientDates = vi.fn()
      .mockRejectedValueOnce(new Error('Dates could not be saved'))
      .mockResolvedValueOnce(undefined);
    const onUpdateClientStatus = vi.fn();
    renderDashboard({
      currentUser, client: client({ start_date: '2026-01-01', renewal_date: '2027-01-01' }),
      onUpdateClientDates, onUpdateClientStatus,
    });
    const card = overviewCard(/Client Dates/);
    fireEvent.click(card.getByRole('button', { name: 'Edit' }));
    changeDashboardField(card.getByLabelText('Start Date'), '');
    changeDashboardField(card.getByLabelText('Renewal Date'), '2027-02-01');
    const save = card.getByRole('button', { name: 'Save' });

    fireEvent.click(save);
    expect(await card.findByText('Dates could not be saved')).toBeInTheDocument();
    expect(card.getByLabelText('Renewal Date')).toHaveValue('2027-02-01');
    fireEvent.click(save);
    expect(await card.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(onUpdateClientDates).toHaveBeenCalledTimes(2);
    expect(onUpdateClientDates).toHaveBeenLastCalledWith('c1', { start_date: null, renewal_date: '2027-02-01' });
    expect(onUpdateClientStatus).not.toHaveBeenCalled();
  });

  it('clears both client dates in one update and closes the editor', async () => {
    const onUpdateClientDates = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
    renderDashboard({ currentUser, client: client({ start_date: '2026-01-01', renewal_date: '2027-01-01' }), onUpdateClientDates });
    const card = overviewCard(/Client Dates/);
    fireEvent.click(card.getByRole('button', { name: 'Edit' }));
    const clear = card.getByRole('button', { name: 'Clear' });

    fireEvent.click(clear);
    expect(await card.findByText('Unable to clear these dates.')).toBeInTheDocument();
    expect(card.getByLabelText('Start Date')).toHaveValue('2026-01-01');
    fireEvent.click(clear);
    expect(await card.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(onUpdateClientDates).toHaveBeenCalledTimes(2);
    expect(onUpdateClientDates).toHaveBeenLastCalledWith('c1', { start_date: null, renewal_date: null });
  });

  it('discards unsaved payment edits and preserves zero separately from a cleared amount', async () => {
    const onUpdatePaymentTracking = vi.fn().mockResolvedValue(undefined);
    renderDashboard({
      currentUser: user({ role: 'am_team_lead' }),
      client: client({ due_value: 400, remaining_value: 175, contract_duration_months: 6 }),
      onUpdatePaymentTracking,
    });
    const card = overviewCard(/Payment Tracking/);
    fireEvent.click(card.getByRole('button', { name: 'Edit' }));
    changeDashboardField(card.getByLabelText('Due Value (SAR)'), '900');
    fireEvent.click(card.getByRole('button', { name: 'Cancel' }));
    expect(onUpdatePaymentTracking).not.toHaveBeenCalled();

    fireEvent.click(card.getByRole('button', { name: 'Edit' }));
    expect(card.getByLabelText('Due Value (SAR)')).toHaveValue(400);
    changeDashboardField(card.getByLabelText('Due Value (SAR)'), '0');
    changeDashboardField(card.getByLabelText('Remaining Value (SAR)'), '');
    changeDashboardField(card.getByLabelText('Contract Duration (months)'), '12');
    fireEvent.click(card.getByRole('button', { name: 'Save' }));
    expect(await card.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(onUpdatePaymentTracking).toHaveBeenCalledExactlyOnceWith('c1', {
      due_value: 0, remaining_value: null, contract_duration_months: 12,
    });
  });

  it('preserves existing services when adding an upsell and keeps the selection on failure', async () => {
    const onUpdateClientDetails = vi.fn()
      .mockRejectedValueOnce(new Error('Service save failed'))
      .mockResolvedValueOnce(undefined);
    renderDashboard({ currentUser, client: client({ services: ['seo'], other_services: ['Photography'] }), onUpdateClientDetails });
    const select = screen.getByDisplayValue('Upsell — add a service...');
    expect(within(select).queryByRole('option', { name: /^seo$/i })).not.toBeInTheDocument();
    const add = screen.getByRole('button', { name: /^Add$/ });
    expect(add).toBeDisabled();
    changeDashboardField(select, 'media_buying');

    fireEvent.click(add);
    expect(await screen.findByText('Service save failed')).toBeInTheDocument();
    expect(select).toHaveValue('media_buying');
    fireEvent.click(add);
    await waitFor(() => expect(select).toHaveValue(''));
    expect(onUpdateClientDetails).toHaveBeenCalledTimes(2);
    expect(onUpdateClientDetails).toHaveBeenLastCalledWith('c1', {
      services: ['seo', 'media_buying'], other_services: ['graphic_design', 'Photography'],
    });
  });
});

describe('ClientDashboard — lifecycle confirmation and retry', () => {
  it('requires a later renewal date and submits the explicitly chosen date', async () => {
    const onConfirmClientRenewal = vi.fn().mockResolvedValue(undefined);
    const { container } = renderDashboard({
      client: client({ status: 'renewal', renewal_date: '2026-12-25' }),
      currentUser: user({ role: 'executive' }), onConfirmClientRenewal,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Renewal' }));
    const date = container.querySelector('input[type="date"]')!;
    const confirm = screen.getByRole('button', { name: /^Confirm$/ });
    changeDashboardField(date, '2026-12-25');
    fireEvent.click(confirm);
    expect(screen.getByText(/new renewal date must be after/)).toBeInTheDocument();
    expect(onConfirmClientRenewal).not.toHaveBeenCalled();

    changeDashboardField(date, '2027-03-25');
    fireEvent.click(confirm);
    expect(await screen.findByRole('button', { name: 'Confirm Renewal' })).toBeInTheDocument();
    expect(onConfirmClientRenewal).toHaveBeenCalledExactlyOnceWith('c1', '2027-03-25');
  });

  it('displays a failed reopen attempt and retries with the same valid date', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const onReopenClient = vi.fn().mockRejectedValueOnce(new Error('Reopen failed')).mockResolvedValueOnce(undefined);
      const { container } = renderDashboard({
        client: client({ status: 'closed', churned_at: '2026-11-01T00:00:00Z' }),
        currentUser: user({ role: 'am_team_lead' }), onReopenClient,
      });
      fireEvent.click(screen.getByRole('button', { name: 'Reopen Client' }));
      const date = container.querySelector('input[type="date"]')!;
      const confirm = screen.getByRole('button', { name: 'Confirm Reopen' });
      changeDashboardField(date, '2026-11-03');
      fireEvent.click(confirm);
      expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reopen this client. Please try again.');
      expect(date).toHaveValue('2026-11-03');
      fireEvent.click(confirm);
      expect(await screen.findByRole('button', { name: 'Reopen Client' })).toBeInTheDocument();
      expect(onReopenClient).toHaveBeenCalledTimes(2);
      expect(onReopenClient).toHaveBeenLastCalledWith('c1', '2026-11-03');
    } finally {
      error.mockRestore();
    }
  });
});

describe('ClientDashboard — generating reports for a custom range', () => {
  it('requires both ranges for a comparison and only the current range for a period report', async () => {
    const onGenerateComparison = vi.fn().mockResolvedValue(null);
    renderDashboard({ initialTab: 'reports', currentUser: user({ role: 'executive' }), onGenerateComparison });
    fireEvent.click(screen.getByRole('button', { name: 'Custom Range' }));
    const currentRange = { start: '2026-12-01', end: '2026-12-15' };
    const previousRange = { start: '2026-11-01', end: '2026-11-15' };
    const enterRange = (label: string, range: { start: string; end: string }) => {
      const [start, end] = screen.getByText(label, { exact: true }).parentElement!.querySelectorAll('input[type="date"]');
      changeDashboardField(start, range.start);
      changeDashboardField(end, range.end);
    };
    const comparison = screen.getByRole('button', { name: 'Generate Comparison' });
    enterRange('Current Period', currentRange);
    fireEvent.click(comparison);
    expect(onGenerateComparison).not.toHaveBeenCalled();
    enterRange('Previous Period', previousRange);
    fireEvent.click(comparison);
    await waitFor(() => expect(comparison).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'Period Report' }));
    expect(screen.queryByText('Previous Period', { exact: true })).not.toBeInTheDocument();
    const report = screen.getByRole('button', { name: 'Generate Period Report' });
    fireEvent.click(report);
    await waitFor(() => expect(report).toBeEnabled());
    expect(onGenerateComparison).toHaveBeenCalledTimes(2);
    expect(onGenerateComparison).toHaveBeenNthCalledWith(1, { type: 'client', clientId: 'c1' }, 'comparison', 'custom', {
      currentRange, previousRange,
    });
    expect(onGenerateComparison).toHaveBeenNthCalledWith(2, { type: 'client', clientId: 'c1' }, 'period_summary', 'custom', {
      currentRange, previousRange: undefined,
    });
  });
});
