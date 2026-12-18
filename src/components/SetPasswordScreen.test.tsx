// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SetPasswordScreen } from './SetPasswordScreen';

// New test file: SetPasswordScreen.tsx (175 lines) — next-largest untested file after
// TaskAttachmentList.tsx finished. Confirmed standalone (only real render site is App.tsx, which
// has no test file). Mocks `../lib/supabase` for supabase.auth.updateUser. The two <label>
// elements aren't programmatically associated with their inputs (no htmlFor/id), and jsdom blocks
// a click-triggered submit when a `required`/`minLength` field doesn't satisfy constraint
// validation (same gotcha hit in ClientPortalLogin.test.tsx earlier this session) — so queries go
// by input order and submission is dispatched directly via fireEvent.submit(form).
const updateUserMock = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { updateUser: (...args: any[]) => updateUserMock(...args) } },
}));

function getPasswordInput() {
  return document.querySelectorAll('input')[0] as HTMLInputElement;
}
function getConfirmInput() {
  return document.querySelectorAll('input')[1] as HTMLInputElement;
}
function submitForm() {
  fireEvent.submit(document.querySelector('form')!);
}

beforeEach(() => {
  updateUserMock.mockReset();
  updateUserMock.mockResolvedValue({ error: null });
});

describe('SetPasswordScreen — validation', () => {
  it('shows an error and does not call updateUser when the password is under 8 characters', async () => {
    const onComplete = vi.fn();
    render(<SetPasswordScreen onComplete={onComplete} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'short1' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'short1' } });
    submitForm();
    expect(await screen.findByText('Password must be at least 8 characters.')).toBeInTheDocument();
    expect(updateUserMock).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('shows an error and does not call updateUser when the passwords do not match', async () => {
    render(<SetPasswordScreen onComplete={vi.fn()} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'password123' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'password456' } });
    submitForm();
    expect(await screen.findByText('Passwords do not match.')).toBeInTheDocument();
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it('clears an existing error as soon as either field changes', async () => {
    render(<SetPasswordScreen onComplete={vi.fn()} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'short1' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'short1' } });
    submitForm();
    expect(await screen.findByText('Password must be at least 8 characters.')).toBeInTheDocument();

    fireEvent.change(getPasswordInput(), { target: { value: 'short12' } });
    expect(screen.queryByText('Password must be at least 8 characters.')).not.toBeInTheDocument();
  });
});

describe('SetPasswordScreen — show/hide password toggle', () => {
  it('toggles both password fields between password and text type together', () => {
    render(<SetPasswordScreen onComplete={vi.fn()} />);
    expect(getPasswordInput().type).toBe('password');
    expect(getConfirmInput().type).toBe('password');

    fireEvent.click(screen.getByTitle('Show password'));
    expect(getPasswordInput().type).toBe('text');
    expect(getConfirmInput().type).toBe('text');

    fireEvent.click(screen.getByTitle('Hide password'));
    expect(getPasswordInput().type).toBe('password');
  });
});

describe('SetPasswordScreen — submit flow', () => {
  it('calls supabase.auth.updateUser with the new password and onComplete on success', async () => {
    const onComplete = vi.fn();
    render(<SetPasswordScreen onComplete={onComplete} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'a-strong-password' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'a-strong-password' } });
    submitForm();
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(updateUserMock).toHaveBeenCalledWith({ password: 'a-strong-password' });
  });

  it('shows "Setting password..." while the request is in flight', async () => {
    let resolveUpdate: (v: any) => void;
    updateUserMock.mockReturnValue(new Promise((resolve) => { resolveUpdate = resolve; }));
    render(<SetPasswordScreen onComplete={vi.fn()} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'a-strong-password' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'a-strong-password' } });
    submitForm();
    expect(await screen.findByText('Setting password...')).toBeInTheDocument();
    resolveUpdate!({ error: null });
    await waitFor(() => expect(screen.getByText('Set Password & Continue')).toBeInTheDocument());
  });

  it('shows the Supabase error message and does not call onComplete when updateUser returns an error', async () => {
    const onComplete = vi.fn();
    updateUserMock.mockResolvedValue({ error: { message: 'Session expired.' } });
    render(<SetPasswordScreen onComplete={onComplete} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'a-strong-password' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'a-strong-password' } });
    submitForm();
    expect(await screen.findByText('Session expired.')).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('shows a generic error message when updateUser throws without a message', async () => {
    updateUserMock.mockRejectedValue({});
    render(<SetPasswordScreen onComplete={vi.fn()} />);
    fireEvent.change(getPasswordInput(), { target: { value: 'a-strong-password' } });
    fireEvent.change(getConfirmInput(), { target: { value: 'a-strong-password' } });
    submitForm();
    expect(await screen.findByText('Unable to set your password. Please try again or request a new link.')).toBeInTheDocument();
  });
});
