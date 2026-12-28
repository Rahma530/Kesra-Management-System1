// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ClientRenewalsPage } from './ClientRenewalsPage';
import type {
  UserRecord, ClientRecord, ClientRenewalPaymentRecord, ClientRenewalEventRecord,
  ClientUpsellEventRecord, ClientPercentageAgreementRecord,
} from '../types/database';

const { createSignedUrl } = vi.hoisted(() => ({
  createSignedUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://files.example/${path}` } })),
}));
vi.mock('../lib/supabase', () => ({ supabase: { storage: { from: () => ({ createSignedUrl }) } } }));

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
    payment_channel: 'mahdy',
    renewal_value: 1200,
    renewal_duration_months: 1,
    transfer_screenshot_paths: [],
    new_contract_paths: [],
    created_at: '2026-12-01T00:00:00Z',
    recorded_by: 'agent1',
    ...overrides,
  };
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

// Bug fixed 2026-12-28 (owner report: the "All Services" filter dropdown shown above the client
// list — on every sub-tab, Upsell included — was missing real services, specifically Moderation):
// CORE_SERVICE_FILTERS had gone stale and was never updated when 'branding' and later
// 'moderation' (2026-12-03) were promoted into real ServiceTypes elsewhere in the app.
describe('ClientRenewalsPage — "All Services" filter dropdown', () => {
  it('lists every real service, including Moderation and Branding (not just the original 3 core services)', () => {
    renderPage({ currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    const serviceSelect = screen.getByDisplayValue('All Services') as HTMLSelectElement;
    const optionLabels = Array.from(serviceSelect.options).map((o) => o.textContent);
    expect(optionLabels).toEqual(
      expect.arrayContaining(['SEO', 'Social Media', 'Media Buying', 'Moderation', 'Branding'])
    );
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

  // Bug fixed 2026-12-28 (owner report: the shared From/To date-range filter didn't show on the
  // "Achievements" tab): the visibility condition was still keyed to the sub-tabs' OLD internal
  // names from before the 2026-12-05 reorganization — 'all_achievements' (today's "Achievements"
  // button) and 'performance' (Team Performance, which already reads this same range) were both
  // missing from it, so switching to either tab hid the From/To inputs entirely.
  it('shows the shared From/To date-range filter on every sub-tab, including Achievements and Team Performance', () => {
    renderPage({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }) });
    // Default tab ("Due") already had the filter before this fix.
    expect(screen.getByLabelText('From')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Achievements \(/ }));
    expect(screen.getByLabelText('From')).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Team Performance' }));
    expect(screen.getByLabelText('From')).toBeInTheDocument();
    expect(screen.getByLabelText('To')).toBeInTheDocument();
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

  // Bug fixed 2026-12-28 (owner report: this page's Achieved total/percentage never matched its
  // Target whenever a New Client registration was in range, because the credited "Value" was the
  // client's EXPECTED monthly retainer (contract_value), not what was actually paid at
  // registration. Actual paid = due_value ("Total Contract Value") minus remaining_value
  // ("Remaining Amount") — here due_value=5000, remaining_value=2000, so actual paid=3000, which
  // must be both the combined feed's own "Value" column AND what the Achieved/Target summary sums
  // — contract_value (1200, a different, unrelated monthly-retainer figure) must appear nowhere.
  //
  // Round 2 (owner report, same day): the "New Client" tab's OWN list (not just the combined
  // Achievements feed) still showed contract_value directly under its "Contract Value" column —
  // same underlying mistake, missed in round 1 because that fix only touched the combined feed
  // and the Achieved summary. Covered here too, on both the desktop table and mobile cards.
  it('credits a New Client registration\'s ACTUAL PAID amount (due_value - remaining_value), not its monthly-retainer contract_value, in the combined Value column, the Achieved/Target summary, AND the New Client tab\'s own list', () => {
    const clients = [
      client({
        id: 'c2',
        name: 'Self Added Client',
        am_renewal_registered_by: 'agent1',
        created_at: '2026-12-05T00:00:00Z',
        contract_value: 1200,
        due_value: 5000,
        remaining_value: 2000,
      }),
    ];
    renderPage({ clients, currentUser: user({ id: 'agent1', role: 'am_agent' }) });

    fireEvent.click(screen.getByText(/^Achievements \(/));
    expect(screen.getAllByText('3,000').length).toBeGreaterThan(0);
    expect(screen.queryByText('1,200')).not.toBeInTheDocument();
    expect(screen.getByText('Achieved:').parentElement).toHaveTextContent('Achieved: 3,000');

    // Don't use showEventTab here — it resets the From/To range, and those inputs aren't even
    // present while the combined Achievements tab (just clicked above) is active; the default
    // range already covers this client's 2026-12-05 registration, same as the Achievements
    // assertions above, so just switch tabs directly.
    fireEvent.click(screen.getByRole('button', { name: /^New Client \(/ }));
    // jsdom renders both the desktop table and the mobile cards, so '3,000' shows up twice here.
    expect(screen.getAllByText('3,000').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('1,200')).not.toBeInTheDocument();
  });

  it('credits a PARTIALLY-paid renewal\'s ACTUAL PAID amount, not the full agreed renewal_value, in the combined Value column (round 3 — owner audit request)', () => {
    const clients = [
      client({
        id: 'c3',
        name: 'Partial Payer',
        renewal_history_count: 1,
        renewal_value: 5000,
      }),
    ];
    const clientRenewalPayments = [
      payment({ id: 'p-partial', client_id: 'c3', renewal_sequence: 1, amount_paid: 2000, payment_date: '2026-12-10' }),
    ];
    renderPage({ clients, clientRenewalPayments, currentUser: user({ id: 'agent1', role: 'am_agent' }) });

    fireEvent.click(screen.getByText(/^Achievements \(/));
    // The combined feed's single "Value" column must show what was actually paid toward this
    // cycle (2,000 — a partial payment), never the full agreed renewal_value (5,000) — the same
    // class of mistake as the New Client bug above, but for a Renewal row instead.
    expect(screen.getAllByText('2,000').length).toBeGreaterThan(0);
    expect(screen.queryByText('5,000')).not.toBeInTheDocument();
  });
});

const contract = {
  id: 'contract-1', client_id: 'c1', filename: 'agreement.pdf', storage_path: 'c1/agreement.pdf',
  file_size: 100, mime_type: 'application/pdf', uploaded_by: 'agent1', uploaded_at: '2026-12-01T00:00:00Z',
};
const catalogOption = { id: 'custom-1', label: 'Newsletter', created_by: 'agent1', created_at: '2026-12-01T00:00:00Z' };

function openWorkflow(overrides: Partial<ComponentProps<typeof ClientRenewalsPage>> = {}) {
  const props = baseProps({
    clients: [client({ services: ['seo'], contract_value: 1200, renewal_value: 900 })],
    currentUser: user({ id: 'agent1' }),
    ...overrides,
  });
  render(<ClientRenewalsPage {...props} />);
  return props;
}

function popover(title: string) {
  return within(screen.getByRole('heading', { name: `${title} — Natural Glow` }).parentElement!.parentElement!);
}

function openRegisteredEvent(name: 'Upsell' | 'Percentage') {
  fireEvent.click(screen.getByRole('button', { name: 'Register Event' }));
  fireEvent.click(screen.getByText(name, { selector: 'button span' }));
  const search = screen.getByPlaceholderText('Search your clients...');
  enter(search, 'natural');
  fireEvent.click(within(search.parentElement!.parentElement!).getByRole('button', { name: 'Natural Glow' }));
}

function openPayment(name: 'Record Payment' | 'Add Payment') {
  // The same row action appears in both the desktop and mobile layouts.
  fireEvent.click(screen.getAllByRole('button', { name })[0]);
  return popover(name);
}

function enter(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

function attach(input: HTMLElement, file: File) {
  fireEvent.change(input, { target: { files: [file] } });
}

function receipt() {
  return new File(['fixture'], 'receipt.png', { type: 'image/png' });
}

beforeAll(() => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:https://example.test/receipt');
    static revokeObjectURL = vi.fn();
  });
});

afterAll(() => { vi.unstubAllGlobals(); });

describe('ClientRenewalsPage — recording payments', () => {
  it('validates required payment fields in order and uploads the new contract before saving', async () => {
    const props = openWorkflow({ clients: [client({ services: [] })] });
    const form = openPayment('Record Payment');
    const save = form.getByRole('button', { name: 'Record Payment' });
    const screenshot = receipt();
    const file = new File(['agreement'], 'new-agreement.pdf', { type: 'application/pdf' });

    fireEvent.click(save);
    expect(form.getByText('Renewal value is required.')).toBeInTheDocument();
    enter(form.getByLabelText('Renewal Value'), '2000');
    fireEvent.click(save);
    expect(form.getByText('Amount paid is required.')).toBeInTheDocument();
    enter(form.getByLabelText('Amount Paid Now'), '500');
    fireEvent.click(save);
    expect(form.getByText('At least one transfer screenshot is required.')).toBeInTheDocument();
    attach(form.getByLabelText(/Transfer Screenshot/), screenshot);
    fireEvent.click(save);
    expect(form.getByText('The next renewal date is required.')).toBeInTheDocument();
    enter(form.getByLabelText(/Next Renewal Date/), '2027-03-25');
    fireEvent.click(save);
    expect(form.getByText(/A contract file is required/)).toBeInTheDocument();
    expect(props.onRecordRenewalPayment).not.toHaveBeenCalled();

    const contractInput = [...form.getByText('Contract (required)').parentElement!.querySelectorAll('input')]
      .find((input) => input.type === 'file')!;
    attach(contractInput, file);
    enter(form.getByLabelText('Paid To'), 'kesra');
    enter(form.getByLabelText('Renewal Duration'), '3');
    fireEvent.click(save);

    await waitFor(() => expect(screen.queryByRole('heading', { name: /Record Payment —/ })).not.toBeInTheDocument());
    expect(props.onUploadClientContract).toHaveBeenCalledExactlyOnceWith('c1', file);
    expect(props.onRecordRenewalPayment).toHaveBeenCalledExactlyOnceWith('c1', {
      renewalValue: 2000, amountPaid: 500, paymentChannel: 'kesra', renewalDurationMonths: 3,
      transferScreenshots: [screenshot], nextRenewalDate: '2027-03-25', newContracts: [file],
    });
    expect(props.onUploadClientContract.mock.invocationCallOrder[0]).toBeLessThan(props.onRecordRenewalPayment.mock.invocationCallOrder[0]);
  });

  it('prefills the current contract value and keeps the newest existing contract', async () => {
    const old = { ...contract, id: 'old-contract', filename: 'old.pdf', storage_path: 'c1/old.pdf', uploaded_at: '2026-01-01T00:00:00Z' };
    const props = openWorkflow({ clientContracts: [old, contract] });
    const form = openPayment('Record Payment');

    expect(form.getByLabelText('Renewal Value')).toHaveValue(1200);
    expect(form.getByLabelText(/Next Renewal Date/)).toHaveValue('');
    expect(form.getByRole('radio', { name: 'Keep existing contract' })).toBeChecked();
    await waitFor(() => expect(createSignedUrl).toHaveBeenCalledWith(contract.storage_path, 300));
    enter(form.getByLabelText('Amount Paid Now'), '300');
    enter(form.getByLabelText(/Next Renewal Date/), '2027-01-25');
    attach(form.getByLabelText(/Transfer Screenshot/), receipt());
    fireEvent.click(form.getByRole('button', { name: 'Record Payment' }));

    await waitFor(() => expect(props.onRecordRenewalPayment).toHaveBeenCalledWith('c1', expect.objectContaining({
      renewalValue: 1200, amountPaid: 300, paymentChannel: 'mahdy', renewalDurationMonths: 1, newContracts: [],
    })));
    expect(props.onUploadClientContract).not.toHaveBeenCalled();
  });

  it('shows a payment failure and leaves the entered data available for retry', async () => {
    const onRecordRenewalPayment = vi.fn().mockRejectedValue({ message: 'Payment could not be saved.' });
    openWorkflow({ clientContracts: [contract], onRecordRenewalPayment });
    const form = openPayment('Record Payment');
    enter(form.getByLabelText('Amount Paid Now'), '300');
    enter(form.getByLabelText(/Next Renewal Date/), '2027-01-25');
    attach(form.getByLabelText(/Transfer Screenshot/), receipt());
    fireEvent.click(form.getByRole('button', { name: 'Record Payment' }));

    expect(await form.findByText('Payment could not be saved.')).toBeInTheDocument();
    expect(form.getByLabelText('Amount Paid Now')).toHaveValue(300);
    expect(form.getByRole('button', { name: 'Record Payment' })).toBeEnabled();
  });

  it('adds a subsequent installment with its proof without starting a new renewal', async () => {
    const props = openWorkflow({
      clients: [client({ services: ['seo'], renewal_history_count: 1 })], clientRenewalPayments: [payment()],
    });
    fireEvent.click(screen.getByRole('button', { name: /^Renewal \(/ }));
    const form = openPayment('Add Payment');
    const save = form.getByRole('button', { name: 'Add Payment' });
    const screenshot = receipt();

    fireEvent.click(save);
    expect(form.getByText('Amount paid is required.')).toBeInTheDocument();
    enter(form.getByLabelText('Amount Paid Now'), '275');
    fireEvent.click(save);
    expect(form.getByText('At least one transfer screenshot is required.')).toBeInTheDocument();
    attach(form.getByLabelText(/Transfer Screenshot/), screenshot);
    await act(async () => { fireEvent.click(save); });

    expect(props.onAddRenewalInstallment).toHaveBeenCalledExactlyOnceWith('c1', {
      amountPaid: 275, paymentChannel: 'mahdy', transferScreenshots: [screenshot],
    });
    expect(props.onRecordRenewalPayment).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: /Add Payment —/ })).not.toBeInTheDocument();
  });
});

describe('ClientRenewalsPage — registering sales events', () => {
  it.each([
    { choice: 'media_buying', core: ['seo', 'media_buying'], other: ['graphic_design'], addedService: 'media_buying', addedOther: null },
    { choice: 'custom:Newsletter', core: ['seo'], other: ['graphic_design', 'Newsletter'], addedService: null, addedOther: 'Newsletter' },
    // Bug fixed 2026-12-28 (owner report: core services weren't selectable/didn't record right in
    // Upsell): 'seo' is a service this client ALREADY has (openWorkflow's fixture) — picking it
    // must still correctly record added_service: 'seo', not silently come back null the way the
    // old before/after diff against the client's existing services used to.
    { choice: 'seo', core: ['seo'], other: ['graphic_design'], addedService: 'seo', addedOther: null },
  ])('logs the added value and classifies the chosen service ($choice)', async ({ choice, core, other, addedService, addedOther }) => {
    const props = openWorkflow({ upsellServiceOptions: [catalogOption] });
    openRegisteredEvent('Upsell');
    const form = popover('Upsell');
    const save = form.getByRole('button', { name: 'Add Upsell' });

    fireEvent.click(save);
    expect(form.getByText('Select a service to add.')).toBeInTheDocument();
    // Bug fixed 2026-12-28: SEO (a service this client already has, per openWorkflow's fixture)
    // must still be offered — an Upsell can legitimately be on an already-held service (e.g. more
    // value on an existing SEO retainer), so the dropdown no longer excludes it.
    expect(form.getByRole('option', { name: /^SEO$/i })).toBeInTheDocument();
    enter(form.getByLabelText('Add Service'), choice);
    fireEvent.click(save);
    expect(form.getByText('Enter the value this Upsell is adding.')).toBeInTheDocument();
    enter(form.getByLabelText(/^Added Value/), '650');
    await act(async () => { fireEvent.click(save); });

    expect(props.onRecordUpsell).toHaveBeenCalledExactlyOnceWith('c1', {
      services: core, other_services: other, added_value: 650, added_service: addedService,
      added_other_service: addedOther, payment_channel: 'mahdy',
    });
    expect(screen.queryByRole('heading', { name: /Upsell —/ })).not.toBeInTheDocument();
  });

  it('lets agents add trimmed catalog labels and hides the removal control', async () => {
    const props = openWorkflow({ upsellServiceOptions: [catalogOption] });
    openRegisteredEvent('Upsell');
    const form = popover('Upsell');
    const label = form.getByPlaceholderText('e.g. Moderation');
    const add = form.getByRole('button', { name: 'Add' });

    fireEvent.click(add);
    expect(form.getByText('Type a service name first.')).toBeInTheDocument();
    enter(label, '  Creative Audit  ');
    await act(async () => { fireEvent.click(add); });

    expect(props.onAddUpsellServiceOption).toHaveBeenCalledExactlyOnceWith('Creative Audit');
    expect(label).toHaveValue('');
    expect(form.queryByTitle('Remove "Newsletter" from the catalog')).not.toBeInTheDocument();
  });

  it('validates percentage agreements and records the duration, percentage and receipt', async () => {
    const callback = vi.fn().mockResolvedValue(undefined);
    openWorkflow({ onRecordPercentageAgreement: callback });
    openRegisteredEvent('Percentage');
    const form = popover('Percentage Agreement');
    const save = form.getByRole('button', { name: 'Record Agreement' });
    const screenshot = receipt();

    fireEvent.click(save);
    expect(form.getByText('Enter a positive target value.')).toBeInTheDocument();
    enter(form.getByLabelText('Target Value'), '50000');
    enter(form.getByLabelText('Agreement Start Date'), '2026-12-01');
    enter(form.getByPlaceholderText('e.g. 10'), '125');
    fireEvent.click(save);
    expect(form.getByText('Enter a percentage rate between 0 and 100.')).toBeInTheDocument();
    enter(form.getByPlaceholderText('e.g. 10'), '10');
    fireEvent.click(save);
    expect(form.getByText('Upload at least one transfer proof screenshot.')).toBeInTheDocument();
    expect(callback).not.toHaveBeenCalled();
    attach(form.getByLabelText(/Transfer Screenshot/), screenshot);
    await act(async () => { fireEvent.click(save); });

    expect(callback).toHaveBeenCalledExactlyOnceWith('c1', {
      targetValue: 50000, agreementStartDate: '2026-12-01', agreementEndDate: null, durationMonths: 1,
      calculationMode: 'percentage', percentageRate: 10, commissionAmount: null, paymentChannel: 'mahdy',
      contractId: null, transferScreenshots: [screenshot],
    });
  });

  it('validates date order and records a fixed commission with the existing contract', async () => {
    const callback = vi.fn().mockResolvedValue(undefined);
    openWorkflow({ clientContracts: [contract], onRecordPercentageAgreement: callback });
    openRegisteredEvent('Percentage');
    const form = popover('Percentage Agreement');
    const save = form.getByRole('button', { name: 'Record Agreement' });
    const start = form.getByLabelText('Agreement Start Date');

    enter(form.getByLabelText('Target Value'), '50000');
    enter(start, '2026-12-01');
    fireEvent.click(form.getByRole('radio', { name: 'Exact end date' }));
    fireEvent.click(form.getByRole('radio', { name: 'Fixed amount' }));
    const end = Array.from(start.closest('label')!.parentElement!.querySelectorAll<HTMLInputElement>('input[type="date"]'))
      .find(input => input !== start)!;
    enter(end, '2026-11-30');
    fireEvent.click(save);
    expect(form.getByText('The end date cannot be before the start date.')).toBeInTheDocument();
    enter(end, '2026-12-31');
    enter(form.getByPlaceholderText('e.g. 3000'), '3250');
    attach(form.getByLabelText(/Transfer Screenshot/), receipt());
    fireEvent.click(form.getByRole('button', { name: 'View' }));
    expect(await form.findByRole('link', { name: 'Open contract in a new tab' })).toHaveAttribute('href', 'https://files.example/c1/agreement.pdf');
    await act(async () => { fireEvent.click(save); });

    expect(callback).toHaveBeenCalledExactlyOnceWith('c1', expect.objectContaining({
      agreementEndDate: '2026-12-31', durationMonths: null, calculationMode: 'fixed_amount',
      percentageRate: null, commissionAmount: 3250, contractId: contract.id,
    }));
  });
});

function setRenewalRange(from: string, to: string) {
  enter(screen.getByLabelText('From'), from);
  enter(screen.getByLabelText('To'), to);
}

function openRenewalTab() {
  setRenewalRange('2026-11-24', '2026-12-23');
  fireEvent.click(screen.getByRole('button', { name: /^Renewal \(/ }));
}

describe('ClientRenewalsPage — editing and deleting payment history', () => {
  const paymentClient = client({ renewal_history_count: 1, services: ['seo'] });
  const first = payment({ id: 'first', amount_paid: 250, payment_date: '2026-12-01' });
  const latest = payment({
    id: 'latest', amount_paid: 500, payment_date: '2026-12-03', created_at: '2026-12-03T12:00:00Z',
    payment_channel: 'kesra', renewal_duration_months: 3, transfer_screenshot_paths: ['c1/old-proof.png'],
  });

  it('opens the latest payment for editing, validates the amounts, and saves the replacement files', async () => {
    const props = openWorkflow({ clients: [paymentClient], clientContracts: [contract], clientRenewalPayments: [latest, first] });
    openRenewalTab();
    fireEvent.click(screen.getAllByTitle('Edit Renewal #1 payment')[0]);
    const form = popover('Payment History');
    const value = form.getByLabelText('Renewal value');
    const paid = form.getByLabelText('Amount paid');
    const save = form.getByRole('button', { name: 'Save' });
    expect(value).toHaveValue(1200);
    expect(paid).toHaveValue(500);
    expect(form.getByLabelText('Paid to')).toHaveValue('kesra');
    expect(form.getByLabelText('Renewal duration')).toHaveValue('3');

    enter(value, '0');
    fireEvent.click(save);
    expect(form.getByText('Renewal value must be a positive amount.')).toBeInTheDocument();
    enter(value, '1600');
    enter(paid, '-5');
    fireEvent.click(save);
    expect(form.getByText('Amount paid must be a positive amount.')).toBeInTheDocument();
    enter(paid, '650');
    fireEvent.click(form.getByRole('radio', { name: 'Upload a new contract' }));
    fireEvent.click(save);
    expect(form.getByText(/Please choose a new contract file/)).toBeInTheDocument();
    expect(props.onUpdateRenewalPayment).not.toHaveBeenCalled();

    const screenshot = receipt();
    const replacement = new File(['replacement'], 'replacement.pdf', { type: 'application/pdf' });
    const editor = save.closest('div.space-y-2')!;
    const [proofInput, contractInput] = editor.querySelectorAll<HTMLInputElement>('input[type="file"]');
    attach(proofInput, screenshot);
    attach(contractInput, replacement);
    enter(form.getByLabelText('Paid to'), 'mahdy');
    enter(form.getByLabelText('Renewal duration'), '6');
    fireEvent.click(save);

    await waitFor(() => expect(form.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
    expect(props.onUploadClientContract).toHaveBeenCalledExactlyOnceWith('c1', replacement);
    expect(props.onUpdateRenewalPayment).toHaveBeenCalledExactlyOnceWith('latest', {
      renewalValue: 1600, amountPaid: 650, paymentChannel: 'mahdy', renewalDurationMonths: 6,
      screenshotsTouched: true, keptScreenshotPaths: ['c1/old-proof.png'], newScreenshotFiles: [screenshot],
      contractsTouched: true, keptContractPaths: [], newContractFiles: [replacement],
    });
    expect(props.onUploadClientContract.mock.invocationCallOrder[0]).toBeLessThan(
      props.onUpdateRenewalPayment.mock.invocationCallOrder[0],
    );
  });

  it('sorts history with newest first and keeps an edit available when saving fails', async () => {
    const onUpdateRenewalPayment = vi.fn().mockRejectedValueOnce(new Error('Payment update failed')).mockResolvedValueOnce(undefined);
    const props = openWorkflow({
      clients: [paymentClient], clientContracts: [contract], clientRenewalPayments: [first, latest], onUpdateRenewalPayment,
    });
    openRenewalTab();
    fireEvent.click(screen.getAllByTitle("View, edit or delete this client's logged payments")[0]);
    const history = popover('Payment History');
    expect(history.getAllByText(/^Renewal #1 ·/).map((row) => row.textContent)).toEqual([
      'Renewal #1 · 2026-12-03', 'Renewal #1 · 2026-12-01',
    ]);
    fireEvent.click(history.getAllByRole('button', { name: 'Edit' })[1]);
    const amount = history.getByLabelText('Amount paid');
    enter(amount, '300');
    const save = history.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    expect(await history.findByText('Payment update failed')).toBeInTheDocument();
    expect(amount).toHaveValue(300);
    fireEvent.click(save);
    await waitFor(() => expect(history.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
    expect(onUpdateRenewalPayment).toHaveBeenCalledTimes(2);
    expect(onUpdateRenewalPayment).toHaveBeenLastCalledWith('first', {
      renewalValue: 1200, amountPaid: 300, paymentChannel: 'mahdy', renewalDurationMonths: 1,
      screenshotsTouched: false, keptScreenshotPaths: [], newScreenshotFiles: [],
      contractsTouched: false, keptContractPaths: [], newContractFiles: [],
    });
    expect(props.onUploadClientContract).not.toHaveBeenCalled();
  });

  it('only deletes after confirmation and targets the selected payment in each entry point', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    try {
      const onDeleteRenewalPayment = vi.fn()
        .mockRejectedValueOnce(new Error('Latest payment could not be deleted'))
        .mockRejectedValueOnce(new Error('Historical payment could not be deleted'))
        .mockResolvedValueOnce(undefined);
      openWorkflow({ clients: [paymentClient], clientRenewalPayments: [first, latest], onDeleteRenewalPayment });
      openRenewalTab();
      const removeLatest = screen.getAllByTitle('Delete Renewal #1 payment')[0];

      fireEvent.click(removeLatest);
      expect(onDeleteRenewalPayment).not.toHaveBeenCalled();
      fireEvent.click(removeLatest);
      expect((await screen.findAllByText('Latest payment could not be deleted'))[0]).toBeInTheDocument();
      expect(onDeleteRenewalPayment).toHaveBeenCalledExactlyOnceWith('latest');

      fireEvent.click(screen.getAllByTitle("View, edit or delete this client's logged payments")[0]);
      const history = popover('Payment History');
      const removeFirst = history.getAllByRole('button', { name: 'Delete' })[1];
      fireEvent.click(removeFirst);
      expect(await history.findByText('Historical payment could not be deleted')).toBeInTheDocument();
      fireEvent.click(removeFirst);
      await waitFor(() => expect(removeFirst).toBeEnabled());
      expect(onDeleteRenewalPayment.mock.calls).toEqual([['latest'], ['first'], ['first']]);
    } finally {
      confirm.mockRestore();
    }
  });
});

describe('ClientRenewalsPage — full client history', () => {
  function openFullHistory() {
    fireEvent.click(screen.getAllByTitle("View this client's full renewal details: contract, invoices, duration, dates and payment method")[0]);
    return within(screen.getByRole('heading', { name: 'Natural Glow — Full Details' }).parentElement!.parentElement!);
  }

  it('merges each renewal once, keeps its event date and proof, and uses metadata from its latest payment', async () => {
    openWorkflow({
      clientContracts: [contract],
      clients: [client({
        renewal_history_count: 1, am_renewal_registered_by: 'agent1',
        created_at: '2026-11-24T12:00:00Z', am_renewal_registration_payment_channel: 'tabby',
      })],
      clientRenewalEventsByClientId: { c1: [{
        id: 'e1', client_id: 'c1', completed_target_date: '2026-11-27', actual_renewal_date: '2026-11-28',
        renewal_sequence: 1, created_at: '2026-11-28T00:00:00Z', recorded_by: 'agent1',
        transfer_screenshot_paths: ['c1/renewal-event.png'],
      }] },
      clientRenewalPayments: [
        payment({ id: 'old', transfer_screenshot_paths: ['c1/old-payment.png'] }),
        payment({
          id: 'new', created_at: '2026-12-05T00:00:00Z', payment_date: '2026-12-05',
          renewal_duration_months: 6, payment_channel: 'kesra', transfer_screenshot_paths: ['c1/new-payment.png'],
          new_contract_paths: ['c1/renewal-contract.png'],
        }),
      ],
      clientUpsellEvents: [{
        id: 'u1', client_id: 'c1', services_added: [], other_services_added: ['Newsletter'],
        previous_renewal_value: 1200, added_value: 500, new_renewal_value: 1700,
        payment_channel: 'mahdy', recorded_by: 'agent1', created_at: '2026-12-07T00:00:00Z',
      }],
    });
    openRenewalTab();
    const history = openFullHistory();
    const rows = within(history.getByRole('columnheader', { name: 'Event' }).closest('table')!).getAllByRole('row').slice(1);
    expect(rows.map(row => within(row).getAllByRole('cell')[0].textContent)).toEqual(['Upsell', 'Renewal #1', 'New Client']);
    const renewal = within(rows[1]);
    expect(renewal.getByText('2026-11-28')).toBeInTheDocument();
    expect(renewal.getByText(/^6 months$/i)).toBeInTheDocument();
    expect(renewal.getByText(/Kesra/i)).toBeInTheDocument();
    expect(await renewal.findByRole('img', { name: 'Transfer screenshot' })).toHaveAttribute('src', 'https://files.example/c1/renewal-event.png');
    expect(await renewal.findByRole('img', { name: 'Contract uploaded with this renewal' })).toHaveAttribute('src', 'https://files.example/c1/renewal-contract.png');
    expect(within(rows[0]).getByText('Newsletter')).toBeInTheDocument();
    expect(history.getByText('agreement.pdf')).toBeInTheDocument();
  });

  it('shows a clear empty state when the client has no events or contract', () => {
    openWorkflow();
    setRenewalRange('2026-12-01', '2026-12-31');
    const history = openFullHistory();
    expect(history.getByText('No contract on file for this client')).toBeInTheDocument();
    expect(history.getByText(/No renewals, Upsells or New Client registration/)).toBeInTheDocument();
  });
});

describe('ClientRenewalsPage — performance settings', () => {
  const agent = user({ id: 'agent1', name: 'Account Manager' });
  const management = user({ id: 'manager', role: 'executive' });

  it('sums achieved amounts and targets over the selected cycles and edits only the first cycle', async () => {
    const onSetEmployeeTarget = vi.fn().mockRejectedValueOnce(new Error('Target could not be saved')).mockResolvedValueOnce(undefined);
    openWorkflow({
      currentUser: management, users: [agent], canManageTargets: true, onSetEmployeeTarget,
      clientRenewalPayments: [
        payment({ id: 'dec', amount_paid: 500, payment_date: '2026-12-20' }),
        payment({ id: 'jan', amount_paid: 300, payment_date: '2027-01-05' }),
        payment({ id: 'nov', amount_paid: 999, payment_date: '2026-11-23' }),
      ],
      renewalEmployeeTargets: [
        { id: 'dec-target', employee_id: agent.id, month: '2026-12-01', target_value: 600, set_by: management.id, created_at: '', updated_at: '' },
        { id: 'jan-target', employee_id: agent.id, month: '2027-01-01', target_value: 700, set_by: management.id, created_at: '', updated_at: '' },
      ],
    });
    setRenewalRange('2026-11-24', '2027-01-23');
    fireEvent.click(screen.getByRole('button', { name: 'Team Performance' }));
    const row = within(screen.getByRole('row', { name: /Account Manager/ }));
    expect(row.getAllByRole('cell').slice(1, 3).map(cell => cell.textContent)).toEqual(['800', (1300).toLocaleString()]);
    const draft = row.getByRole('spinbutton');
    const save = row.getByRole('button', { name: 'Save' });
    enter(draft, '-1');
    fireEvent.click(save);
    expect(row.getByText('Enter a target of 0 or more.')).toBeInTheDocument();
    expect(onSetEmployeeTarget).not.toHaveBeenCalled();

    enter(draft, '0');
    fireEvent.click(save);
    expect(await row.findByText('Target could not be saved')).toBeInTheDocument();
    fireEvent.click(save);
    expect(await row.findByText('Saved ✓')).toBeInTheDocument();
    expect(onSetEmployeeTarget.mock.calls).toEqual([['agent1', '2026-12-01', 0], ['agent1', '2026-12-01', 0]]);
  });

  it('validates the overall target and supports keyboard save and cancel', async () => {
    const onSetOverallTarget = vi.fn().mockRejectedValueOnce(new Error('Overall target failed')).mockResolvedValueOnce(undefined);
    openWorkflow({ currentUser: management, users: [agent], canManageTargets: true, onSetOverallTarget });
    setRenewalRange('2026-11-24', '2026-12-23');
    const edit = () => fireEvent.click(screen.getByTitle("Click to edit this month's overall target"));
    edit();
    const draft = screen.getByRole('spinbutton');
    enter(draft, '-1');
    fireEvent.keyDown(draft, { key: 'Enter' });
    expect(screen.getByText('Enter a target of 0 or more.')).toBeInTheDocument();
    fireEvent.keyDown(draft, { key: 'Escape' });
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(onSetOverallTarget).not.toHaveBeenCalled();

    edit();
    const reopened = screen.getByRole('spinbutton');
    enter(reopened, '900');
    fireEvent.keyDown(reopened, { key: 'Enter' });
    expect(await screen.findByText('Overall target failed')).toBeInTheDocument();
    fireEvent.keyDown(reopened, { key: 'Enter' });
    expect(await screen.findByTitle("Click to edit this month's overall target")).toBeInTheDocument();
    expect(onSetOverallTarget.mock.calls).toEqual([['2026-12-01', 900], ['2026-12-01', 900]]);
  });

  it('updates a service headcount after validation and a failed save', async () => {
    const onSetServiceTeamSize = vi.fn().mockRejectedValueOnce(new Error('Headcount save failed')).mockResolvedValueOnce(undefined);
    openWorkflow({ currentUser: management, users: [agent], onSetServiceTeamSize });
    fireEvent.click(screen.getByRole('button', { name: 'Team Performance' }));
    const row = within(screen.getByRole('row', { name: /^SEO\b/i }));
    const draft = row.getByRole('spinbutton');
    const save = row.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    expect(row.getByText('Enter 0 or more.')).toBeInTheDocument();
    expect(onSetServiceTeamSize).not.toHaveBeenCalled();

    enter(draft, '2');
    fireEvent.click(save);
    expect(await row.findByText('Headcount save failed')).toBeInTheDocument();
    expect(draft).toHaveValue(2);
    fireEvent.click(save);
    expect(await row.findByText('Saved ✓')).toBeInTheDocument();
    expect(onSetServiceTeamSize.mock.calls).toEqual([['seo', 2], ['seo', 2]]);
  });
});

function showEventTab(name: 'New Client' | 'Upsell' | 'Percentage') {
  setRenewalRange('2026-11-24', '2026-12-23');
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name} \\(`) }));
}

// jsdom renders both the desktop table and the mobile cards.
function eventAction(name: string, layout: 'desktop' | 'mobile') {
  const button = screen.getAllByRole('button', { name }).find(
    (candidate) => Boolean(candidate.closest('table')) === (layout === 'desktop'),
  );
  if (!button) throw new Error(`Missing ${layout} ${name} action`);
  return button;
}

const legacyRenewal: ClientRenewalEventRecord = {
  id: 'legacy-renewal', client_id: 'c1', renewal_sequence: 1,
  completed_target_date: '2026-11-27', actual_renewal_date: '2026-12-01',
  created_at: '2026-12-01T00:00:00Z', recorded_by: 'agent1',
  transfer_screenshot_paths: [],
};
const existingUpsell: ClientUpsellEventRecord = {
  id: 'upsell-1', client_id: 'c1', services_added: [], other_services_added: ['Newsletter'],
  previous_renewal_value: 1200, new_renewal_value: 1700, added_value: 500, payment_channel: 'kesra',
  created_at: '2026-12-03T00:00:00Z', recorded_by: 'agent1',
};
const existingAgreement: ClientPercentageAgreementRecord = {
  id: 'agreement-1', client_id: 'c1', target_value: 15000, agreement_start_date: '2026-11-01',
  agreement_end_date: '2026-12-01', duration_months: null, calculation_mode: 'fixed_amount',
  percentage_rate: null, commission_amount: 750, payment_channel: 'kesra',
  transfer_screenshot_paths: ['c1/agreement-proof.png'], contract_id: 'prior-contract',
  created_at: '2026-12-03T00:00:00Z', recorded_by: 'agent1',
};

describe('ClientRenewalsPage — correcting a legacy renewal', () => {
  function openLegacyHistory() {
    setRenewalRange('2026-12-01', '2026-12-31');
    fireEvent.click(screen.getAllByTitle("View this client's full renewal history")[0]);
    return popover('Renewal History');
  }

  it('requires both dates and supporting files before updating a legacy renewal', async () => {
    const props = openWorkflow({ clientRenewalEventsByClientId: { c1: [legacyRenewal] } });
    const history = openLegacyHistory();
    expect(history.getByText('No screenshot attached')).toBeInTheDocument();
    fireEvent.click(history.getByRole('button', { name: 'Edit' }));
    const save = history.getByRole('button', { name: 'Save' });
    const target = history.getByLabelText('Target date');
    expect(target).toHaveValue('2026-11-27');
    enter(target, '');
    fireEvent.click(save);
    expect(history.getByText('Both dates are required.')).toBeInTheDocument();
    enter(target, '2026-11-29');
    enter(history.getByLabelText('Confirmed date'), '2026-12-02');
    fireEvent.click(save);
    expect(history.getByText('At least one transfer screenshot is required.')).toBeInTheDocument();

    const [proofInput, contractInput] = save.closest('div.space-y-2')!.querySelectorAll<HTMLInputElement>('input[type="file"]');
    const proof = receipt();
    attach(proofInput, proof);
    fireEvent.click(save);
    expect(history.getByText(/A contract file is required/)).toBeInTheDocument();
    expect(props.onUpdateRenewalEvent).not.toHaveBeenCalled();

    const replacement = new File(['contract'], 'legacy-contract.pdf', { type: 'application/pdf' });
    attach(contractInput, replacement);
    fireEvent.click(save);
    expect(await history.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(props.onUploadClientContract).toHaveBeenCalledExactlyOnceWith('c1', replacement);
    expect(props.onUpdateRenewalEvent).toHaveBeenCalledExactlyOnceWith(legacyRenewal.id, {
      completed_target_date: '2026-11-29', actual_renewal_date: '2026-12-02',
      screenshotsTouched: true, keptScreenshotPaths: [], newScreenshotFiles: [proof],
      newContract: replacement,
    });
  });

  it('keeps existing proof and contract, and retains the date after a failed update', async () => {
    const onUpdateRenewalEvent = vi.fn().mockRejectedValueOnce(new Error('Renewal update failed')).mockResolvedValueOnce(undefined);
    const props = openWorkflow({
      clientContracts: [contract], onUpdateRenewalEvent,
      clientRenewalEventsByClientId: { c1: [{ ...legacyRenewal, transfer_screenshot_paths: ['c1/legacy-proof.png'] }] },
    });
    const history = openLegacyHistory();
    expect(history.getByText('Screenshot attached')).toBeInTheDocument();
    fireEvent.click(history.getByRole('button', { name: 'Edit' }));
    expect(history.getByRole('radio', { name: 'Keep existing contract' })).toBeChecked();
    expect(await history.findByRole('img', { name: /Transfer Screenshot/ })).toHaveAttribute('src', 'https://files.example/c1/legacy-proof.png');
    const date = history.getByLabelText('Confirmed date');
    enter(date, '2026-12-04');
    const save = history.getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    expect(await history.findByText('Renewal update failed')).toBeInTheDocument();
    expect(date).toHaveValue('2026-12-04');
    fireEvent.click(save);
    expect(await history.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(onUpdateRenewalEvent).toHaveBeenCalledTimes(2);
    expect(onUpdateRenewalEvent).toHaveBeenLastCalledWith(legacyRenewal.id, {
      completed_target_date: '2026-11-27', actual_renewal_date: '2026-12-04',
      screenshotsTouched: false, keptScreenshotPaths: ['c1/legacy-proof.png'], newScreenshotFiles: [],
      newContract: null,
    });
    expect(props.onUploadClientContract).not.toHaveBeenCalled();
  });

  it('honors cancellation and reports a rejected deletion of a legacy renewal', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    try {
      const onDeleteRenewalEvent = vi.fn().mockRejectedValue(new Error('Renewal deletion failed'));
      openWorkflow({ clientRenewalEventsByClientId: { c1: [legacyRenewal] }, onDeleteRenewalEvent });
      const history = openLegacyHistory();
      const remove = history.getByTitle('Delete this renewal record');
      fireEvent.click(remove);
      expect(onDeleteRenewalEvent).not.toHaveBeenCalled();
      fireEvent.click(remove);
      expect(await history.findByText('Renewal deletion failed')).toBeInTheDocument();
      expect(onDeleteRenewalEvent).toHaveBeenCalledExactlyOnceWith(legacyRenewal.id);
      expect(remove).toBeEnabled();
    } finally {
      confirm.mockRestore();
    }
  });
});

describe('ClientRenewalsPage — editing registered sales events', () => {
  it.each(['desktop', 'mobile'] as const)('updates a new-client payment channel from the %s layout', async (layout) => {
    const onUpdateClientDetails = vi.fn().mockRejectedValueOnce(new Error('Channel update failed')).mockResolvedValueOnce(undefined);
    openWorkflow({
      clients: [client({ am_renewal_registered_by: 'agent1', created_at: '2026-12-03T00:00:00Z' })],
      onUpdateClientDetails,
    });
    showEventTab('New Client');
    fireEvent.click(eventAction('Edit', layout));
    const save = eventAction('Save', layout);
    fireEvent.click(save);
    expect(screen.getAllByText('Pick a payment channel.').length).toBeGreaterThan(0);
    expect(onUpdateClientDetails).not.toHaveBeenCalled();
    const select = within(save.parentElement!.parentElement!).getByRole('combobox');
    enter(select, 'tabby');
    fireEvent.click(save);
    expect((await screen.findAllByText('Channel update failed')).length).toBeGreaterThan(0);
    expect(select).toHaveValue('tabby');
    fireEvent.click(save);
    await waitFor(() => expect(save).not.toBeInTheDocument());
    expect(onUpdateClientDetails).toHaveBeenCalledTimes(2);
    expect(onUpdateClientDetails).toHaveBeenLastCalledWith('c1', { am_renewal_registration_payment_channel: 'tabby' });
  });

  it.each(['desktop', 'mobile'] as const)('confirms undoing only the registration from the %s layout', async (layout) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    try {
      const onUndoClientRenewalRegistration = vi.fn().mockRejectedValueOnce(new Error('Registration undo failed')).mockResolvedValueOnce(undefined);
      openWorkflow({
        clients: [client({ am_renewal_registered_by: 'agent1', created_at: '2026-12-03T00:00:00Z' })],
        onUndoClientRenewalRegistration,
      });
      showEventTab('New Client');
      const undo = eventAction('Undo', layout);
      fireEvent.click(undo);
      expect(onUndoClientRenewalRegistration).not.toHaveBeenCalled();
      fireEvent.click(undo);
      expect((await screen.findAllByText('Registration undo failed')).length).toBeGreaterThan(0);
      await act(async () => { fireEvent.click(undo); });
      expect(onUndoClientRenewalRegistration.mock.calls).toEqual([['c1'], ['c1']]);
      expect(screen.queryByText('Registration undo failed')).not.toBeInTheDocument();
    } finally {
      confirm.mockRestore();
    }
  });

  it('edits an Upsell delta and keeps the existing service associations', async () => {
    const onUpdateUpsellEvent = vi.fn().mockRejectedValueOnce(new Error('Upsell update failed')).mockResolvedValueOnce(undefined);
    openWorkflow({
      clients: [client({ services: ['seo'], other_services: ['Newsletter'] })],
      clientUpsellEvents: [existingUpsell], onUpdateUpsellEvent,
    });
    showEventTab('Upsell');
    fireEvent.click(eventAction('Edit', 'desktop'));
    const save = eventAction('Save', 'desktop');
    const row = within(save.closest('tr')!);
    const value = row.getByRole('spinbutton');
    expect(value).toHaveValue(500);
    enter(value, '0');
    fireEvent.click(save);
    expect(row.getByText('Enter a positive added value.')).toBeInTheDocument();
    expect(onUpdateUpsellEvent).not.toHaveBeenCalled();
    enter(value, '650');
    enter(row.getByRole('combobox'), '');
    expect(row.getByText((1850).toLocaleString())).toBeInTheDocument();
    fireEvent.click(save);
    expect(await row.findByText('Upsell update failed')).toBeInTheDocument();
    fireEvent.click(save);
    await waitFor(() => expect(row.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
    expect(onUpdateUpsellEvent).toHaveBeenCalledTimes(2);
    expect(onUpdateUpsellEvent).toHaveBeenLastCalledWith(existingUpsell.id, {
      services: ['seo', 'graphic_design'], other_services: ['Newsletter'], added_value: 650,
      added_service: null, added_other_service: 'Newsletter', payment_channel: null,
    });
  });

  it('opens agreement proof and saves an edited commission while retaining the existing attachments', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      const onUpdatePercentageAgreement = vi.fn().mockRejectedValueOnce(new Error('Agreement update failed')).mockResolvedValueOnce(undefined);
      const props = openWorkflow({ clientPercentageAgreements: [existingAgreement], onUpdatePercentageAgreement });
      showEventTab('Percentage');
      fireEvent.click(eventAction('View', 'desktop'));
      await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith(
        'https://files.example/c1/agreement-proof.png', '_blank', 'noopener,noreferrer',
      ));
      fireEvent.click(eventAction('Edit', 'desktop'));
      const form = popover('Edit Percentage Agreement');
      expect(form.getByLabelText('Target Value')).toHaveValue(15000);
      expect(form.getByRole('radio', { name: 'Fixed amount' })).toBeChecked();
      const amount = form.getByPlaceholderText('e.g. 3000');
      const save = form.getByRole('button', { name: 'Save Changes' });
      enter(amount, '0');
      fireEvent.click(save);
      expect(form.getByText('Enter a positive commission amount.')).toBeInTheDocument();
      expect(onUpdatePercentageAgreement).not.toHaveBeenCalled();
      enter(amount, '900');
      fireEvent.click(save);
      expect(await form.findByText('Agreement update failed')).toBeInTheDocument();
      expect(amount).toHaveValue(900);
      fireEvent.click(save);
      await waitFor(() => expect(save).not.toBeInTheDocument());
      expect(onUpdatePercentageAgreement).toHaveBeenCalledTimes(2);
      expect(onUpdatePercentageAgreement).toHaveBeenLastCalledWith(existingAgreement.id, {
        targetValue: 15000, agreementStartDate: '2026-11-01', agreementEndDate: '2026-12-01',
        durationMonths: null, calculationMode: 'fixed_amount', percentageRate: null, commissionAmount: 900,
        paymentChannel: 'kesra', contractId: 'prior-contract',
        screenshotsTouched: false, keptScreenshotPaths: ['c1/agreement-proof.png'], newScreenshotFiles: [],
      });
      expect(props.onRecordPercentageAgreement).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });

  it.each(['Upsell', 'Percentage'] as const)('confirms deletion and surfaces a rejected %s delete', async (tab) => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    try {
      const removeEvent = vi.fn().mockRejectedValueOnce(new Error('Event deletion failed')).mockResolvedValueOnce(undefined);
      openWorkflow({
        clientUpsellEvents: [existingUpsell], clientPercentageAgreements: [existingAgreement],
        ...(tab === 'Upsell' ? { onDeleteUpsellEvent: removeEvent } : { onDeletePercentageAgreement: removeEvent }),
      });
      showEventTab(tab);
      const remove = eventAction('Delete', 'desktop');
      fireEvent.click(remove);
      expect(removeEvent).not.toHaveBeenCalled();
      fireEvent.click(remove);
      expect((await screen.findAllByText('Event deletion failed')).length).toBeGreaterThan(0);
      fireEvent.click(remove);
      await waitFor(() => expect(remove).toBeEnabled());
      const id = tab === 'Upsell' ? existingUpsell.id : existingAgreement.id;
      expect(removeEvent.mock.calls).toEqual([[id], [id]]);
    } finally {
      confirm.mockRestore();
    }
  });
});
