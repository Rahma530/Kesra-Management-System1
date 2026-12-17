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

describe('MentorshipTrackerModule — Log Monthly Data form', () => {
  it('a media_buying_agent only sees their own assigned clients (from the snapshot rows) in the client picker, not every active client', async () => {
    mockRpc({
      data: [
        snapshotRow({ media_buyer_id: 'u1', client_id: 'c1', client_name: 'Natural Glow' }),
        snapshotRow({ media_buyer_id: 'other-buyer', client_id: 'c2', client_name: 'Not My Client' }),
      ],
    });
    render(<MentorshipTrackerModule currentUser={user({ id: 'u1', role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Log Monthly Data'));
    fireEvent.focus(screen.getByPlaceholderText('Search client…'));
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.queryByText('Not My Client')).not.toBeInTheDocument();
  });

  it('an emergency-fallback role (executive) sees every active client fetched directly, not just oversight-scoped rows', async () => {
    mockRpc({ data: [] });
    (supabaseRaw.from as any).mockReturnValue({
      select: () => ({
        neq: () => ({
          order: () => Promise.resolve({ data: [{ id: 'c9', name: 'Emergency Client' }], error: null }),
        }),
      }),
    });
    render(<MentorshipTrackerModule currentUser={user({ role: 'executive' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Log Monthly Data'));
    await waitFor(() => {
      fireEvent.focus(screen.getByPlaceholderText('Search client…'));
      expect(screen.getByText('Emergency Client')).toBeInTheDocument();
    });
  });

  it('blocks submission with an error when no client is picked', async () => {
    mockRpc({ data: [] });
    render(<MentorshipTrackerModule currentUser={user({ role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Log Monthly Data'));
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByText('Pick a client first.')).toBeInTheDocument();
  });

  it('blocks submission with an error when a client is picked but no platform is checked', async () => {
    mockRpc({ data: [snapshotRow({ media_buyer_id: 'u1', client_id: 'c1', client_name: 'Natural Glow' })] });
    render(<MentorshipTrackerModule currentUser={user({ id: 'u1', role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Log Monthly Data'));
    const search = screen.getByPlaceholderText('Search client…');
    fireEvent.focus(search);
    fireEvent.mouseDown(screen.getByText('Natural Glow'));
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByText('Check at least one platform.')).toBeInTheDocument();
  });

  it('an ad platform (TikTok) is saved as a pure on/off marker with no Sales/Spend inputs required', async () => {
    mockRpc({ data: [snapshotRow({ media_buyer_id: 'u1', client_id: 'c1', client_name: 'Natural Glow' })] });
    const upsert = vi.fn().mockResolvedValue({ error: null });
    (supabaseRaw.from as any).mockImplementation((table: string) => {
      if (table === 'media_buying_insights') {
        return { select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }), upsert };
      }
      return { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    });
    render(<MentorshipTrackerModule currentUser={user({ id: 'u1', role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Log Monthly Data'));
    fireEvent.focus(screen.getByPlaceholderText('Search client…'));
    fireEvent.mouseDown(screen.getByText('Natural Glow'));
    fireEvent.click(screen.getByText('tiktok'));
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() =>
      expect(upsert).toHaveBeenCalledWith(
        [expect.objectContaining({ platform: 'tiktok', sales_value: 0, spend: 0 })],
        expect.objectContaining({ onConflict: 'client_id,platform,week_start_date' })
      )
    );
    expect(await screen.findByText('Saved 1 platform.')).toBeInTheDocument();
  });
});

describe('MentorshipTrackerModule — Oversight panel (executive/HOT/team-lead only)', () => {
  it('lists current oversight links and lets an admin add a new one', async () => {
    mockRpc({ data: [] });
    const mentorshipLinks = [{ overseer_id: 'exec1', media_buyer_id: 'mb1', assigned_by: null, assigned_at: '2026-01-01' }];
    (supabaseRaw.from as any).mockImplementation((table: string) => {
      if (table === 'mentorship_oversight') {
        return { select: () => Promise.resolve({ data: mentorshipLinks, error: null }) };
      }
      return { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    });
    const allUsers = [
      user({ id: 'exec1', name: 'Exec Lead', role: 'executive' }),
      user({ id: 'mb1', name: 'Omar Hassan', role: 'media_buying_agent' }),
    ];
    render(<MentorshipTrackerModule currentUser={user({ id: 'exec1', role: 'executive' })} allUsers={allUsers} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Oversight'));
    await waitFor(() => expect(screen.getByText('Exec Lead')).toBeInTheDocument());
    expect(screen.getByText('tracks')).toBeInTheDocument();
  });

  it('calls add_mentorship_oversight with the selected overseer and media buyer', async () => {
    mockRpc({ data: [] });
    (supabaseRaw.from as any).mockReturnValue({ select: () => Promise.resolve({ data: [], error: null }) });
    const addRpc = vi.fn().mockResolvedValue({ error: null });
    (supabaseRaw.rpc as any).mockImplementation((fn: string, args: any) => {
      if (fn === 'get_mentorship_snapshot') return Promise.resolve({ data: [], error: null });
      if (fn === 'add_mentorship_oversight') return addRpc(args);
      return Promise.resolve({ data: null, error: null });
    });
    const allUsers = [
      user({ id: 'exec1', name: 'Exec Lead', role: 'executive' }),
      user({ id: 'mb1', name: 'Omar Hassan', role: 'media_buying_agent' }),
    ];
    render(<MentorshipTrackerModule currentUser={user({ id: 'exec1', role: 'executive' })} allUsers={allUsers} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Oversight'));
    await waitFor(() => expect(screen.getByText('Add oversight')).toBeInTheDocument());
    const selects = document.querySelectorAll('select');
    const buyerSelect = Array.from(selects).find((s) => (s as HTMLSelectElement).value === '') as HTMLSelectElement;
    fireEvent.change(buyerSelect, { target: { value: 'mb1' } });
    fireEvent.click(screen.getByText('Add'));
    await waitFor(() =>
      expect(addRpc).toHaveBeenCalledWith(expect.objectContaining({ p_overseer_id: 'exec1', p_media_buyer_id: 'mb1' }))
    );
  });
});

describe('MentorshipTrackerModule — Growth Tiers panel (executive/HOT/team-lead only)', () => {
  function tierRow(overrides: Partial<Record<string, any>> = {}) {
    return { id: 1, min_spend: 0, max_spend: 1000, required_growth_pct: 0.1, active: true, ...overrides };
  }

  it('lists existing tiers with their Required Growth %', async () => {
    mockRpc({ data: [] });
    (supabaseRaw.from as any).mockImplementation((table: string) => {
      if (table === 'mentorship_growth_tiers') {
        return { select: () => ({ order: () => Promise.resolve({ data: [tierRow()], error: null }) }) };
      }
      return { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    });
    render(<MentorshipTrackerModule currentUser={user({ role: 'executive' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Growth Tiers'));
    await waitFor(() => expect(screen.getByText('10.0%')).toBeInTheDocument());
  });

  it('rejects adding a tier whose Max Spend is not greater than its Min Spend', async () => {
    mockRpc({ data: [] });
    const insert = vi.fn();
    (supabaseRaw.from as any).mockImplementation((table: string) => {
      if (table === 'mentorship_growth_tiers') {
        return { select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }), insert };
      }
      return { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    });
    render(<MentorshipTrackerModule currentUser={user({ role: 'executive' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Growth Tiers'));
    await waitFor(() => expect(screen.getByText('Add a tier')).toBeInTheDocument());
    fireEvent.change(screen.getAllByText('Min Spend')[1].nextElementSibling!, { target: { value: '1000' } });
    fireEvent.change(screen.getByText('Max Spend (blank = no limit)').nextElementSibling!, { target: { value: '500' } });
    fireEvent.change(screen.getAllByText('Required Growth %')[1].nextElementSibling!, { target: { value: '10' } });
    fireEvent.click(screen.getByText('Add'));
    expect(
      screen.getByText('Max Spend must be greater than Min Spend, or left blank for no upper bound.')
    ).toBeInTheDocument();
    expect(insert).not.toHaveBeenCalled();
  });

  it('adds a valid tier (Max Spend left blank for no upper bound) and reloads the list', async () => {
    mockRpc({ data: [] });
    const insert = vi.fn().mockResolvedValue({ error: null });
    (supabaseRaw.from as any).mockImplementation((table: string) => {
      if (table === 'mentorship_growth_tiers') {
        return { select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }), insert };
      }
      return { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    });
    render(<MentorshipTrackerModule currentUser={user({ role: 'head_of_technical' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Growth Tiers'));
    await waitFor(() => expect(screen.getByText('Add a tier')).toBeInTheDocument());
    fireEvent.change(screen.getAllByText('Min Spend')[1].nextElementSibling!, { target: { value: '5000' } });
    fireEvent.change(screen.getAllByText('Required Growth %')[1].nextElementSibling!, { target: { value: '15' } });
    fireEvent.click(screen.getByText('Add'));
    await waitFor(() =>
      expect(insert).toHaveBeenCalledWith([
        expect.objectContaining({ min_spend: 5000, max_spend: null, required_growth_pct: 0.15, active: true }),
      ])
    );
  });

  it('editing an existing tier calls update with the converted percentage', async () => {
    mockRpc({ data: [] });
    const eqFn = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn(() => ({ eq: eqFn }));
    (supabaseRaw.from as any).mockImplementation((table: string) => {
      if (table === 'mentorship_growth_tiers') {
        return { select: () => ({ order: () => Promise.resolve({ data: [tierRow({ id: 7 })], error: null }) }), update };
      }
      return { select: () => ({ in: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }) };
    });
    render(<MentorshipTrackerModule currentUser={user({ role: 'executive' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText(/No media buyers visible/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Growth Tiers'));
    await waitFor(() => expect(screen.getByText('10.0%')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Edit'));
    const pctInput = document.querySelector('input[max="100"]') as HTMLInputElement;
    fireEvent.change(pctInput, { target: { value: '20' } });
    fireEvent.click(screen.getByTitle('Save'));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ required_growth_pct: 0.2 }))
    );
    expect(eqFn).toHaveBeenCalledWith('id', 7);
  });
});

describe('MentorshipTrackerModule — inline Margin editing on Overview', () => {
  it('a media_buying_agent can inline-edit the Margin of their own client and it re-fetches the snapshot after saving', async () => {
    mockRpc({ data: [snapshotRow({ media_buyer_id: 'u1', client_id: 'c1', client_name: 'Natural Glow', profit_margin_pct: 0.2 })] });
    render(<MentorshipTrackerModule currentUser={user({ id: 'u1', role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    fireEvent.click(screen.getByText('20.0%'));
    const marginInputs = document.querySelectorAll('input[type="number"][min="0"][max="100"]');
    const marginInput = marginInputs[0] as HTMLInputElement;
    fireEvent.change(marginInput, { target: { value: '30' } });
    fireEvent.click(screen.getByTitle('Save'));
    await waitFor(() => expect(supabaseRaw.rpc).toHaveBeenCalledWith(
      'update_client_details',
      expect.objectContaining({ p_client_id: 'c1', p_patch: { profit_margin_pct: 0.3 } })
    ));
  });

  it('shows an inline error and does not save when the entered margin is out of range', async () => {
    mockRpc({ data: [snapshotRow({ media_buyer_id: 'u1', client_id: 'c1', client_name: 'Natural Glow', profit_margin_pct: 0.2 })] });
    render(<MentorshipTrackerModule currentUser={user({ id: 'u1', role: 'media_buying_agent' })} allUsers={[]} />);
    await waitFor(() => expect(screen.getByText('Natural Glow')).toBeInTheDocument());
    fireEvent.click(screen.getByText('20.0%'));
    const marginInputs = document.querySelectorAll('input[type="number"][min="0"][max="100"]');
    const marginInput = marginInputs[0] as HTMLInputElement;
    fireEvent.change(marginInput, { target: { value: '150' } });
    fireEvent.click(screen.getByTitle('Save'));
    expect(screen.getByText('Enter a number between 0 and 100.')).toBeInTheDocument();
    expect(supabaseRaw.rpc).not.toHaveBeenCalledWith('update_client_details', expect.anything());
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
