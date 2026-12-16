// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AccessDenied } from './AccessDenied';
import { UserRecord } from '../types/database';

// New tests (first real component test, 2026-12-16): this is also the project's jsdom/React
// Testing Library infrastructure's first real exercise (set up this session) — AccessDenied was
// picked as the starting component specifically because it's small, self-contained (no Supabase
// calls, no app-wide context), and still genuinely user-facing: it's what an employee sees when
// they hit a route their role isn't allowed into.

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Test User',
    role: 'media_buying_agent',
    email: 'test@example.com',
    deactivated_at: null,
    ...overrides,
  } as UserRecord;
}

describe('AccessDenied', () => {
  it('shows the attempted route and the role-appropriate portal name', () => {
    render(
      <AccessDenied
        currentUser={makeUser({ role: 'media_buying_agent' })}
        attemptedModuleOrPortal="Executive Dashboard"
        onNavigateToHomePortal={vi.fn()}
      />
    );
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    expect(screen.getByText('Executive Dashboard')).toBeInTheDocument();
    // roleInfo for media_buying_agent resolves to a Media Buying-flavored portal title — shown
    // both in the "Designated Portal" line and the return button.
    expect(screen.getByText(/Return to/)).toBeInTheDocument();
  });

  it('calls onNavigateToHomePortal when the return button is clicked', () => {
    const onNavigate = vi.fn();
    render(
      <AccessDenied
        currentUser={makeUser({ role: 'executive' })}
        attemptedModuleOrPortal="Sales Portal"
        onNavigateToHomePortal={onNavigate}
      />
    );
    fireEvent.click(screen.getByRole('button'));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("renders a different role's own portal title (not a hardcoded one)", () => {
    render(
      <AccessDenied
        currentUser={makeUser({ role: 'seo_team_lead' })}
        attemptedModuleOrPortal="Media Buying Hub"
        onNavigateToHomePortal={vi.fn()}
      />
    );
    // getRoleInfo('seo_team_lead').englishTitle appears twice (the "Designated Portal" line and
    // the return button's label), so assert there are at least two matches rather than one.
    expect(screen.getAllByText(/SEO Team Leader/i).length).toBeGreaterThanOrEqual(2);
  });
});
