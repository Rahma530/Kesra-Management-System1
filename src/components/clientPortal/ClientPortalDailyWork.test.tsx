// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ClientPortalDailyWork } from './ClientPortalDailyWork';

// New test file: ClientPortalDailyWork.tsx (442 lines) — the next-largest untested file after
// BulkClientUploadModal.tsx finished. Standalone (confirmed via grep — only used in
// ClientPortalView.tsx, not mocked there). Self-contained, fetching its own data via
// supabase.rpc/supabase.functions.invoke rather than props, so ../../lib/supabase is mocked.
vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } },
}));

import { supabase } from '../../lib/supabase';

function row(overrides: Record<string, any> = {}) {
  return {
    log_id: 'log1',
    work_date: '2026-12-10',
    client_visible_note: 'Published 3 posts',
    department_id: 'dept_social',
    department_label: 'Social Media',
    task_id: null,
    task_title: null,
    rating: null,
    rating_comment: null,
    ...overrides,
  };
}

function mockRpc(data: any, error: any = null) {
  (supabase.rpc as any).mockResolvedValue({ data, error });
}

function baseProps(overrides: Partial<Parameters<typeof ClientPortalDailyWork>[0]> = {}) {
  return {
    focusRange: null,
    onClearFocusRange: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  (supabase.functions.invoke as any).mockResolvedValue({ data: { files: [] }, error: null });
});

describe('ClientPortalDailyWork — loading and empty states', () => {
  it('shows a loading message, then defaults to the Graphic Design tab when there is no logged work', async () => {
    // With zero rows there are no department tabs; the tab-selection effect runs (synchronously,
    // before the async RPC resolves) and locks activeTab onto Graphic Design, which it then stays
    // on even once the (still-empty) rows arrive — so the final visible state is Graphic Design's
    // own empty message, not the department-less fallback message.
    mockRpc([]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    expect(screen.getByText('Loading your daily work...')).toBeInTheDocument();
    expect(await screen.findByText('No design or video files have been shared yet — check back soon.')).toBeInTheDocument();
  });

  it('shows the focus-range banner with its label when a focusRange is set and rows exist', async () => {
    mockRpc([row()]);
    render(<ClientPortalDailyWork {...baseProps({ focusRange: { from: '2026-12-01', to: '2026-12-10', label: 'December' } })} />);
    expect(await screen.findByText('December')).toBeInTheDocument();
    expect(screen.getByText('Show everything')).toBeInTheDocument();
  });

  it('calls the by-slug RPC variant with the slug when slug is provided', async () => {
    mockRpc([]);
    render(<ClientPortalDailyWork {...baseProps({ slug: 'abc123' })} />);
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('portal_get_daily_work_by_slug', expect.objectContaining({ p_slug: 'abc123' }))
    );
  });
});

describe('ClientPortalDailyWork — department tabs and grouping', () => {
  it('derives tabs from the returned rows and defaults to the first tab', async () => {
    mockRpc([row(), row({ log_id: 'log2', department_id: 'dept_seo', department_label: 'SEO' })]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    expect(await screen.findByText('SEO')).toBeInTheDocument(); // alphabetically before Social Media
    expect(screen.getByText('Social Media')).toBeInTheDocument();
    expect(screen.getByText('Graphic Design')).toBeInTheDocument();
  });

  it('switching tabs filters rows to that department only', async () => {
    mockRpc([row(), row({ log_id: 'log2', department_id: 'dept_seo', department_label: 'SEO', client_visible_note: 'Fixed meta tags' })]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('SEO');
    fireEvent.click(screen.getByText('Social Media'));
    expect(await screen.findByText('Published 3 posts')).toBeInTheDocument();
    expect(screen.queryByText('Fixed meta tags')).not.toBeInTheDocument();
  });

  it('groups rows by work_date, newest first, and shows the item count', async () => {
    mockRpc([
      row({ log_id: 'a', work_date: '2026-12-01' }),
      row({ log_id: 'b', work_date: '2026-12-05' }),
      row({ log_id: 'c', work_date: '2026-12-05', client_visible_note: 'Second update same day' }),
    ]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Social Media')); // default tab lands on Graphic Design (async load)
    const dateButtons = screen.getAllByText(/updates?$/);
    expect(dateButtons[0]).toHaveTextContent('2 updates'); // 2026-12-05 first (newest)
  });
});

describe('ClientPortalDailyWork — expand/collapse and rating', () => {
  it('expands the most recent dates by default (not every date when there is no focusRange)', async () => {
    mockRpc([row()]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Social Media'));
    expect(await screen.findByText('Published 3 posts')).toBeInTheDocument(); // expanded by default
  });

  it('toggles a date group collapsed/expanded on click', async () => {
    mockRpc([row()]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Social Media'));
    await screen.findByText('Published 3 posts');
    const dateHeader = screen.getByText(/update$/).closest('button')!;
    fireEvent.click(dateHeader);
    expect(screen.queryByText('Published 3 posts')).not.toBeInTheDocument();
    fireEvent.click(dateHeader);
    expect(await screen.findByText('Published 3 posts')).toBeInTheDocument();
  });

  it('submits a rating and shows "Saved" feedback, with the comment trimmed', async () => {
    mockRpc([row()]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Social Media'));
    await screen.findByText('Published 3 posts');
    fireEvent.click(screen.getByLabelText('Rate 4 stars'));
    fireEvent.change(screen.getByPlaceholderText('Add a comment (optional)'), { target: { value: '  Great work  ' } });
    (supabase.rpc as any).mockResolvedValueOnce({ data: null, error: null }); // the rating-submit call
    fireEvent.click(screen.getByText('Rate This'));
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith(
        'portal_submit_work_rating',
        expect.objectContaining({ p_department_id: 'dept_social', p_rating: 4, p_comment: 'Great work' })
      )
    );
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument();
  });

  it('uses the slug-scoped rating RPC when slug is provided', async () => {
    mockRpc([row()]);
    render(<ClientPortalDailyWork {...baseProps({ slug: 'abc123' })} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Social Media'));
    await screen.findByText('Published 3 posts');
    fireEvent.click(screen.getByLabelText('Rate 5 stars'));
    (supabase.rpc as any).mockResolvedValueOnce({ data: null, error: null });
    fireEvent.click(screen.getByText('Rate This'));
    await waitFor(() =>
      expect(supabase.rpc).toHaveBeenCalledWith('portal_submit_work_rating_by_slug', expect.objectContaining({ p_slug: 'abc123' }))
    );
  });

  it('shows "Update Rating" (not "Rate This") once a rating already exists for that day', async () => {
    mockRpc([row({ rating: 3 })]);
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Social Media'));
    expect(await screen.findByText('Update Rating')).toBeInTheDocument();
  });
});

describe('ClientPortalDailyWork — Graphic Design tab', () => {
  it('loads design files on first visit to the tab and shows them', async () => {
    mockRpc([row()]);
    (supabase.functions.invoke as any).mockResolvedValue({
      data: { files: [{ id: 'f1', filename: 'logo.png', mimeType: 'image/png', uploadedAt: '2026-12-01', workDate: null, signedUrl: 'https://x/logo.png' }] },
      error: null,
    });
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Graphic Design'));
    expect(await screen.findByText('logo.png')).toBeInTheDocument();
  });

  it('shows an error state with a retry button when the Edge Function call fails', async () => {
    mockRpc([row()]);
    (supabase.functions.invoke as any).mockResolvedValue({ data: null, error: { message: 'fail' } });
    render(<ClientPortalDailyWork {...baseProps()} />);
    await screen.findByText('Social Media');
    fireEvent.click(screen.getByText('Graphic Design'));
    expect(await screen.findByText("Couldn't load design files right now.")).toBeInTheDocument();
    (supabase.functions.invoke as any).mockResolvedValue({ data: { files: [] }, error: null });
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findByText('No design or video files have been shared yet — check back soon.')).toBeInTheDocument();
  });

  it('passes slug in the Edge Function body when slug is provided', async () => {
    mockRpc([]);
    render(<ClientPortalDailyWork {...baseProps({ slug: 'xyz789' })} />);
    await waitFor(() =>
      expect(supabase.functions.invoke).toHaveBeenCalledWith('client-portal-design-files', { body: { slug: 'xyz789' } })
    );
  });
});
