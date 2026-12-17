// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ReportDraftWorkspace } from './ReportDraftWorkspace';
import type { UserRecord, ClientRecord, DailyLogRecord, ReportRecord, ReportContentVersionRecord, ReportSourceItemRecord } from '../../types/database';

// New test file: ReportDraftWorkspace.tsx (1715 lines), embedded (mocked) inside ReportsHub.tsx's
// own test file, is the single-page "Setup → Sources → Draft → Save/Export" editor for a client or
// employee report. It talks to Supabase directly (supabaseRaw.rpc/.from), so this batch mocks
// '../../lib/supabase' (same pattern as src/lib/taskOperations.network.test.ts, reusing
// testUtils/fakeSupabaseClient) and exercises the component's OWN real, unmocked logic: the
// new-draft "Pull sources again" -> compose draft text -> "Save draft" flow (create_report_draft_v2),
// opening an already-saved report (loads its versions/sources/suggestion), "Save version"
// (save_report_version_v2), and the Clear-AI-text/Undo one-step-undo pair. Group similar
// entries/AI Summary/Insert image/Archive/Restore/Delete/Approve/PDF+HTML export are left for a
// later batch — this one establishes the Supabase-mocking scaffolding and covers the core
// pull-sources/save/open/edit loop every other action builds on.

const fromMock = vi.fn();
const rpcMock = vi.fn();
const storageFromMock = vi.fn();

vi.mock('../../lib/supabase', () => ({
  supabaseRaw: { from: (...a: unknown[]) => fromMock(...a), rpc: (...a: unknown[]) => rpcMock(...a), storage: { from: (...a: unknown[]) => storageFromMock(...a) } },
  supabase: { from: (...a: unknown[]) => fromMock(...a), rpc: (...a: unknown[]) => rpcMock(...a), storage: { from: (...a: unknown[]) => storageFromMock(...a) } },
  buildReportImageStoragePath: (reportId: string, imageId: string, filename: string) => `${reportId}/${imageId}-${filename}`,
}));

function ok<T>(data: T) {
  return { data, error: null };
}
function err(message: string) {
  return { data: null, error: { message } };
}

function fakeFromChain(result: { data: unknown; error: unknown }) {
  const chain: any = {};
  ['select', 'eq', 'order', 'limit'].forEach((method) => {
    chain[method] = vi.fn(() => chain);
  });
  chain.then = (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject);
  return chain;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    email: 'sara@agency.com',
    role: 'am_agent',
    team: 'Account Management',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Natural Glow', status: 'active', ...overrides } as ClientRecord;
}

function dailyLog(overrides: Partial<DailyLogRecord> = {}): DailyLogRecord {
  return {
    id: 'log1',
    user_id: 'u1',
    client_id: 'c1',
    date: '2026-12-10',
    summary_text: 'Posted content for the client',
    linked_task_ids: [],
    created_at: '2026-12-10T10:00:00Z',
    ...overrides,
  } as DailyLogRecord;
}

function report(overrides: Partial<ReportRecord> = {}): ReportRecord {
  return {
    id: 'rep1',
    type: 'client',
    period: '2026-12-01_2026-12-10',
    generated_by: 'u1',
    scope_type: 'client',
    client_id: 'c1',
    status: 'draft',
    current_version_id: 'v1',
    source_hash: 'hash-1',
    updated_at: '2026-12-10T12:00:00Z',
    created_at: '2026-12-10T12:00:00Z',
    ...overrides,
  } as ReportRecord;
}

function version(overrides: Partial<ReportContentVersionRecord> = {}): ReportContentVersionRecord {
  return {
    id: 'v1',
    report_id: 'rep1',
    version_no: 1,
    content_text: 'Saved report content',
    source_hash: 'hash-1',
    origin: 'generated',
    created_by: 'u1',
    created_at: '2026-12-10T12:00:00Z',
    ...overrides,
  } as ReportContentVersionRecord;
}

function sourceItem(overrides: Partial<ReportSourceItemRecord> = {}): ReportSourceItemRecord {
  return {
    id: 's1',
    report_id: 'rep1',
    source_kind: 'daily_log',
    source_id: 'log1',
    source_date: '2026-12-10',
    user_id: 'u1',
    client_id: 'c1',
    snapshot: { summary_text: 'Posted content for the client' },
    ...overrides,
  } as ReportSourceItemRecord;
}

function manifestOf(logs: DailyLogRecord[] = [dailyLog()]) {
  return {
    source_hash: 'fresh-hash',
    source_count: logs.length,
    sources: logs.map((log) => ({
      source_kind: 'daily_log' as const,
      source_id: log.id,
      source_date: log.date,
      user_id: log.user_id,
      client_id: log.client_id,
      snapshot: { summary_text: log.summary_text, linked_task_ids: log.linked_task_ids || [] },
    })),
  };
}

function baseProps(overrides: Partial<ComponentProps<typeof ReportDraftWorkspace>> = {}) {
  return {
    currentUser: user({ id: 'u1', role: 'executive' }),
    users: [user({ id: 'u1', role: 'executive' })],
    clients: [client()],
    employees: [],
    assignments: [],
    reports: [] as ReportRecord[],
    dailyLogs: [dailyLog()],
    extraNotes: [],
    tasks: [],
    taskAssignees: [],
    onReportChanged: vi.fn(),
    onReportDeleted: vi.fn(),
    scopeKind: 'client' as const,
    onScopeKindChange: vi.fn(),
    clientId: 'c1',
    onClientIdChange: vi.fn(),
    subjectUserId: '',
    onSubjectUserIdChange: vi.fn(),
    employeeScopeMode: '' as const,
    onEmployeeScopeModeChange: vi.fn(),
    selectedClientIds: [],
    onSelectedClientIdsChange: vi.fn(),
    clientServiceFilter: null,
    periodStart: '2026-12-01',
    onPeriodStartChange: vi.fn(),
    periodEnd: '2026-12-10',
    onPeriodEndChange: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  fromMock.mockReset();
  rpcMock.mockReset();
  storageFromMock.mockReset();
  // jsdom has no scrollIntoView implementation; the openReportId effect calls it unconditionally.
  Element.prototype.scrollIntoView = vi.fn();
  // Safe fallback for any supabaseRaw.from(...) call a test doesn't explicitly queue a result for
  // (e.g. the report-details effect firing for a report just created by "Save draft", which this
  // batch doesn't assert on) — without this, an unqueued call returns `undefined` and crashes with
  // "Cannot read properties of undefined (reading 'select')" as an unhandled rejection that can
  // leak into the next test.
  fromMock.mockReturnValue(fakeFromChain(ok([])));
});

describe('ReportDraftWorkspace — new draft: pull sources, compose, save', () => {
  it('pulls a fresh manifest and composes the draft text with a real work-log section, then enables "Save draft"', async () => {
    rpcMock.mockResolvedValueOnce(ok(manifestOf([dailyLog({ summary_text: 'Posted 3 new designs' })])));
    render(<ReportDraftWorkspace {...baseProps()} />);

    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('preview_report_sources_v2', expect.objectContaining({ p_scope_type: 'client', p_client_id: 'c1' })));

    await waitFor(() => expect(screen.getByText(/Preview built from 1 authorized/)).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toContain('Posted 3 new designs');
    expect(screen.getByText('Save draft')).not.toBeDisabled();
  });

  it('shows a clear message and keeps "Save draft" disabled when the server rejects the preview request', async () => {
    rpcMock.mockResolvedValueOnce(err('not authorized'));
    render(<ReportDraftWorkspace {...baseProps()} />);

    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(screen.getByText(/Unable to build the server-authorized source preview/)).toBeInTheDocument());
    expect(screen.getByText('Save draft')).toBeDisabled();
  });

  it('"Save draft" calls create_report_draft_v2 with the pulled source hash and reports success', async () => {
    rpcMock.mockResolvedValueOnce(ok(manifestOf()));
    const onReportChanged = vi.fn();
    render(<ReportDraftWorkspace {...baseProps({ onReportChanged })} />);

    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(screen.getByText('Save draft')).not.toBeDisabled());

    rpcMock.mockResolvedValueOnce(ok(report()));
    fireEvent.click(screen.getByText('Save draft'));

    await waitFor(() => expect(onReportChanged).toHaveBeenCalledWith(expect.objectContaining({ id: 'rep1' })));
    expect(rpcMock).toHaveBeenLastCalledWith('create_report_draft_v2', expect.objectContaining({ p_expected_source_hash: 'fresh-hash', p_client_id: 'c1' }));
    await waitFor(() => expect(screen.getByText('Draft saved with an immutable source snapshot.')).toBeInTheDocument());
  });

  it('surfaces the server\'s own error message when saving the new draft fails', async () => {
    rpcMock.mockResolvedValueOnce(ok(manifestOf()));
    render(<ReportDraftWorkspace {...baseProps()} />);

    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(screen.getByText('Save draft')).not.toBeDisabled());

    rpcMock.mockRejectedValueOnce({ message: 'Invalid service filter.' });
    fireEvent.click(screen.getByText('Save draft'));

    await waitFor(() => expect(screen.getByText('Unable to save the draft: Invalid service filter.')).toBeInTheDocument());
  });
});

describe('ReportDraftWorkspace — opening a saved report', () => {
  function mockReportDetailFetches(opts: { versions?: ReportContentVersionRecord[]; sources?: ReportSourceItemRecord[] } = {}) {
    const versions = opts.versions ?? [version()];
    const sources = opts.sources ?? [sourceItem()];
    fromMock
      .mockReturnValueOnce(fakeFromChain(ok(versions)))
      .mockReturnValueOnce(fakeFromChain(ok(sources)))
      .mockReturnValueOnce(fakeFromChain(ok([])));
  }

  it('loads the saved version\'s text, version history count, and source ledger count for an openReportId', async () => {
    mockReportDetailFetches();
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);

    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());
    expect(screen.getByText('Version history (1)')).toBeInTheDocument();
    expect(screen.getByText('Saved source ledger (1)')).toBeInTheDocument();
  });

  it('calls onOpenReportHandled once the report is opened', async () => {
    mockReportDetailFetches();
    const onOpenReportHandled = vi.fn();
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled })} />);
    await waitFor(() => expect(onOpenReportHandled).toHaveBeenCalled());
  });

  it('shows a details error banner when the version/source/suggestion fetches fail', async () => {
    fromMock
      .mockReturnValueOnce(fakeFromChain(err('db down')))
      .mockReturnValueOnce(fakeFromChain(ok([])))
      .mockReturnValueOnce(fakeFromChain(ok([])));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByText(/Unable to load this report's saved content/)).toBeInTheDocument());
  });

  describe('once open', () => {
    beforeEach(() => mockReportDetailFetches());

    it('"Save version" calls save_report_version_v2 with the expected prior version id and appends the new version to history', async () => {
      const onReportChanged = vi.fn();
      render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onReportChanged })} />);
      await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

      fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'Edited report content' } });
      rpcMock.mockResolvedValueOnce(ok(version({ id: 'v2', version_no: 2, content_text: 'Edited report content' })));
      fireEvent.click(screen.getByText('Save version'));

      await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('save_report_version_v2', expect.objectContaining({ p_report_id: 'rep1', p_content_text: 'Edited report content', p_expected_version_id: 'v1' })));
      await waitFor(() => expect(screen.getByText('Version 2 saved.')).toBeInTheDocument());
      expect(onReportChanged).toHaveBeenCalledWith(expect.objectContaining({ current_version_id: 'v2' }));
      expect(screen.getByText('Version history (2)')).toBeInTheDocument();
    });

    it('shows a failure message and leaves the editor text untouched when saving the version fails', async () => {
      render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
      await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

      fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'Edited report content' } });
      rpcMock.mockResolvedValueOnce(err('conflict'));
      fireEvent.click(screen.getByText('Save version'));

      await waitFor(() => expect(screen.getByText('Unable to save this version. Your current editor text has not been cleared.')).toBeInTheDocument());
      expect(screen.getByDisplayValue('Edited report content')).toBeInTheDocument();
    });

    it('"Clear AI text" reverts to the last saved version, and "Undo" restores the pre-clear text', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
      await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

      fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'An unsaved edit' } });
      fireEvent.click(screen.getByText('✕ Clear AI text'));
      expect(window.confirm).toHaveBeenCalled();
      expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument();

      fireEvent.click(screen.getByText('↶ Undo'));
      expect(screen.getByDisplayValue('An unsaved edit')).toBeInTheDocument();
    });

    it('"Clear AI text" does nothing when the confirm dialog is dismissed', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
      await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

      fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'An unsaved edit' } });
      fireEvent.click(screen.getByText('✕ Clear AI text'));
      expect(screen.getByDisplayValue('An unsaved edit')).toBeInTheDocument();
    });

    it('asks to confirm discarding unsaved changes before switching to a different openReportId', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      const { rerender } = render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
      await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());
      fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'An unsaved edit' } });

      const secondReport = report({ id: 'rep2' });
      rerender(<ReportDraftWorkspace {...baseProps({ reports: [report(), secondReport], openReportId: 'rep2', onOpenReportHandled: vi.fn() })} />);
      await waitFor(() => expect(window.confirm).toHaveBeenCalledWith('Discard unsaved editor changes and open the filed report?'));
      // Dismissed -> stays on the original report's unsaved text, not switched to rep2.
      expect(screen.getByDisplayValue('An unsaved edit')).toBeInTheDocument();
    });
  });
});
