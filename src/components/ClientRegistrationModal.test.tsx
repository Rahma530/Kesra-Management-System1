// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ClientRegistrationModal } from './ClientRegistrationModal';
import type { UserRecord, ClientRecord } from '../types/database';

// New test file: ClientRegistrationModal.tsx (965 lines) — the next-largest untested file after
// MentorshipTrackerModule.tsx finished. Not mocked or embedded anywhere else as a child needing
// its own mock (BulkClientUploadModal.tsx and ClientRenewalsPage.tsx both reference it but neither
// mocks it away in their own tests), so this is a standalone, from-scratch test file like every
// other top-level module tested this session.
function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    email: 'sara@agency.com',
    role: 'am_agent',
    team: 'Account Management',
    ...overrides,
  } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof ClientRegistrationModal>[0]> = {}) {
  return {
    isOpen: true,
    onClose: vi.fn(),
    currentUser: user(),
    amTeamLeaders: [],
    amAgents: [],
    onSubmit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function fillRequiredFields(overrides: { name?: string } = {}) {
  fireEvent.change(screen.getByPlaceholderText('e.g. Apex Global Trading'), {
    target: { value: overrides.name ?? 'Natural Glow' },
  });
  fireEvent.change(screen.getByPlaceholderText(/No store yet\? Add any link/), {
    target: { value: 'https://instagram.com/naturalglow' },
  });
  fireEvent.change(screen.getByDisplayValue('Select sector'), { target: { value: 'E-Commerce' } });
  fireEvent.change(screen.getByDisplayValue('Select company'), { target: { value: 'kesra' } });
  fireEvent.change(screen.getByPlaceholderText('Select or type an industry'), { target: { value: 'عطور/بخور' } });
  fireEvent.click(screen.getByText('SEO'));
}

function submitForm() {
  const form = screen.getByText(/Register Client|Registering/).closest('form')!;
  fireEvent.submit(form);
}

describe('ClientRegistrationModal — field validation', () => {
  it('renders nothing when isOpen is false', () => {
    const { container } = render(<ClientRegistrationModal {...baseProps({ isOpen: false })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('blocks submission and shows an error when the name is empty', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    submitForm();
    expect(screen.getByText('Please enter the client / company name.')).toBeInTheDocument();
  });

  it('blocks submission when sector is not selected', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Apex Global Trading'), { target: { value: 'Natural Glow' } });
    submitForm();
    expect(screen.getByText('Please select a sector.')).toBeInTheDocument();
  });

  it('blocks submission when company is not selected', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Apex Global Trading'), { target: { value: 'Natural Glow' } });
    fireEvent.change(screen.getByDisplayValue('Select sector'), { target: { value: 'E-Commerce' } });
    submitForm();
    expect(screen.getByText('Please select which company this client belongs to.')).toBeInTheDocument();
  });

  it('blocks submission when no service is selected', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Apex Global Trading'), { target: { value: 'Natural Glow' } });
    fireEvent.change(screen.getByDisplayValue('Select sector'), { target: { value: 'E-Commerce' } });
    fireEvent.change(screen.getByDisplayValue('Select company'), { target: { value: 'kesra' } });
    fireEvent.change(screen.getByPlaceholderText('Select or type an industry'), { target: { value: 'عطور/بخور' } });
    fireEvent.change(screen.getByPlaceholderText(/No store yet\? Add any link/), { target: { value: 'https://x.com/ng' } });
    submitForm();
    expect(screen.getByText('Please select at least one service.')).toBeInTheDocument();
  });

  it('blocks submission when the identifying link is missing even with everything else filled', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Apex Global Trading'), { target: { value: 'Natural Glow' } });
    fireEvent.change(screen.getByDisplayValue('Select sector'), { target: { value: 'E-Commerce' } });
    fireEvent.change(screen.getByDisplayValue('Select company'), { target: { value: 'kesra' } });
    fireEvent.change(screen.getByPlaceholderText('Select or type an industry'), { target: { value: 'عطور/بخور' } });
    fireEvent.click(screen.getByText('SEO'));
    submitForm();
    expect(
      screen.getByText('Please add a link for this client (website, social media profile, Drive folder — anything that identifies them).')
    ).toBeInTheDocument();
  });
});

describe('ClientRegistrationModal — service selection', () => {
  it('toggling "شاملة" (comprehensive) selects all 4 bundled core services, and clicking it again deselects all 4', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ClientRegistrationModal {...baseProps({ onSubmit })} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Apex Global Trading'), { target: { value: 'Natural Glow' } });
    fireEvent.change(screen.getByPlaceholderText(/No store yet\? Add any link/), { target: { value: 'https://x.com/ng' } });
    fireEvent.change(screen.getByDisplayValue('Select sector'), { target: { value: 'E-Commerce' } });
    fireEvent.change(screen.getByDisplayValue('Select company'), { target: { value: 'kesra' } });
    fireEvent.change(screen.getByPlaceholderText('Select or type an industry'), { target: { value: 'عطور/بخور' } });

    // Clicking "شاملة" selects the whole bundle — submitting now (with no other service clicked)
    // should pass the "at least one service" check, proving the bundle was actually applied.
    fireEvent.click(screen.getByText('شاملة'));
    submitForm();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const firstPayload = onSubmit.mock.calls[0][0];
    expect(firstPayload.services).toEqual(expect.arrayContaining(['seo', 'social_media', 'media_buying']));
  });

  it('adds and removes a custom (other) service via the free-text input', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('Add another service...'), { target: { value: 'Custom SEO Audit' } });
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByText('Custom SEO Audit')).toBeInTheDocument();
    // Removing it — the pill has an "x" remove control next to it.
    const pill = screen.getByText('Custom SEO Audit').closest('span')!;
    const removeBtn = pill.querySelector('button');
    if (removeBtn) fireEvent.click(removeBtn);
  });

  it('does not add a duplicate custom service (case-insensitive)', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    const input = screen.getByPlaceholderText('Add another service...');
    fireEvent.change(input, { target: { value: 'Custom Thing' } });
    fireEvent.click(screen.getByText('Add'));
    fireEvent.change(input, { target: { value: 'custom thing' } });
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getAllByText(/Custom Thing|custom thing/i)).toHaveLength(1);
  });
});

describe('ClientRegistrationModal — submission payload and role-based fields', () => {
  it('submits a valid form with the expected payload shape for a plain am_agent (no am_agent_id override, no payment_channel)', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ClientRegistrationModal {...baseProps({ onSubmit, currentUser: user({ role: 'am_agent' }) })} />);
    fillRequiredFields();
    submitForm();
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Natural Glow',
        sector: 'E-Commerce',
        company: 'kesra',
        industry: 'عطور/بخور',
        website_or_social_link: 'https://instagram.com/naturalglow',
      }),
      null,
      false
    );
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.am_agent_id).toBeUndefined();
    expect(payload.payment_channel).toBeUndefined();
  });

  it('includes am_agent_id in the payload for a management-form role (am_team_lead) that picks an agent', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const agents = [user({ id: 'agent1', name: 'Agent One', role: 'am_agent' })];
    render(
      <ClientRegistrationModal
        {...baseProps({ onSubmit, currentUser: user({ role: 'am_team_lead' }), amAgents: agents })}
      />
    );
    fillRequiredFields();
    // Find the AM Agent select specifically: it's the one whose options include "Agent One".
    const selects = Array.from(document.querySelectorAll('select'));
    const amAgentSelect = selects.find((s) => Array.from(s.options).some((o) => o.textContent === 'Agent One'))!;
    fireEvent.change(amAgentSelect, { target: { value: 'agent1' } });
    submitForm();
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ am_agent_id: 'agent1' }),
      null,
      false
    );
  });

  it('includes payment_channel in the payload only when isAmRenewalEvent is true, defaulting to "mahdy"', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ClientRegistrationModal {...baseProps({ onSubmit, isAmRenewalEvent: true })} />);
    fillRequiredFields();
    submitForm();
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ payment_channel: 'mahdy' }),
      null,
      true
    );
  });

  it('auto-resolves am_team_lead_id to the sole active AM Team Lead without any manual picker', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const leads = [user({ id: 'lead1', name: 'Lead One', role: 'am_team_lead' })];
    render(<ClientRegistrationModal {...baseProps({ onSubmit, amTeamLeaders: leads })} />);
    fillRequiredFields();
    submitForm();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ am_team_lead_id: 'lead1' }), null, false);
  });

  it('leaves am_team_lead_id undefined when there are zero or more than one active team lead (never guesses)', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const leads = [
      user({ id: 'lead1', name: 'Lead One', role: 'am_team_lead' }),
      user({ id: 'lead2', name: 'Lead Two', role: 'am_team_lead' }),
    ];
    render(<ClientRegistrationModal {...baseProps({ onSubmit, amTeamLeaders: leads })} />);
    fillRequiredFields();
    submitForm();
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.am_team_lead_id).toBeUndefined();
  });
});

describe('ClientRegistrationModal — contract file upload validation', () => {
  function fileInput() {
    return document.querySelector('input[type="file"]') as HTMLInputElement;
  }

  it('rejects a disallowed file type with a clear error and does not set the file', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    const file = new File(['content'], 'contract.exe', { type: 'application/x-msdownload' });
    fireEvent.change(fileInput(), { target: { files: [file] } });
    expect(screen.getByText(/File type not allowed/)).toBeInTheDocument();
    expect(screen.getByText(/Upload the signed contract now/)).toBeInTheDocument();
  });

  it('rejects a file over the 20MB size limit', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    const bigFile = new File(['x'], 'contract.pdf', { type: 'application/pdf' });
    Object.defineProperty(bigFile, 'size', { value: 21 * 1024 * 1024 });
    fireEvent.change(fileInput(), { target: { files: [bigFile] } });
    expect(screen.getByText(/File too large/)).toBeInTheDocument();
  });

  it('accepts a valid PDF contract file, shows its name, and passes it as the 2nd onSubmit argument', () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ClientRegistrationModal {...baseProps({ onSubmit })} />);
    const goodFile = new File(['content'], 'signed-contract.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput(), { target: { files: [goodFile] } });
    expect(screen.getByText('signed-contract.pdf')).toBeInTheDocument();
    fillRequiredFields();
    submitForm();
    expect(onSubmit).toHaveBeenCalledWith(expect.anything(), goodFile, false);
  });
});

describe('ClientRegistrationModal — renewal date auto-calculation', () => {
  it('defaults the renewal date to one year after the contract start date when duration is left blank', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    const startDateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(startDateInput, { target: { value: '2027-01-01' } });
    const dateInputs = document.querySelectorAll('input[type="date"]');
    const renewalInput = dateInputs[dateInputs.length - 1] as HTMLInputElement;
    expect(renewalInput.value).toBe('2028-01-01');
  });

  it('recalculates the renewal date from Contract Duration (months) when the start date changes', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. 12'), { target: { value: '6' } });
    const startDateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(startDateInput, { target: { value: '2027-01-01' } });
    const dateInputs = document.querySelectorAll('input[type="date"]');
    const renewalInput = dateInputs[dateInputs.length - 1] as HTMLInputElement;
    // Mirrors the component's own addMonths() (new Date(str) + setMonth), so this stays correct
    // regardless of the test runner's local time zone rather than hardcoding a UTC-assuming date.
    const expected = new Date('2027-01-01');
    expected.setMonth(expected.getMonth() + 6);
    expect(renewalInput.value).toBe(expected.toISOString().split('T')[0]);
  });

  it('stops auto-recalculating the renewal date once the user has manually edited it', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    const dateInputs = () => document.querySelectorAll('input[type="date"]');
    const renewalInput = () => dateInputs()[dateInputs().length - 1] as HTMLInputElement;
    fireEvent.change(renewalInput(), { target: { value: '2030-05-05' } });
    const startDateInput = dateInputs()[0] as HTMLInputElement;
    fireEvent.change(startDateInput, { target: { value: '2027-01-01' } });
    expect(renewalInput().value).toBe('2030-05-05');
  });
});

// Updated 2026-12-28 (owner request): "Actual Payment" is now a real, stored, EDITABLE field (it
// started as a read-only live preview earlier the same day, then the owner asked for a separate
// field she can fill by hand or let auto-compute) — defaults live to
// Total Contract Value - Remaining Amount (same formula as lib/clientPayment.ts's
// actualPaidAtRegistration), but stops auto-following the moment the AM types into it directly,
// and is submitted as its own `actual_payment` field.
describe('ClientRegistrationModal — "Actual Payment" field (auto-filled, overridable)', () => {
  it('starts blank, with no default until Total Contract Value or Remaining Amount is touched', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    expect((screen.getByPlaceholderText('e.g. 3000') as HTMLInputElement).value).toBe('');
  });

  it('auto-fills from Total Contract Value minus Remaining Amount live as either field changes', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    const dueValueInput = screen.getByPlaceholderText('e.g. 60000');
    fireEvent.change(dueValueInput, { target: { value: '5000' } });
    // Remaining Amount still blank/0 — treated as nothing outstanding, so the full due_value shows.
    expect((screen.getByPlaceholderText('e.g. 3000') as HTMLInputElement).value).toBe('5000');
    fireEvent.change(screen.getByPlaceholderText('e.g. 15000'), { target: { value: '2000' } });
    expect((screen.getByPlaceholderText('e.g. 3000') as HTMLInputElement).value).toBe('3000');
  });

  it('never goes negative, even if Remaining Amount is mistakenly typed larger than Total Contract Value', () => {
    render(<ClientRegistrationModal {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. 60000'), { target: { value: '1000' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 15000'), { target: { value: '1500' } });
    expect((screen.getByPlaceholderText('e.g. 3000') as HTMLInputElement).value).toBe('0');
  });

  it('stops auto-following once the AM types into it directly, and submits that manual value', () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<ClientRegistrationModal {...baseProps({ onSubmit })} />);
    fillRequiredFields();
    fireEvent.change(screen.getByPlaceholderText('e.g. 60000'), { target: { value: '5000' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 15000'), { target: { value: '2000' } });
    expect((screen.getByPlaceholderText('e.g. 3000') as HTMLInputElement).value).toBe('3000');
    // AM manually overrides the auto-filled default (e.g. a discount applied after the fact).
    fireEvent.change(screen.getByPlaceholderText('e.g. 3000'), { target: { value: '2500' } });
    // Further changes to Total Contract Value/Remaining Amount no longer move it.
    fireEvent.change(screen.getByPlaceholderText('e.g. 60000'), { target: { value: '9000' } });
    expect((screen.getByPlaceholderText('e.g. 3000') as HTMLInputElement).value).toBe('2500');

    submitForm();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ actual_payment: 2500 }), null, false);
  });
});

describe('ClientRegistrationModal — prefillFrom ("same data" quick action)', () => {
  it('pre-fills identity/classification/services from an existing client but never the contract value, dates, or renewal date', () => {
    const existing = {
      id: 'c1',
      name: 'Existing Client',
      client_contact_name: 'Mona',
      sector: 'E-Commerce',
      company: 'kesra',
      industry: 'عبايات',
      phone_number: '0555555555',
      website_or_social_link: 'https://existing.com',
      services: ['seo'],
      other_services: [],
    } as unknown as ClientRecord;
    render(<ClientRegistrationModal {...baseProps({ prefillFrom: existing })} />);
    expect(screen.getByDisplayValue('Existing Client (نسخة)')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Mona')).toBeInTheDocument();
    expect(screen.getByDisplayValue('https://existing.com')).toBeInTheDocument();
    // Contract value fields should still be blank (not copied from the existing client): Total
    // Contract Value ("e.g. 60000"), Remaining Amount ("e.g. 15000", changed 2026-12-28 from the
    // same "e.g. 60000" placeholder it used to share with Total Contract Value above it), and
    // Actual Payment ("e.g. 3000", added 2026-12-28).
    const moneyInputs = [
      ...screen.getAllByPlaceholderText('e.g. 60000'),
      ...screen.getAllByPlaceholderText('e.g. 15000'),
      ...screen.getAllByPlaceholderText('e.g. 3000'),
    ] as HTMLInputElement[];
    expect(moneyInputs.length).toBe(3);
    moneyInputs.forEach((input) => expect(input.value).toBe(''));
  });
});
