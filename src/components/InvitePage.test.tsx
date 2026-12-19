// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvitePage } from './InvitePage';

const originalUrl = window.location.href;
const originalHistoryState = window.history.state;

function setInviteUrl(verify: string) {
  const query = new URLSearchParams({ verify });
  window.history.replaceState(null, '', `/?${query}`);
}

afterEach(() => {
  window.history.replaceState(originalHistoryState, '', originalUrl);
  vi.unstubAllGlobals();
});

describe('InvitePage', () => {
  it.each([
    ['missing parameter', '/'],
    ['empty parameter', '/?verify='],
    ['parameter in the fragment only', '/#/invite?verify=https%3A%2F%2Fauth.example%2Fverify'],
    ['malformed URL', '/?verify=https%3A%2F%2F'],
    ['relative URL', '/?verify=%2Fauth%2Fverify'],
    ['JavaScript scheme', '/?verify=javascript%3Avoid%280%29'],
    ['FTP scheme', '/?verify=ftp%3A%2F%2Fauth.example%2Fverify'],
  ])('shows the invalid invitation state for a %s', (_case, pageUrl) => {
    window.history.replaceState(null, '', pageUrl);
    const initialUrl = window.location.href;
    render(<InvitePage />);

    expect(screen.getByRole('heading', { name: 'Invalid invitation link' })).toBeInTheDocument();
    expect(screen.getByText(/Ask an admin to resend your invitation/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(window.location.href).toBe(initialUrl);
  });

  it.each(['https', 'http'])('shows Continue for a valid %s URL without requesting or exposing the destination', (scheme) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    setInviteUrl(`${scheme}://auth.example/verify?purpose=invite&return=%2Fwelcome`);
    const landingUrl = window.location.href;

    const { container } = render(<InvitePage />);

    expect(screen.getByRole('heading', { name: "You're invited" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(container.querySelector('a[href]')).toBeNull();
    expect(window.location.href).toBe(landingUrl);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('navigates to the original verification URL only after Continue is clicked', () => {
    const destination = new URL('/verify-test?purpose=invite&return=%2Fwelcome#verified', originalUrl);
    setInviteUrl(destination.href);
    const landingUrl = window.location.href;
    const view = render(<InvitePage />);

    expect(window.location.href).toBe(landingUrl);

    // Start from the same document for the click so jsdom only navigates the fragment.
    window.history.replaceState(null, '', `${destination.pathname}${destination.search}`);
    view.rerender(<InvitePage />);
    expect(window.location.hash).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(window.location.href).toBe(destination.href);
  });
});
