// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MentorshipTrackerModule } from './MentorshipTrackerModule';
import type { UserRecord } from '../types/database';

// New test file: MentorshipTrackerModule.tsx (1851 lines), the next-largest untested file after
// CampaignManagementModule.tsx. Unlike every other file tested this session, this component is
// self-contained: it fetches its own data directly via supabaseRaw.rpc(/'get_mentorship_snapshot'/)
// and supabaseRaw.from(...) rather than receiving it through props (App.tsx passes it only
// currentUser and allUsers) — so '../lib/supabase' is mocked here rather than any prop data.
vi.mock('../lib/supabase', () => ({
  supabaseRaw: {
    rpc: vi.fn(),
    from: vi.fn(),
  },
}));

import { supabaseRaw } from '../lib/supabase';

function mockRpc(result: { data?: any; error?: any }) {
  (supabaseRaw.rpc as any).mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
}

function mockFromSelectChain(result: { data?: any; error?: any }) {
  // supabaseRaw.from('media_buying_insights').select(...).in(...).eq(...) — a thenable chain;
  // simplest is to have each link return an object whose final method resolves the promise.
  const chain = {
    select: () => chain,
    in: () => chain,
    eq: () => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }),
  };
  (supabaseRaw.from as any).mockReturnValue(chain);
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Omar Hassan',
    email: 'omar@agency.com',
    role: 'media_buying_agent',
    team: 'Media Buying',
    ...overrides,
  } as UserRecord;
}

function snapshotRow(overrides: Partial<Record<string, any>> = {}) {
  return {
    media_buyer_id: 'mb1',
    media_buyer_name: 'Omar Hassan',
    client_id: 'c1',
    client_name: 'Natural Glow',
    start_date: '2026-01-01',
    profit_margin_pct: 0.2,
    avg_3m_sales: 10000,
    avg_3m_spent: 3000,
    avg_3m_roas: 3.3,
    avg_3m_profit: 7000,
    current_sales: 12000,
    current_spent: 3500,
    current_roas: 3.4,
    current_profit: 8500,
    required_growth_pct: 0.1,
    profit_growth_pct: 0.15,
    target_roas: 3,
    status: 'Successful',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFromSelectChain({ data: [] });
});

describe('MentorshipTrackerModule — snapshot loading and overview rendering', () => {
  it('fetches the snapshot for the current reporting month on mount and shows the buyer\'s clients', async () => {
    mockRpc({ data: [snapshotRow()] });
    render(<MentorshipTrackerModule currentUser={user()} allUsers={[user()]} />);
    expect(supabaseRaw.rpc).toHaveBeenCalledWith(
      'get_mentorship_snapshot',
      expect.objectContaining({ p_reporting_month: expect.any(String) })
    );
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
  });

  it('shows the "No media buyers visible" empty state when the snapshot comes back empty', async () => {
    mockRpc({ data: [] });
    render(<MentorshipTrackerModule currentUser={user()} allUsers={[user()]} />);
    await waitFor(() =>
      expect(screen.getByText(/No media buyers visible for this month/)).toBeInTheDocument()
    );
  });

  it('shows the RPC error message when get_mentorship_snapshot fails', async () => {
    mockRpc({ error: { message: 'permission denied for function get_mentorship_snapshot' } });
    render(<MentorshipTrackerModule currentUser={user()} allUsers={[user()]} />);
    await waitFor(() =>
      expect(screen.getByText('permission denied for function get_mentorship_snapshot')).toBeInTheDocument()
    );
  });

  it('computes Overall ROAS and Success Rate from the active buyer\'s rows only', async () => {
    mockRpc({
      data: [
        snapshotRow({ client_id: 'c1', client_name: 'Natural Glow', current_sales: 10000, current_spent: 2000, status: 'Successful' }),
        snapshotRow({ client_id: 'c2', client_name: 'Other Client', current_sales: 4000, current_spent: 2000, status: 'Below Target' }),
      ],
    });
    render(<MentorshipTrackerModule currentUser={user()} allUsers={[user()]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    // total sales 14000 / total spent 4000 = 3.5 overall ROAS
    expect(screen.getByText('3.50')).toBeInTheDocument();
    // 1 successful + 1 below-target => 50% success rate
    expect(screen.getByText('50.0%')).toBeInTheDocument();
  });

  it('the client-name search box filters the displayed rows without changing the stat cards', async () => {
    mockRpc({
      data: [
        snapshotRow({ client_id: 'c1', client_name: 'Natural Glow' }),
        snapshotRow({ client_id: 'c2', client_name: 'Desert Rose' }),
      ],
    });
    render(<MentorshipTrackerModule currentUser={user()} allUsers={[user()]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText('Search client…'), { target: { value: 'desert' } });
    expect(screen.getByText('Desert Rose')).toBeInTheDocument();
    expect(screen.queryByText('Natural Glow')).not.toBeInTheDocument();
    // Total Clients stat card still reflects the whole buyer's book (2), not the filtered 1.
    expect(screen.getByText('2')).toBeInTheDocument();
  });
});

describe('MentorshipTrackerModule — tab visibility by role', () => {
  it('a plain media_buying_agent sees only Overview and Log Monthly Data — no Oversight or Growth Tiers tab', async () => {
    mockRpc({ data: [snapshotRow()] });
    render(<MentorshipTrackerModule currentUser={user({ role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    expect(screen.getByText('Overview')).toBeInTheDocument();
    expect(screen.getByText('Log Monthly Data')).toBeInTheDocument();
    expect(screen.queryByText('Oversight')).not.toBeInTheDocument();
    expect(screen.queryByText('Growth Tiers')).not.toBeInTheDocument();
  });

  it('an executive sees both the Oversight and Growth Tiers admin tabs', async () => {
    mockRpc({ data: [snapshotRow()] });
    render(<MentorshipTrackerModule currentUser={user({ role: 'executive' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    expect(screen.getByText('Oversight')).toBeInTheDocument();
    expect(screen.getByText('Growth Tiers')).toBeInTheDocument();
  });

  it('a media_buying_team_lead (oversight + growth-tier admin role) also sees both admin tabs', async () => {
    mockRpc({ data: [snapshotRow()] });
    render(<MentorshipTrackerModule currentUser={user({ role: 'media_buying_team_lead' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    expect(screen.getByText('Oversight')).toBeInTheDocument();
    expect(screen.getByText('Growth Tiers')).toBeInTheDocument();
  });
});

describe('MentorshipTrackerModule — month picker refetch', () => {
  it('changing the reporting month input re-fetches the snapshot for the new month', async () => {
    mockRpc({ data: [snapshotRow()] });
    render(<MentorshipTrackerModule currentUser={user({ role: 'executive' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    const monthInput = document.querySelector('input[type="month"]') as HTMLInputElement;
    fireEvent.change(monthInput, { target: { value: '2026-11' } });
    await waitFor(() =>
      expect(supabaseRaw.rpc).toHaveBeenCalledWith(
        'get_mentorship_snapshot',
        expect.objectContaining({ p_reporting_month: '2026-11-01' })
      )
    );
  });
});
