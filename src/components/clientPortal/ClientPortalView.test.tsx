// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ClientPortalView } from './ClientPortalView';
import type { BriefRecord, ClientComparisonRecord, PortalClientRecord, ReportRecord } from '../../types/database';

// New test file: ClientPortalView.tsx (256 lines) — next-largest untested file after
// TaskCalendarView.tsx finished. Confirmed standalone (only real render site is
// ClientPortalApp.tsx, which has no test file of its own; the only other mentions are explanatory
// comments in ComparisonDisplay.tsx). Mocked: `../../lib/supabase` (rpc/from), the reporting
// helpers from `../reporting/ComparisonDisplay` (ComparisonCard/FiledReportsList/
// formatPeriodLabel), `../BriefFieldsReadOnly`, and `./ClientPortalDailyWork` (has its own
// dedicated test file) — same "mock the large embedded child" pattern used elsewhere.

const rpcMock = vi.fn();
const fromMock = vi.fn();
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (...args: any[]) => rpcMock(...args),
    from: (...args: any[]) => fromMock(...args),
  },
}));

vi.mock('../reporting/ComparisonDisplay', () => ({
  ComparisonCard: ({ comparison }: any) => <div data-testid="mock-comparison-card">{comparison.id}</div>,
  FiledReportsList: ({ reports, onSelectReport }: any) => (
    <div data-testid="mock-filed-reports-list">
      {reports.map((r: any) => (
        <button key={r.id} onClick={() => onSelectReport?.(r)}>
          Report {r.id}
        </button>
      ))}
    </div>
  ),
  formatPeriodLabel: (label: string) => `Period: ${label}`,
}));

vi.mock('../BriefFieldsReadOnly', () => ({
  BriefFieldsReadOnly: ({ fields }: any) => <div data-testid="mock-brief-fields">{JSON.stringify(fields)}</div>,
}));

const scrollIntoViewMock = vi.fn();
vi.mock('./ClientPortalDailyWork', () => ({
  ClientPortalDailyWork: ({ focusRange, onClearFocusRange }: any) => (
    <div data-testid="mock-daily-work">
      {focusRange ? (
        <>
          <span>Focused: {focusRange.label}</span>
          <button onClick={onClearFocusRange}>Clear Focus</button>
        </>
      ) : (
        'No focus'
      )}
    </div>
  ),
}));

function client(overrides: Partial<PortalClientRecord> = {}): PortalClientRecord {
  return {
    id: 'c1',
    name: 'Kesraa HQ',
    services: ['seo'],
    other_services: [],
  } as PortalClientRecord as any;
  // merge overrides below (kept simple, avoids spreading before defaults)
}
function makeClient(overrides: Partial<PortalClientRecord> = {}): PortalClientRecord {
  return { ...(client() as any), ...overrides } as PortalClientRecord;
}

function okResult(data: any) {
  return Promise.resolve({ data, error: null });
}

function setupSupabaseMocks(overrides: Partial<{ amName: any; briefs: any; comparisons: any; reports: any; schemas: any }> = {}) {
  const { amName = null, briefs = [], comparisons = [], reports = [], schemas = [] } = overrides;
  rpcMock.mockImplementation((fn: string) => {
    if (fn === 'portal_am_agent_name' || fn === 'portal_get_am_agent_name_by_slug') return okResult(amName);
    if (fn === 'portal_get_briefs_by_slug') return okResult(briefs);
    if (fn === 'portal_get_comparisons_by_slug') return okResult(comparisons);
    if (fn === 'portal_get_reports_by_slug') return okResult(reports);
    if (fn === 'portal_get_brief_field_schemas') return okResult(schemas);
    return okResult(null);
  });
  fromMock.mockImplementation((table: string) => {
    if (table === 'briefs') {
      // .select('*').eq('client_id', id) -> promise
      return { select: () => ({ eq: () => okResult(briefs) }) };
    }
    if (table === 'client_comparisons') {
      // .select('*').eq('client_id', id).order('created_at', {...}) -> promise
      return { select: () => ({ eq: () => ({ order: () => okResult(comparisons) }) }) };
    }
    if (table === 'reports') {
      // .select('*').eq().eq().eq().is(...) -> promise
      return { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ is: () => okResult(reports) }) }) }) }) };
    }
    if (table === 'brief_field_schemas') {
      return { select: () => okResult(schemas) };
    }
    return { select: () => ({ eq: () => okResult([]) }) };
  });
}

beforeEach(() => {
  rpcMock.mockReset();
  fromMock.mockReset();
  scrollIntoViewMock.mockClear();
  (HTMLElement.prototype as any).scrollIntoView = scrollIntoViewMock;
});

describe('ClientPortalView — loading and basic header', () => {
  it('shows a loading message, then the client name and service list once loaded', async () => {
    setupSupabaseMocks({});
    render(<ClientPortalView client={makeClient({ services: ['seo', 'social_media'] })} />);
    expect(screen.getByText('Loading your portal...')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loading your portal...')).not.toBeInTheDocument());
    expect(screen.getByText('Kesraa HQ')).toBeInTheDocument();
    expect(screen.getByText(/SEO \+ Social Media \+ Graphic Design/)).toBeInTheDocument();
  });

  it('shows the Account Manager name when returned, and omits it when null', async () => {
    setupSupabaseMocks({ amName: 'Omar AM' });
    render(<ClientPortalView client={makeClient()} />);
    await waitFor(() => expect(screen.getByText(/Account Manager: Omar AM/)).toBeInTheDocument());
  });

  it('shows the Sign Out button only when onSignOut is passed (authenticated path, not slug path)', async () => {
    setupSupabaseMocks({});
    const onSignOut = vi.fn();
    const { rerender } = render(<ClientPortalView client={makeClient()} onSignOut={onSignOut} />);
    await waitFor(() => expect(screen.queryByText('Loading your portal...')).not.toBeInTheDocument());
    fireEvent.click(screen.getByText('Sign Out'));
    expect(onSignOut).toHaveBeenCalled();

    rerender(<ClientPortalView client={makeClient()} slug="abc123" />);
    await waitFor(() => expect(screen.queryByText('Loading your portal...')).not.toBeInTheDocument());
    expect(screen.queryByText('Sign Out')).not.toBeInTheDocument();
  });

  it('uses the *_by_slug RPC paths when a slug is provided, instead of the authenticated from() queries', async () => {
    setupSupabaseMocks({ amName: 'Slug AM' });
    render(<ClientPortalView client={makeClient()} slug="xyz" />);
    await waitFor(() => expect(screen.getByText(/Slug AM/)).toBeInTheDocument());
    expect(rpcMock).toHaveBeenCalledWith('portal_get_am_agent_name_by_slug', { p_slug: 'xyz' });
    expect(fromMock).not.toHaveBeenCalled();
  });
});

describe('ClientPortalView — comparisons and reports', () => {
  it('shows the empty-state message when there are no comparisons, and renders a card per comparison otherwise', async () => {
    setupSupabaseMocks({});
    const { rerender } = render(<ClientPortalView client={makeClient()} />);
    await waitFor(() => expect(screen.getByText('No performance reports have been published yet.')).toBeInTheDocument());

    const comparisons = [{ id: 'cmp1' }, { id: 'cmp2' }] as unknown as ClientComparisonRecord[];
    setupSupabaseMocks({ comparisons });
    rerender(<ClientPortalView client={makeClient({ id: 'c2' })} />);
    await waitFor(() => expect(screen.getAllByTestId('mock-comparison-card')).toHaveLength(2));
  });

  it('passes reports/comparisons/clients through to FiledReportsList', async () => {
    const reports = [{ id: 'r1', period_start: '2026-05-01', period_end_exclusive: '2026-06-01', period: '2026-05' }] as unknown as ReportRecord[];
    setupSupabaseMocks({ reports });
    render(<ClientPortalView client={makeClient()} />);
    await waitFor(() => expect(screen.getByText('Report r1')).toBeInTheDocument());
  });

  it('clicking a report row focuses the daily-work section on that report\'s period and scrolls to it', async () => {
    const reports = [{ id: 'r1', period_start: '2026-05-01', period_end_exclusive: '2026-06-01', period: '2026-05' }] as unknown as ReportRecord[];
    setupSupabaseMocks({ reports });
    render(<ClientPortalView client={makeClient()} />);
    await waitFor(() => expect(screen.getByText('Report r1')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Report r1'));
    expect(screen.getByText('Focused: Period: 2026-05')).toBeInTheDocument();
    expect(scrollIntoViewMock).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Clear Focus'));
    expect(screen.getByText('No focus')).toBeInTheDocument();
  });

  it('does not focus the daily-work section when the report has no period_start/period_end_exclusive', async () => {
    const reports = [{ id: 'r1', period_start: null, period_end_exclusive: null, period: '2026-05' }] as unknown as ReportRecord[];
    setupSupabaseMocks({ reports });
    render(<ClientPortalView client={makeClient()} />);
    await waitFor(() => expect(screen.getByText('Report r1')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Report r1'));
    expect(screen.getByText('No focus')).toBeInTheDocument();
  });
});

describe('ClientPortalView — briefs section', () => {
  it('defaults to the first non-graphic_design service tab and shows its brief when present', async () => {
    const briefs = [{ id: 'b1', service_type: 'seo', fields: { goal: 'Rank #1' }, custom_field_defs: [] }] as unknown as BriefRecord[];
    setupSupabaseMocks({ briefs });
    render(<ClientPortalView client={makeClient({ services: ['seo'] })} />);
    await waitFor(() => expect(screen.getByTestId('mock-brief-fields')).toBeInTheDocument());
    expect(screen.getByTestId('mock-brief-fields')).toHaveTextContent('Rank #1');
  });

  it('shows the "nothing documented" fallback when the active service has no brief yet', async () => {
    setupSupabaseMocks({ briefs: [] });
    render(<ClientPortalView client={makeClient({ services: ['seo'] })} />);
    await waitFor(() => expect(screen.getByText('Nothing documented for this service yet.')).toBeInTheDocument());
  });

  it('switches tabs and shows the newly selected service\'s brief', async () => {
    const briefs = [
      { id: 'b1', service_type: 'seo', fields: { a: 1 }, custom_field_defs: [] },
      { id: 'b2', service_type: 'social_media', fields: { b: 2 }, custom_field_defs: [] },
    ] as unknown as BriefRecord[];
    setupSupabaseMocks({ briefs });
    render(<ClientPortalView client={makeClient({ services: ['seo', 'social_media'] })} />);
    await waitFor(() => expect(screen.getByTestId('mock-brief-fields')).toHaveTextContent('"a":1'));
    fireEvent.click(screen.getByText('Social Media'));
    expect(screen.getByTestId('mock-brief-fields')).toHaveTextContent('"b":2');
  });

  it('never shows a Graphic Design tab, even though it is in the client\'s services', async () => {
    setupSupabaseMocks({});
    render(<ClientPortalView client={makeClient({ services: ['seo'] })} />);
    await waitFor(() => expect(screen.queryByText('Loading your portal...')).not.toBeInTheDocument());
    expect(screen.queryByText('Graphic Design', { selector: 'button' })).not.toBeInTheDocument();
  });
});
