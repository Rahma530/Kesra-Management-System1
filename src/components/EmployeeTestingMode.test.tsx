// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EmployeeTestingMode, type TestAccountStatus } from './EmployeeTestingMode';
import type { UserRecord } from '../types/database';

// New test file: EmployeeTestingMode.tsx (204 lines) — next-largest untested file after
// ClientAccessAttachmentsPanel.tsx finished. Confirmed standalone (only real render site is
// App.tsx, which has no test file). Pure props-driven (onInspect/onSetup/onGenerateTestPassword/
// onStart callbacks), no supabase of its own.

function employee(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Agent',
    email: 'sara@kesraa.com',
    role: 'media_buying_agent',
    deactivated_at: null,
    ...overrides,
  } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof EmployeeTestingMode>[0]> = {}) {
  return {
    employees: [employee()],
    onClose: vi.fn(),
    onInspect: vi.fn(),
    onSetup: vi.fn(),
    onGenerateTestPassword: vi.fn(),
    onStart: vi.fn(),
    ...overrides,
  };
}

function selectEmployeeOption(id: string) {
  fireEvent.change(screen.getByLabelText('Active employee'), { target: { value: id } });
}

describe('EmployeeTestingMode — employee list', () => {
  it('excludes deactivated employees and sorts the rest by name', () => {
    const employees = [
      employee({ id: 'u1', name: 'Zara', deactivated_at: null }),
      employee({ id: 'u2', name: 'Ahmed', deactivated_at: null }),
      employee({ id: 'u3', name: 'Mona', deactivated_at: '2026-01-01' }),
    ];
    render(<EmployeeTestingMode {...baseProps({ employees })} />);
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options[0]).toBe('Select an employee');
    expect(options[1]).toContain('Ahmed');
    expect(options[2]).toContain('Zara');
    expect(options.some((t) => t?.includes('Mona'))).toBe(false);
  });

  it('shows "No work email" fallback when the employee has no email', () => {
    render(<EmployeeTestingMode {...baseProps({ employees: [employee({ email: '' })] })} />);
    expect(screen.getByText(/No work email/)).toBeInTheDocument();
  });

  it('closes via the X button and the Cancel button', () => {
    const onClose = vi.fn();
    render(<EmployeeTestingMode {...baseProps({ onClose })} />);
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('EmployeeTestingMode — selecting an employee', () => {
  it('calls onInspect and shows the "Checking account..." state while pending', async () => {
    let resolveInspect: (v: TestAccountStatus) => void;
    const onInspect = vi.fn(() => new Promise<TestAccountStatus>((resolve) => { resolveInspect = resolve; }));
    render(<EmployeeTestingMode {...baseProps({ onInspect })} />);
    selectEmployeeOption('u1');
    expect(screen.getByText('Checking account...')).toBeInTheDocument();
    resolveInspect!({ status: 'pending' });
    await waitFor(() => expect(screen.queryByText('Checking account...')).not.toBeInTheDocument());
    expect(onInspect).toHaveBeenCalledWith('u1');
  });

  it('shows an error message when onInspect rejects', async () => {
    const onInspect = vi.fn().mockRejectedValue(new Error('network down'));
    render(<EmployeeTestingMode {...baseProps({ onInspect })} />);
    selectEmployeeOption('u1');
    expect(await screen.findByRole('alert')).toHaveTextContent('network down');
  });

  it('resets state (password/generatedPassword/error) when switching employees', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'pending' } as TestAccountStatus);
    render(<EmployeeTestingMode {...baseProps({ employees: [employee({ id: 'u1' }), employee({ id: 'u2', name: 'Other' })], onInspect })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByLabelText(/Temporary password/)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: 'some-password-123' } });
    selectEmployeeOption('u2');
    await waitFor(() => expect(onInspect).toHaveBeenCalledWith('u2'));
    expect((screen.getByLabelText(/Temporary password/) as HTMLInputElement).value).toBe('');
  });

  it('clears the panel when deselecting back to the empty option, without calling onInspect again', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'pending' } as TestAccountStatus);
    render(<EmployeeTestingMode {...baseProps({ onInspect })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByLabelText(/Temporary password/)).toBeInTheDocument());
    selectEmployeeOption('');
    expect(onInspect).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText(/Temporary password/)).not.toBeInTheDocument();
  });
});

describe('EmployeeTestingMode — pending account setup', () => {
  it('disables Set Up Test Account until the password is 12-128 characters', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'pending' } as TestAccountStatus);
    render(<EmployeeTestingMode {...baseProps({ onInspect })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByLabelText(/Temporary password/)).toBeInTheDocument());

    const input = screen.getByLabelText(/Temporary password/);
    const button = screen.getByText('Set Up Test Account');
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: 'short' } });
    expect(button).toBeDisabled();

    fireEvent.change(input, { target: { value: 'a'.repeat(12) } });
    expect(button).toBeEnabled();

    fireEvent.change(input, { target: { value: 'a'.repeat(129) } });
    expect(button).toBeDisabled();
  });

  it('calls onSetup and clears the password field, then shows the ready panel', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'pending' } as TestAccountStatus);
    const onSetup = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com' } as TestAccountStatus);
    render(<EmployeeTestingMode {...baseProps({ onInspect, onSetup })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByLabelText(/Temporary password/)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: 'a'.repeat(14) } });
    fireEvent.click(screen.getByText('Set Up Test Account'));
    expect(await screen.findByText('Auth account linked and ready.')).toBeInTheDocument();
    expect(onSetup).toHaveBeenCalledWith('u1', 'a'.repeat(14));
  });

  it('shows an error message when onSetup rejects', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'pending' } as TestAccountStatus);
    const onSetup = vi.fn().mockRejectedValue(new Error('setup failed'));
    render(<EmployeeTestingMode {...baseProps({ onInspect, onSetup })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByLabelText(/Temporary password/)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: 'a'.repeat(14) } });
    fireEvent.click(screen.getByText('Set Up Test Account'));
    expect(await screen.findByRole('alert')).toHaveTextContent('setup failed');
  });
});

describe('EmployeeTestingMode — ready account panel', () => {
  async function selectReady(status: Partial<TestAccountStatus> = {}) {
    const onInspect = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com', ...status } as TestAccountStatus);
    const utils = render(<EmployeeTestingMode {...baseProps({ onInspect })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByText('Auth account linked and ready.')).toBeInTheDocument());
    return utils;
  }

  it('shows the Auth login email', async () => {
    await selectReady();
    expect(screen.getByText('sara@kesraa.com')).toBeInTheDocument();
  });

  it('shows the email-mismatch warning when emailMismatch is true', async () => {
    await selectReady({ emailMismatch: true });
    expect(screen.getByText(/The Auth email differs from the employee profile email/)).toBeInTheDocument();
  });

  it('shows the "protected" block reason message', async () => {
    await selectReady({ testPasswordBlockReason: 'protected' });
    expect(screen.getByText(/real password is protected/)).toBeInTheDocument();
  });

  it('shows the "configuration" block reason message', async () => {
    await selectReady({ testPasswordBlockReason: 'configuration' });
    expect(screen.getByText(/protected employee Auth IDs are configured/)).toBeInTheDocument();
  });

  it('shows the Generate button only when canGenerateTestPassword is true and no password is generated yet', async () => {
    await selectReady({ canGenerateTestPassword: true });
    expect(screen.getByText('Generate Temporary Test Password')).toBeInTheDocument();
  });

  it('hides the Generate button when canGenerateTestPassword is false', async () => {
    await selectReady({ canGenerateTestPassword: false });
    expect(screen.queryByText('Generate Temporary Test Password')).not.toBeInTheDocument();
  });

  it('generates a password, shows it, and hides the Generate button afterwards', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com', canGenerateTestPassword: true } as TestAccountStatus);
    const onGenerateTestPassword = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com', temporaryPassword: 'Temp-Pass-123' });
    render(<EmployeeTestingMode {...baseProps({ onInspect, onGenerateTestPassword })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByText('Generate Temporary Test Password')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Generate Temporary Test Password'));
    expect(await screen.findByText('Temp-Pass-123')).toBeInTheDocument();
    expect(screen.queryByText('Generate Temporary Test Password')).not.toBeInTheDocument();
    expect(onGenerateTestPassword).toHaveBeenCalledWith('u1');
  });

  it('shows an error message when onGenerateTestPassword rejects', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com', canGenerateTestPassword: true } as TestAccountStatus);
    const onGenerateTestPassword = vi.fn().mockRejectedValue(new Error('gen failed'));
    render(<EmployeeTestingMode {...baseProps({ onInspect, onGenerateTestPassword })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByText('Generate Temporary Test Password')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Generate Temporary Test Password'));
    expect(await screen.findByRole('alert')).toHaveTextContent('gen failed');
  });

  it('enables Start Employee Test Session once authId/authEmail are present', async () => {
    await selectReady();
    expect(screen.getByText('Start Employee Test Session')).toBeEnabled();
  });

  it('calls onStart with employee and account status', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com' } as TestAccountStatus);
    const onStart = vi.fn().mockResolvedValue(undefined);
    render(<EmployeeTestingMode {...baseProps({ onInspect, onStart })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByText('Start Employee Test Session')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Start Employee Test Session'));
    await waitFor(() => expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1' }),
      expect.objectContaining({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com' })
    ));
  });

  it('shows an error message and re-enables controls when onStart rejects', async () => {
    const onInspect = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com' } as TestAccountStatus);
    const onStart = vi.fn().mockRejectedValue(new Error('start failed'));
    render(<EmployeeTestingMode {...baseProps({ onInspect, onStart })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByText('Start Employee Test Session')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Start Employee Test Session'));
    expect(await screen.findByRole('alert')).toHaveTextContent('start failed');
    expect(screen.getByText('Start Employee Test Session')).toBeEnabled();
  });
});

describe('EmployeeTestingMode — copy password', () => {
  const originalClipboard = navigator.clipboard;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true });
    vi.restoreAllMocks();
  });

  async function setupWithGeneratedPassword() {
    const onInspect = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com', canGenerateTestPassword: true } as TestAccountStatus);
    const onGenerateTestPassword = vi.fn().mockResolvedValue({ status: 'ready', authId: 'auth-1', authEmail: 'sara@kesraa.com', temporaryPassword: 'Temp-Pass-123' });
    render(<EmployeeTestingMode {...baseProps({ onInspect, onGenerateTestPassword })} />);
    selectEmployeeOption('u1');
    await waitFor(() => expect(screen.getByText('Generate Temporary Test Password')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Generate Temporary Test Password'));
    await screen.findByText('Temp-Pass-123');
  }

  it('copies via navigator.clipboard when available, showing "Copied ✓"', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await setupWithGeneratedPassword();
    fireEvent.click(screen.getByText('Copy password'));
    expect(await screen.findByText('Copied ✓')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('Temp-Pass-123');
  });

  it('falls back to execCommand copy when navigator.clipboard is unavailable, and shows an error if that also fails', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    document.execCommand = vi.fn().mockReturnValue(false);
    await setupWithGeneratedPassword();
    fireEvent.click(screen.getByText('Copy password'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy password. Please copy it manually.');
  });

  it('falls back to execCommand copy and succeeds, showing "Copied ✓"', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    document.execCommand = vi.fn().mockReturnValue(true);
    await setupWithGeneratedPassword();
    fireEvent.click(screen.getByText('Copy password'));
    expect(await screen.findByText('Copied ✓')).toBeInTheDocument();
  });
});
