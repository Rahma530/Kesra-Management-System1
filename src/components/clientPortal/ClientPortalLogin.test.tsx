// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ClientPortalLogin } from './ClientPortalLogin';

// New test file: ClientPortalLogin.tsx (232 lines) — next-largest untested file after
// BriefRepositoryView.tsx finished. Confirmed standalone (only real render site is
// ClientPortalApp.tsx/App.tsx; CreateClientPortalLoginModal.tsx is a different component also
// mocked in ClientDashboard.test.tsx, unrelated to this one). Mocks `../../lib/supabase`
// (auth.signInWithPassword, auth.signUp, from().update().eq().select()).

const signInWithPasswordMock = vi.fn();
const signUpMock = vi.fn();
const updateMock = vi.fn();
const eqMock = vi.fn();
const selectMock = vi.fn();
vi.mock('../../lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithPassword: (...args: any[]) => signInWithPasswordMock(...args),
      signUp: (...args: any[]) => signUpMock(...args),
    },
    from: (...args: any[]) => ({ update: (...updateArgs: any[]) => updateMock(...args, ...updateArgs) }),
  },
}));

// The update/eq/select chain is reconstructed per call since the mock module above is hoisted;
// wire it up fully in beforeEach instead.
function wireSupabaseFromChain(selectResult: any) {
  updateMock.mockReturnValue({ eq: eqMock });
  eqMock.mockReturnValue({ select: selectMock });
  selectMock.mockResolvedValue(selectResult);
}

function fillAndSubmit(email: string, password: string) {
  fireEvent.change(screen.getByPlaceholderText('you@company.com'), { target: { value: email } });
  fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: password } });
  // Dispatch the form's submit event directly rather than clicking the submit button: jsdom
  // enforces the inputs' `required` HTML5 attribute on a real click-triggered submission, which
  // would block the handler entirely for the "empty password" validation tests below.
  fireEvent.submit(document.querySelector('form')!);
}

beforeEach(() => {
  signInWithPasswordMock.mockReset();
  signUpMock.mockReset();
  updateMock.mockReset();
  eqMock.mockReset();
  selectMock.mockReset();
  wireSupabaseFromChain({ data: [{ id: 'cpu1' }], error: null });
});

describe('ClientPortalLogin — mode switching', () => {
  it('defaults to Sign In mode and switches to Activate mode via the tab', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    expect(screen.getByText('Password')).toBeInTheDocument();
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    expect(screen.getByText('Choose a Password')).toBeInTheDocument();
    expect(screen.getByText('At least 8 characters.')).toBeInTheDocument();
  });

  it('clears any error message when switching modes', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fillAndSubmit('not-an-email', 'whatever');
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    expect(screen.queryByText('Please enter a valid email address.')).not.toBeInTheDocument();
  });

  it('toggles password visibility', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    const passwordInput = screen.getByPlaceholderText('••••••••') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');
    fireEvent.click(document.querySelector('button[tabindex="-1"]')!); // the eye-icon toggle
    expect(passwordInput.type).toBe('text');
  });
});

describe('ClientPortalLogin — validation', () => {
  it('rejects an invalid email without calling supabase', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fillAndSubmit('bad-email', 'password123');
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(signInWithPasswordMock).not.toHaveBeenCalled();
  });

  it('requires a password in Sign In mode, with its own message', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fillAndSubmit('client@kesraa.com', '');
    expect(screen.getByText('Please enter your password.')).toBeInTheDocument();
  });

  it('requires a password in Activate mode, with a different message', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    fillAndSubmit('client@kesraa.com', '');
    expect(screen.getByText('Please choose a password.')).toBeInTheDocument();
  });

  it('enforces an 8-character minimum only in Activate mode', () => {
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    fillAndSubmit('client@kesraa.com', 'short');
    expect(screen.getByText('Password must be at least 8 characters.')).toBeInTheDocument();
    expect(signUpMock).not.toHaveBeenCalled();
  });
});

describe('ClientPortalLogin — sign in', () => {
  it('calls supabase signInWithPassword with the trimmed/lowercased email, and onLoggedIn on success', async () => {
    signInWithPasswordMock.mockResolvedValue({ error: null });
    const onLoggedIn = vi.fn();
    render(<ClientPortalLogin onLoggedIn={onLoggedIn} />);
    fillAndSubmit('  Client@Kesraa.com  ', 'mypassword');
    await waitFor(() =>
      expect(signInWithPasswordMock).toHaveBeenCalledWith({ email: 'client@kesraa.com', password: 'mypassword' })
    );
    await waitFor(() => expect(onLoggedIn).toHaveBeenCalled());
  });

  it('shows the Supabase error message on a failed sign-in and does not call onLoggedIn', async () => {
    signInWithPasswordMock.mockResolvedValue({ error: { message: 'Invalid login credentials' } });
    const onLoggedIn = vi.fn();
    render(<ClientPortalLogin onLoggedIn={onLoggedIn} />);
    fillAndSubmit('client@kesraa.com', 'wrongpass');
    await waitFor(() => expect(screen.getByText('Invalid login credentials')).toBeInTheDocument());
    expect(onLoggedIn).not.toHaveBeenCalled();
  });

  it('shows the Loading state ("Signing in...") while the request is in flight', async () => {
    let resolveSignIn: (v: any) => void = () => {};
    signInWithPasswordMock.mockReturnValue(new Promise((resolve) => { resolveSignIn = resolve; }));
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fillAndSubmit('client@kesraa.com', 'mypassword');
    expect(screen.getByText('Signing in...')).toBeInTheDocument();
    resolveSignIn({ error: null });
    await waitFor(() => expect(screen.queryByText('Signing in...')).not.toBeInTheDocument());
  });
});

describe('ClientPortalLogin — activate account', () => {
  it('signs up, claims the matching pending invite row, and calls onLoggedIn on success', async () => {
    signUpMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } }, error: null });
    wireSupabaseFromChain({ data: [{ id: 'cpu1' }], error: null });
    const onLoggedIn = vi.fn();
    render(<ClientPortalLogin onLoggedIn={onLoggedIn} />);
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    fillAndSubmit('  Client@Kesraa.com  ', 'longenoughpass');
    await waitFor(() =>
      expect(signUpMock).toHaveBeenCalledWith({ email: 'client@kesraa.com', password: 'longenoughpass' })
    );
    await waitFor(() => expect(eqMock).toHaveBeenCalledWith('email', 'client@kesraa.com'));
    await waitFor(() => expect(onLoggedIn).toHaveBeenCalled());
  });

  it('shows the Supabase error message when signUp itself fails', async () => {
    signUpMock.mockResolvedValue({ data: null, error: { message: 'Email already registered.' } });
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    fillAndSubmit('client@kesraa.com', 'longenoughpass');
    await waitFor(() => expect(screen.getByText('Email already registered.')).toBeInTheDocument());
  });

  it('shows the no-pending-invite message when the claim finds zero matching rows', async () => {
    signUpMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } }, error: null });
    wireSupabaseFromChain({ data: [], error: null });
    const onLoggedIn = vi.fn();
    render(<ClientPortalLogin onLoggedIn={onLoggedIn} />);
    fireEvent.click(screen.getByText('First Time? Set Up Account'));
    fillAndSubmit('client@kesraa.com', 'longenoughpass');
    await waitFor(() =>
      expect(screen.getByText(/We could not find a pending portal invite/)).toBeInTheDocument()
    );
    expect(onLoggedIn).not.toHaveBeenCalled();
  });

  it('shows a generic unexpected-error message when supabase throws', async () => {
    signInWithPasswordMock.mockRejectedValue(new Error('Network down'));
    render(<ClientPortalLogin onLoggedIn={vi.fn()} />);
    fillAndSubmit('client@kesraa.com', 'mypassword');
    await waitFor(() => expect(screen.getByText('Network down')).toBeInTheDocument());
  });
});
