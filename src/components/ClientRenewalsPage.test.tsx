// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ClientRenewalsPage } from './ClientRenewalsPage';
import type { UserRecord, ClientRecord, ClientRenewalPaymentRecord } from '../types/database';

const { createSignedUrl } = vi.hoisted(() => ({
  createSignedUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://files.example/${path}` } })),
}));
vi.mock('../lib/supabase', () => ({ supabase: { storage: { from: () => ({ createSignedUrl }) } } }));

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
    expect(form.getByText('A transfer screenshot is required.')).toBeInTheDocument();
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
      transferScreenshot: screenshot, nextRenewalDate: '2027-03-25', newContract: file,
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
      renewalValue: 1200, amountPaid: 300, paymentChannel: 'mahdy', renewalDurationMonths: 1, newContract: null,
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
    expect(form.getByText('A transfer screenshot is required.')).toBeInTheDocument();
    attach(form.getByLabelText(/Transfer Screenshot/), screenshot);
    await act(async () => { fireEvent.click(save); });

    expect(props.onAddRenewalInstallment).toHaveBeenCalledExactlyOnceWith('c1', {
      amountPaid: 275, paymentChannel: 'mahdy', transferScreenshot: screenshot,
    });
    expect(props.onRecordRenewalPayment).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: /Add Payment —/ })).not.toBeInTheDocument();
  });
});

describe('ClientRenewalsPage — registering sales events', () => {
  it.each([
    { choice: 'media_buying', core: ['seo', 'media_buying'], other: ['graphic_design'], addedService: 'media_buying', addedOther: null },
    { choice: 'custom:Newsletter', core: ['seo'], other: ['graphic_design', 'Newsletter'], addedService: null, addedOther: 'Newsletter' },
  ])('logs the added value and classifies the chosen service ($choice)', async ({ choice, core, other, addedService, addedOther }) => {
    const props = openWorkflow({ upsellServiceOptions: [catalogOption] });
    openRegisteredEvent('Upsell');
    const form = popover('Upsell');
    const save = form.getByRole('button', { name: 'Add Upsell' });

    fireEvent.click(save);
    expect(form.getByText('Select a service to add.')).toBeInTheDocument();
    expect(form.queryByRole('option', { name: /^SEO$/i })).not.toBeInTheDocument();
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
    expect(form.getByText('Upload the transfer proof screenshot.')).toBeInTheDocument();
    expect(callback).not.toHaveBeenCalled();
    attach(form.getByLabelText(/Transfer Screenshot/), screenshot);
    await act(async () => { fireEvent.click(save); });

    expect(callback).toHaveBeenCalledExactlyOnceWith('c1', {
      targetValue: 50000, agreementStartDate: '2026-12-01', agreementEndDate: null, durationMonths: 1,
      calculationMode: 'percentage', percentageRate: 10, commissionAmount: null, paymentChannel: 'mahdy',
      contractId: null, transferScreenshot: screenshot,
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
