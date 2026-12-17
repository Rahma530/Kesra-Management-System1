// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EmployeeLogin } from './EmployeeLogin';
import type { UserRecord } from '../types/database';

// New test file: EmployeeLogin.tsx (553 lines) — the next-largest untested file after
// RolesAndDepartmentsAdmin.tsx finished. Not mocked as a child anywhere (confirmed via grep), and
// it talks to Supabase Auth directly (supabase.auth.signInWithPassword/resetPasswordForEmail/
// signOut, plus a raw `users` table lookup via supabaseRaw) rather than through props, so
// ../lib/supabase is mocked here — same pattern as MentorshipTrackerModule.test.tsx earlier this
// session.
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { signInWithPassword: vi.fn(), signOut: vi.fn(), resetPasswordForEmail: vi.fn() } },
  supabaseRaw: { from: vi.fn() },
  isSupabaseConfigured: vi.fn(() => true),
}));

import { supabase, supabaseRaw } from '../lib/supabase';

function mockDbUserLookup(result: { data?: any; error?: any }) {
  (supabaseRaw.from as any).mockReturnValue({
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }),
      }),
    }),
  });
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    email: 'sara@agency.com',
    role: 'am_agent',
    auth_id: 'auth-1',
    deactivated_at: null,
    ...overrides,
  } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof EmployeeLogin>[0]> = {}) {
  return {
    users: [user()],
    onLoginSuccess: vi.fn(),
    supabaseActive: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.unstubAllEnvs();
});

describe('EmployeeLogin — form validation', () => {
  it('blocks submit and shows an error when the email is empty', () => {
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.submit(screen.getByText('Sign In to Portal').closest('form')!);
    expect(screen.getByText('Please enter your employee email address.')).toBeInTheDocument();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('blocks submit and shows an error for a malformed email', () => {
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'not-an-email' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.submit(screen.getByText('Sign In to Portal').closest('form')!);
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('blocks submit and shows an error when the password is empty', () => {
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.submit(screen.getByText('Sign In to Portal').closest('form')!);
    expect(screen.getByText('Please enter your password.')).toBeInTheDocument();
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('clears a previous error message as soon as the user edits email or password', () => {
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.submit(screen.getByText('Sign In to Portal').closest('form')!);
    expect(screen.getByText('Please enter your employee email address.')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 's' } });
    expect(screen.queryByText('Please enter your employee email address.')).not.toBeInTheDocument();
  });
});

describe('EmployeeLogin — login flow', () => {
  it('signs in successfully and calls onLoginSuccess with the matched employee profile', async () => {
    (supabase.auth.signInWithPassword as any).mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null });
    mockDbUserLookup({ data: user() });
    const onLoginSuccess = vi.fn();
    render(<EmployeeLogin {...baseProps({ onLoginSuccess })} />);
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'Sara@Agency.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByText('Sign In to Portal'));
    await waitFor(() =>
      expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'sara@agency.com', password: 'secret123' })
    );
    await waitFor(() => expect(onLoginSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' })));
  });

  it('shows the Auth error message when signInWithPassword fails', async () => {
    (supabase.auth.signInWithPassword as any).mockResolvedValue({ data: null, error: { message: 'Invalid login credentials' } });
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByText('Sign In to Portal'));
    expect(await screen.findByText('Invalid login credentials')).toBeInTheDocument();
  });

  it('signs the auth session back out and shows a generic error when no employee profile row is found', async () => {
    (supabase.auth.signInWithPassword as any).mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null });
    mockDbUserLookup({ data: null, error: { message: 'not found' } });
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByText('Sign In to Portal'));
    expect(await screen.findByText('No employee profile found for this account. Please contact your administrator.')).toBeInTheDocument();
    await waitFor(() => expect(supabase.auth.signOut).toHaveBeenCalled());
  });

  it('rejects a deactivated employee even when the Auth/profile lookup otherwise succeeds', async () => {
    (supabase.auth.signInWithPassword as any).mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null });
    mockDbUserLookup({ data: user({ deactivated_at: '2026-01-01T00:00:00Z' }) });
    const onLoginSuccess = vi.fn();
    render(<EmployeeLogin {...baseProps({ onLoginSuccess })} />);
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByText('Sign In to Portal'));
    expect(await screen.findByText('No employee profile found for this account. Please contact your administrator.')).toBeInTheDocument();
    expect(onLoginSuccess).not.toHaveBeenCalled();
  });

  it('stores the user id in localStorage only when "Remember session" is checked', async () => {
    (supabase.auth.signInWithPassword as any).mockResolvedValue({ data: { user: { id: 'auth-1' } }, error: null });
    mockDbUserLookup({ data: user() });
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.click(screen.getByText('Remember session')); // unchecks it (default true)
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByText('Sign In to Portal'));
    await waitFor(() => expect(screen.queryByText('Verifying credentials...')).not.toBeInTheDocument());
    expect(localStorage.getItem('agency_auth_user_id')).toBeNull();
  });

  it('toggles the password field between masked and visible text', () => {
    render(<EmployeeLogin {...baseProps()} />);
    const passwordInput = screen.getByPlaceholderText('••••••••') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');
    fireEvent.click(screen.getByTitle('Show password'));
    expect(passwordInput.type).toBe('text');
    fireEvent.click(screen.getByTitle('Hide password'));
    expect(passwordInput.type).toBe('password');
  });
});

describe('EmployeeLogin — forgot password flow', () => {
  it('switches to the forgot-password view and back', () => {
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.click(screen.getByText('Forgot Password?'));
    expect(screen.getByText('Reset Password')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back to Sign In'));
    expect(screen.getByText('Sign In to Portal')).toBeInTheDocument();
  });

  it('validates the email before sending a reset link', () => {
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.click(screen.getByText('Forgot Password?'));
    fireEvent.submit(screen.getByText('Send Reset Link').closest('form')!);
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(supabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('shows the same generic success message whether or not the account exists, and starts a cooldown', async () => {
    (supabase.auth.resetPasswordForEmail as any).mockResolvedValue({ error: null });
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.click(screen.getByText('Forgot Password?'));
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.click(screen.getByText('Send Reset Link'));
    expect(await screen.findByText('If an account exists with this email, a reset link has been sent.')).toBeInTheDocument();
    expect(await screen.findByText(/Resend available in \d+s/)).toBeInTheDocument();
  });

  it('shows a rate-limit-specific message when Supabase reports one', async () => {
    (supabase.auth.resetPasswordForEmail as any).mockResolvedValue({ error: { message: 'email rate limit exceeded' } });
    render(<EmployeeLogin {...baseProps()} />);
    fireEvent.click(screen.getByText('Forgot Password?'));
    fireEvent.change(screen.getByPlaceholderText('employee@agency.com'), { target: { value: 'sara@agency.com' } });
    fireEvent.click(screen.getByText('Send Reset Link'));
    expect(await screen.findByText('Too many requests. Please wait a bit before trying again.')).toBeInTheDocument();
  });
});

describe('EmployeeLogin — demo login', () => {
  it('hides the Demo Accounts trigger when VITE_ENABLE_DEMO_LOGIN is not "true"', () => {
    vi.stubEnv('VITE_ENABLE_DEMO_LOGIN', 'false');
    render(<EmployeeLogin {...baseProps()} />);
    expect(screen.queryByText('Demo Accounts')).not.toBeInTheDocument();
  });

  it('shows the Demo Accounts modal listing only active employees, and signs in instantly on click', () => {
    vi.stubEnv('VITE_ENABLE_DEMO_LOGIN', 'true');
    const onLoginSuccess = vi.fn();
    render(
      <EmployeeLogin
        {...baseProps({
          onLoginSuccess,
          users: [user({ id: 'active1', name: 'Active One' }), user({ id: 'inactive1', name: 'Inactive One', deactivated_at: '2026-01-01' })],
        })}
      />
    );
    fireEvent.click(screen.getByText('Demo Accounts'));
    expect(screen.getByText('Active One')).toBeInTheDocument();
    expect(screen.queryByText('Inactive One')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Active One'));
    expect(onLoginSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'active1' }));
  });

  it('is disabled (no Demo Accounts trigger) when realTestEmail is set, even if the env flag is on', () => {
    vi.stubEnv('VITE_ENABLE_DEMO_LOGIN', 'true');
    render(<EmployeeLogin {...baseProps({ realTestEmail: 'qa@agency.com' })} />);
    expect(screen.queryByText('Demo Accounts')).not.toBeInTheDocument();
  });
});
