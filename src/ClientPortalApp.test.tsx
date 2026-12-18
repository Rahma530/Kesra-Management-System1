// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ClientPortalApp from './ClientPortalApp';

// New test file: ClientPortalApp.tsx (174 lines) — next-largest untested file after
// SetPasswordScreen.tsx finished. Confirmed standalone (the root tree main.tsx mounts for
// #/client-portal/* URLs instead of <App/> — no existing test file touches it directly, though
// ClientPortalView.test.tsx and ClientPortalLogin.test.tsx reference its name in comments only).
// Mocks `./lib/supabase` (auth.getSession/onAuthStateChange/signOut, from().select().eq()
// .maybeSingle(), rpc().maybeSingle()/.single()) and both child components (ClientPortalLogin,
// ClientPortalView — each already has its own dedicated test file), same "mock the large embedded
// child" pattern used throughout this session. window.location.hash drives slug detection, read
// once via a useState initializer, so each test sets the hash before rendering.

const authStateCallback = { current: null as ((event: string) => void) | null };
const getSessionMock = vi.fn();
const fromSelectMaybeSingleMock = vi.fn();
const rpcMaybeSingleMock = vi.fn();
const rpcSingleMock = vi.fn();
const signOutMock = vi.fn().mockResolvedValue(undefined);

vi.mock('./lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: (...args: any[]) => getSessionMock(...args),
      onAuthStateChange: (cb: (event: string) => void) => {
        authStateCallback.current = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      signOut: (...args: any[]) => signOutMock(...args),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: fromSelectMaybeSingleMock,
        }),
      }),
    }),
    rpc: (name: string, ...args: any[]) => {
      if (name === 'portal_get_client_by_slug') {
        return { maybeSingle: rpcMaybeSingleMock };
      }
      return { single: rpcSingleMock };
    },
  },
}));

vi.mock('./components/clientPortal/ClientPortalLogin', () => ({
  ClientPortalLogin: ({ onLoggedIn }: any) => (
    <div data-testid="mock-login">
      <button onClick={onLoggedIn}>mock-logged-in</button>
    </div>
  ),
}));

vi.mock('./components/clientPortal/ClientPortalView', () => ({
  ClientPortalView: ({ client, slug, onSignOut }: any) => (
    <div data-testid="mock-portal-view">
      {client?.name} / slug:{slug || 'none'}
      {onSignOut && <button onClick={onSignOut}>mock-sign-out</button>}
    </div>
  ),
}));

beforeEach(() => {
  window.location.hash = '';
  getSessionMock.mockReset();
  fromSelectMaybeSingleMock.mockReset();
  rpcMaybeSingleMock.mockReset();
  rpcSingleMock.mockReset();
  signOutMock.mockClear();
  authStateCallback.current = null;
});

describe('ClientPortalApp — loading state', () => {
  it('shows a loading spinner before the session/slug check resolves', () => {
    getSessionMock.mockReturnValue(new Promise(() => {})); // never resolves
    const { container } = render(<ClientPortalApp />);
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
  });
});

describe('ClientPortalApp — email/password session path (no slug in URL)', () => {
  it('shows the login screen when there is no session', async () => {
    getSessionMock.mockResolvedValue({ data: { session: null } });
    render(<ClientPortalApp />);
    expect(await screen.findByTestId('mock-login')).toBeInTheDocument();
  });

  it('shows the login screen when the session has no matching client_portal_users row', async () => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } } });
    fromSelectMaybeSingleMock.mockResolvedValue({ data: null });
    render(<ClientPortalApp />);
    expect(await screen.findByTestId('mock-login')).toBeInTheDocument();
  });

  it('shows the portal view once the session resolves to a portal user and client', async () => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } } });
    fromSelectMaybeSingleMock.mockResolvedValue({ data: { id: 'pu1', auth_id: 'auth-1' } });
    rpcSingleMock.mockResolvedValue({ data: { id: 'c1', name: 'Kesraa HQ' } });
    render(<ClientPortalApp />);
    expect(await screen.findByTestId('mock-portal-view')).toHaveTextContent('Kesraa HQ');
  });

  it('calls onSignOut -> supabase.auth.signOut and returns to the login screen', async () => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } } });
    fromSelectMaybeSingleMock.mockResolvedValue({ data: { id: 'pu1', auth_id: 'auth-1' } });
    rpcSingleMock.mockResolvedValue({ data: { id: 'c1', name: 'Kesraa HQ' } });
    render(<ClientPortalApp />);
    await screen.findByTestId('mock-portal-view');
    fireEvent.click(screen.getByText('mock-sign-out'));
    await waitFor(() => expect(signOutMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId('mock-login')).toBeInTheDocument();
  });

  it('re-checks the session on a SIGNED_IN auth event', async () => {
    getSessionMock.mockResolvedValue({ data: { session: null } });
    render(<ClientPortalApp />);
    await screen.findByTestId('mock-login');

    getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } } });
    fromSelectMaybeSingleMock.mockResolvedValue({ data: { id: 'pu1', auth_id: 'auth-1' } });
    rpcSingleMock.mockResolvedValue({ data: { id: 'c1', name: 'Kesraa HQ' } });
    authStateCallback.current?.('SIGNED_IN');
    expect(await screen.findByTestId('mock-portal-view')).toBeInTheDocument();
  });

  it('clears portal state on a SIGNED_OUT auth event', async () => {
    getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } } });
    fromSelectMaybeSingleMock.mockResolvedValue({ data: { id: 'pu1', auth_id: 'auth-1' } });
    rpcSingleMock.mockResolvedValue({ data: { id: 'c1', name: 'Kesraa HQ' } });
    render(<ClientPortalApp />);
    await screen.findByTestId('mock-portal-view');

    authStateCallback.current?.('SIGNED_OUT');
    expect(await screen.findByTestId('mock-login')).toBeInTheDocument();
  });

  it('onLoggedIn from the login screen re-runs the session load', async () => {
    getSessionMock.mockResolvedValueOnce({ data: { session: null } });
    render(<ClientPortalApp />);
    await screen.findByTestId('mock-login');

    getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'auth-1' } } } });
    fromSelectMaybeSingleMock.mockResolvedValue({ data: { id: 'pu1', auth_id: 'auth-1' } });
    rpcSingleMock.mockResolvedValue({ data: { id: 'c1', name: 'Kesraa HQ' } });
    fireEvent.click(screen.getByText('mock-logged-in'));
    expect(await screen.findByTestId('mock-portal-view')).toBeInTheDocument();
  });
});

describe('ClientPortalApp — slug-link mode (#/client-portal/<slug> in the URL)', () => {
  it('resolves a valid slug via portal_get_client_by_slug and renders the portal view with no sign-out', async () => {
    window.location.hash = '#/client-portal/abc123';
    rpcMaybeSingleMock.mockResolvedValue({ data: { id: 'c1', name: 'Kesraa HQ', portal_slug: 'abc123' } });
    render(<ClientPortalApp />);
    const view = await screen.findByTestId('mock-portal-view');
    expect(view).toHaveTextContent('Kesraa HQ');
    expect(view).toHaveTextContent('slug:abc123');
    expect(screen.queryByText('mock-sign-out')).not.toBeInTheDocument();
    // Slug-link mode never calls auth.getSession — it's one RPC and nothing else.
    expect(getSessionMock).not.toHaveBeenCalled();
  });

  it('shows the "link is no longer valid" message when the slug does not resolve to a client', async () => {
    window.location.hash = '#/client-portal/revoked-slug';
    rpcMaybeSingleMock.mockResolvedValue({ data: null });
    render(<ClientPortalApp />);
    expect(await screen.findByText('This link is no longer valid')).toBeInTheDocument();
  });

  it('shows the invalid-slug message when the RPC call itself throws', async () => {
    window.location.hash = '#/client-portal/broken-slug';
    rpcMaybeSingleMock.mockRejectedValue(new Error('network error'));
    render(<ClientPortalApp />);
    expect(await screen.findByText('This link is no longer valid')).toBeInTheDocument();
  });

  it('treats the reserved "login" sub-route as having no slug, falling back to the login screen', async () => {
    window.location.hash = '#/client-portal/login';
    getSessionMock.mockResolvedValue({ data: { session: null } });
    render(<ClientPortalApp />);
    expect(await screen.findByTestId('mock-login')).toBeInTheDocument();
  });
});
