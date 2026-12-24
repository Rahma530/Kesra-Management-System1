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

// Insert-image and HTML-export batch: real upload/insert goes through supabase.storage/.from
// (already mocked above via storageFromMock/fromMock); the HTML export itself is pure rendering
// of already-saved text (no AI call — see exportHtml's own comment in the source file), so its
// two collaborators are mocked the same partial-mock pattern used for ComparisonCard/
// UnifiedReportPanel's own tests — buildReportHtmlAuto/downloadHtmlReport/resolveReportBrand are
// not this component's own logic, just rendering collaborators.
const buildReportHtmlAutoMock = vi.fn().mockResolvedValue('<html>fake report</html>');
const downloadHtmlReportMock = vi.fn();
vi.mock('../../lib/reportHtmlExport', async (importOriginal) => {
  // Partial mock (same pattern as ComparisonCard.test.tsx's downloadReportPdf mock): keeps
  // parseWorkLogEntries real, since ReportContentPreview.tsx (the "Live preview" panel rendered
  // below the draft textarea) calls it on every render — only buildReportHtmlAuto/
  // downloadHtmlReport themselves (pure rendering collaborators, not this component's own logic)
  // are replaced.
  const actual = await importOriginal<typeof import('../../lib/reportHtmlExport')>();
  return {
    ...actual,
    buildReportHtmlAuto: (...a: unknown[]) => buildReportHtmlAutoMock(...a),
    downloadHtmlReport: (...a: unknown[]) => downloadHtmlReportMock(...a),
  };
});
vi.mock('../../lib/reportBranding', () => ({
  resolveReportBrand: () => ({ footerText: 'Kesra', palette: {} }),
}));

function ok<T>(data: T) {
  return { data, error: null };
}
function err(message: string) {
  return { data: null, error: { message } };
}

function fakeFromChain(result: { data: unknown; error: unknown }) {
  const chain: any = {};
  ['select', 'eq', 'in', 'order', 'limit', 'insert', 'update', 'delete', 'upsert'].forEach((method) => {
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

  // Regression test for the 2026-12-24 owner-reported bug: every AM saw "0 visible work logs"
  // (and the composed draft read "No eligible work records were found for this period.") the
  // moment ReportsHub.tsx's default "All Services" multi-select filter was active — the server
  // RPC's own matching was correct, but this component's separate client-side preview counter
  // compared a single work-log author bucket against the whole comma-joined filter string with
  // `===`, which can never match once more than one bucket is selected (the default state).
  it('counts a matching work log under a multi-bucket "All Services" filter instead of showing zero', async () => {
    rpcMock.mockResolvedValueOnce(ok(manifestOf([dailyLog({ summary_text: 'Ran paid campaigns' })])));
    render(<ReportDraftWorkspace {...baseProps({
      users: [user({ id: 'u1', role: 'media_buying_agent' })],
      dailyLogs: [dailyLog({ user_id: 'u1' })],
      clientServiceFilter: 'media_buying,social_media,seo,interface,creation,other',
    })} />);

    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(screen.getByText(/Preview built from 1 authorized/)).toBeInTheDocument());
    expect(screen.getByText(/1 visible work logs/)).toBeInTheDocument();
  });

  // Regression test for the 2026-12-24 owner-reported bug ("Tuwaiq Stars and several other
  // clients: any work log someone attached a link/photo to doesn't show up in the report"):
  // daily_log_attachments (a file attached DIRECTLY to a daily log, independent of any linked
  // task) was never resolved anywhere in this pipeline — only task_attachments via linked_task_ids
  // was. A log with no typed summary_text and only a direct attachment rendered a blank line,
  // which the PDF/HTML export then silently drops entirely — so the whole entry vanished from the
  // report, not just its attachment.
  it('still renders a work-log line (with its signed attachment link) for a log whose only evidence is a direct daily-log attachment, no typed text', async () => {
    fromMock.mockReturnValueOnce(fakeFromChain(ok([{
      id: 'att1', daily_log_id: 'log1', storage_path: 'log1/photo.png', filename: 'photo.png',
      file_size: 100, mime_type: 'image/png', uploaded_by: 'u1', uploaded_at: '2026-12-10T10:00:00Z',
    }])));
    storageFromMock.mockReturnValue({
      createSignedUrls: vi.fn().mockResolvedValue({
        data: [{ signedUrl: 'https://signed.example.com/daily-log-attachments/log1/photo.png' }],
        error: null,
      }),
    });
    rpcMock.mockResolvedValueOnce(ok(manifestOf([dailyLog({ summary_text: '' })])));
    render(<ReportDraftWorkspace {...baseProps()} />);

    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(screen.getByText(/Preview built from 1 authorized/)).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toContain('مرفق');
    expect(textarea.value).toContain('https://signed.example.com/daily-log-attachments/log1/photo.png');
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

// Second batch: Group similar entries / AI Summary / Revert to original sources / Approve /
// Archive / Restore / Delete — the remaining actions on an already-open report. Insert image and
// the PDF/HTML export buttons are left for a later batch.
function mockReportDetailFetches(opts: { versions?: ReportContentVersionRecord[]; sources?: ReportSourceItemRecord[] } = {}) {
  const versions = opts.versions ?? [version()];
  const sources = opts.sources ?? [sourceItem()];
  fromMock
    .mockReturnValueOnce(fakeFromChain(ok(versions)))
    .mockReturnValueOnce(fakeFromChain(ok(sources)))
    .mockReturnValueOnce(fakeFromChain(ok([])));
}

describe('ReportDraftWorkspace — Group similar entries', () => {
  beforeEach(() => mockReportDetailFetches());

  it('merges genuinely repeated lines, rebuilds the draft with the verified groups, and reports the merge count', async () => {
    const onGroupWorkItems = vi.fn().mockResolvedValue({
      ok: true,
      result: { groups: [{ ids: ['log1'], text: 'Posted 3 times this week' }] },
    });
    rpcMock.mockResolvedValueOnce(ok(manifestOf([dailyLog({ summary_text: 'Posted content for the client' })])));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGroupWorkItems })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Group similar entries'));
    await waitFor(() => expect(onGroupWorkItems).toHaveBeenCalledWith([expect.objectContaining({ id: 'log1', text: 'Posted content for the client' })]));
    await waitFor(() => expect(screen.getByText(/No confidently repeated work was found to merge/)).toBeInTheDocument());
  });

  it('reports a merge count when 2+ logs are actually merged into one group', async () => {
    const onGroupWorkItems = vi.fn().mockResolvedValue({
      ok: true,
      result: { groups: [{ ids: ['log1', 'log2'], text: 'Posted twice this week' }] },
    });
    rpcMock.mockResolvedValueOnce(ok(manifestOf([
      dailyLog({ id: 'log1', summary_text: 'Posted once' }),
      dailyLog({ id: 'log2', summary_text: 'Posted twice' }),
    ])));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGroupWorkItems })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Group similar entries'));
    await waitFor(() => expect(screen.getByText(/1 group\(s\) of genuinely repeated work were merged/)).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toContain('Posted twice this week');
  });

  it('shows the server\'s own message when grouping is rejected', async () => {
    const onGroupWorkItems = vi.fn().mockResolvedValue({ ok: false, message: 'Grouping is temporarily unavailable.' });
    rpcMock.mockResolvedValueOnce(ok(manifestOf()));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGroupWorkItems })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Group similar entries'));
    await waitFor(() => expect(screen.getByText('Grouping is temporarily unavailable.')).toBeInTheDocument());
  });

  it('asks to confirm before replacing unsaved changes, and does nothing when dismissed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onGroupWorkItems = vi.fn();
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGroupWorkItems })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'An unsaved edit' } });
    fireEvent.click(screen.getByText('Group similar entries'));
    expect(window.confirm).toHaveBeenCalled();
    expect(onGroupWorkItems).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('An unsaved edit')).toBeInTheDocument();
  });
});

describe('ReportDraftWorkspace — AI Summary (onGenerateStructuredReport)', () => {
  beforeEach(() => mockReportDetailFetches());

  const structuredResult = {
    subtitle: 'December summary',
    executive_summary: { paragraph: 'Great month overall.', kpis: [], caveat: '' },
    sections: [{ heading: 'Work logs', blocks: [{ title: '', body: ['Did the work'] }] }],
    work_by_date: [],
    upcoming_work: [],
  };

  it('restructures the current draft text and replaces it with the serialized structured result', async () => {
    const onGenerateStructuredReport = vi.fn().mockResolvedValue({ ok: true, result: structuredResult });
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGenerateStructuredReport })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('AI Summary'));
    await waitFor(() => expect(onGenerateStructuredReport).toHaveBeenCalledWith(expect.objectContaining({ client_name: 'Natural Glow' })));
    await waitFor(() => expect(screen.getByText(/AI Summary improved and restructured the current draft/)).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toContain('Great month overall.');
  });

  it('shows the server\'s own message when the structured report call fails, leaving the draft untouched', async () => {
    const onGenerateStructuredReport = vi.fn().mockResolvedValue({ ok: false, message: 'AI is overloaded right now.' });
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGenerateStructuredReport })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('AI Summary'));
    await waitFor(() => expect(screen.getByText('AI is overloaded right now.')).toBeInTheDocument());
    expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument();
  });

  it('refuses to call the AI with an empty draft', async () => {
    const onGenerateStructuredReport = vi.fn();
    // Override the describe-level beforeEach's already-queued default fetches (non-empty content)
    // with a fresh, empty-content set — fromMock.mockReset() clears that stale queue first so this
    // render's effect consumes THESE calls, not the describe-level default's.
    fromMock.mockReset();
    fromMock.mockReturnValue(fakeFromChain(ok([])));
    mockReportDetailFetches({ versions: [version({ content_text: '' })] });
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onGenerateStructuredReport })} />);
    await waitFor(() => expect(screen.queryByText('Loading saved report content…')).not.toBeInTheDocument());

    fireEvent.click(screen.getByText('AI Summary'));
    await waitFor(() => expect(screen.getByText('Nothing to summarize yet — pull sources into the draft first.')).toBeInTheDocument());
    expect(onGenerateStructuredReport).not.toHaveBeenCalled();
  });
});

describe('ReportDraftWorkspace — Revert to original sources', () => {
  beforeEach(() => mockReportDetailFetches());

  it('rebuilds the draft from a fresh manifest, discarding any grouping/rephrase, after confirming', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    rpcMock.mockResolvedValueOnce(ok(manifestOf([dailyLog({ summary_text: 'The real original wording' })])));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'A manual edit' } });
    fireEvent.click(screen.getByText('Revert to original sources'));
    await waitFor(() => expect(screen.getByText(/Draft text reverted to the original sources/)).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toContain('The real original wording');
  });

  it('does nothing when the confirm dialog is dismissed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'A manual edit' } });
    fireEvent.click(screen.getByText('Revert to original sources'));
    expect(rpcMock).not.toHaveBeenCalledWith('preview_report_sources_v2', expect.anything());
    expect(screen.getByDisplayValue('A manual edit')).toBeInTheDocument();
  });
});

describe('ReportDraftWorkspace — Approve final', () => {
  beforeEach(() => mockReportDetailFetches());

  it('refuses to approve when the editor text was never saved as a version', async () => {
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'Unsaved tweak' } });
    fireEvent.click(screen.getByText('Approve final'));
    await waitFor(() => expect(screen.getByText('Save the current text as a version before approving the report.')).toBeInTheDocument());
    expect(rpcMock).not.toHaveBeenCalledWith('approve_report_v2', expect.anything());
  });

  it('approves the report and reports success when the saved text matches the current version', async () => {
    const onReportChanged = vi.fn();
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onReportChanged })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    rpcMock.mockResolvedValueOnce(ok(report({ status: 'final' })));
    fireEvent.click(screen.getByText('Approve final'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('approve_report_v2', { p_report_id: 'rep1', p_expected_version_id: 'v1' }));
    await waitFor(() => expect(screen.getByText('Report approved and its current saved version marked final.')).toBeInTheDocument());
    expect(onReportChanged).toHaveBeenCalledWith(expect.objectContaining({ status: 'final' }));
  });

  it('shows a failure message when approval is rejected', async () => {
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    rpcMock.mockRejectedValueOnce(new Error('not authorized'));
    fireEvent.click(screen.getByText('Approve final'));
    await waitFor(() => expect(screen.getByText('Unable to approve this report within your authorized scope.')).toBeInTheDocument());
  });
});

describe('ReportDraftWorkspace — Archive / Restore / Delete', () => {
  it('archives the report after a reason is given, and reports success', async () => {
    mockReportDetailFetches();
    const onReportChanged = vi.fn();
    vi.spyOn(window, 'prompt').mockReturnValue('No longer needed');
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onReportChanged })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    rpcMock.mockResolvedValueOnce(ok(report({ archived_at: '2026-12-17T00:00:00Z' })));
    fireEvent.click(screen.getByText('Archive'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('archive_report_v2', expect.objectContaining({ p_report_id: 'rep1', p_reason: 'No longer needed', p_restore: false })));
    await waitFor(() => expect(screen.getByText('Report archived. Its versions and audit history were preserved.')).toBeInTheDocument());
    expect(onReportChanged).toHaveBeenCalledWith(expect.objectContaining({ archived_at: '2026-12-17T00:00:00Z' }));
  });

  it('does nothing when the archive reason prompt is left empty', async () => {
    mockReportDetailFetches();
    vi.spyOn(window, 'prompt').mockReturnValue('');
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Archive'));
    expect(rpcMock).not.toHaveBeenCalledWith('archive_report_v2', expect.anything());
  });

  it('restores an archived report', async () => {
    mockReportDetailFetches();
    const onReportChanged = vi.fn();
    const archivedReport = report({ archived_at: '2026-12-16T00:00:00Z' });
    render(<ReportDraftWorkspace {...baseProps({ reports: [archivedReport], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onReportChanged })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    rpcMock.mockResolvedValueOnce(ok(report({ archived_at: null })));
    fireEvent.click(screen.getByText('Restore'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('archive_report_v2', expect.objectContaining({ p_report_id: 'rep1', p_restore: true })));
    await waitFor(() => expect(screen.getByText('Report restored with its versions and audit history intact.')).toBeInTheDocument());
  });

  it('hides "Delete permanently" from a role that is not executive/head_of_technical, but shows it for an executive', async () => {
    mockReportDetailFetches();
    const archivedReport = report({ archived_at: '2026-12-16T00:00:00Z' });
    const { unmount } = render(<ReportDraftWorkspace {...baseProps({ currentUser: user({ id: 'u1', role: 'am_agent' }), reports: [archivedReport], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());
    expect(screen.queryByText('Delete permanently')).not.toBeInTheDocument();
    unmount();

    mockReportDetailFetches();
    render(<ReportDraftWorkspace {...baseProps({ currentUser: user({ id: 'u1', role: 'executive' }), reports: [archivedReport], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());
    expect(screen.getByText('Delete permanently')).toBeInTheDocument();
  });

  it('permanently deletes the report once a reason is given and the confirmation accepted', async () => {
    mockReportDetailFetches();
    const onReportDeleted = vi.fn();
    const archivedReport = report({ archived_at: '2026-12-16T00:00:00Z' });
    vi.spyOn(window, 'prompt').mockReturnValue('Client churned');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ReportDraftWorkspace {...baseProps({ currentUser: user({ id: 'u1', role: 'executive' }), reports: [archivedReport], openReportId: 'rep1', onOpenReportHandled: vi.fn(), onReportDeleted })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    rpcMock.mockResolvedValueOnce(ok(null));
    fireEvent.click(screen.getByText('Delete permanently'));
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('delete_report_permanently', expect.objectContaining({ p_report_id: 'rep1', p_reason: 'Client churned' })));
    await waitFor(() => expect(onReportDeleted).toHaveBeenCalledWith('rep1'));
  });
});

// Third (final) batch for this file: Insert image (real upload/insert/sign through the mocked
// supabase.storage/.from) and HTML export (buildReportHtmlAuto/downloadHtmlReport mocked — pure
// rendering collaborators, not this component's own logic). The PDF export button is currently
// hidden from the UI entirely (see exportPdf's own "hidden, not deleted" comment in the source
// file) so there is no button to drive it through — nothing to test here for it.
function fakeStorageBucket(opts: { uploadError?: { message: string } | null; insertError?: { message: string } | null; signedUrl?: string | null } = {}) {
  const upload = vi.fn().mockResolvedValue({ data: opts.uploadError ? null : { path: 'x' }, error: opts.uploadError ?? null });
  const remove = vi.fn().mockResolvedValue({ data: null, error: null });
  const createSignedUrl = vi.fn().mockResolvedValue({ data: opts.signedUrl === null ? null : { signedUrl: opts.signedUrl ?? 'https://signed.example.com/report-images/x.png' }, error: null });
  return { upload, remove, createSignedUrl };
}

describe('ReportDraftWorkspace — Insert image', () => {
  beforeEach(() => mockReportDetailFetches());

  function pngFile(name = 'photo.png', size = 1024) {
    const file = new File([new Uint8Array(size)], name, { type: 'image/png' });
    return file;
  }

  it('uploads the image, records it, signs a URL, and splices the link into the draft at the cursor', async () => {
    const bucket = fakeStorageBucket();
    storageFromMock.mockReturnValue(bucket);
    fromMock.mockReturnValueOnce(fakeFromChain(ok([{ id: 'img1' }])));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pngFile()] } });

    await waitFor(() => expect(bucket.upload).toHaveBeenCalled());
    await waitFor(() => expect(bucket.createSignedUrl).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText(/Image inserted/)).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toContain('https://signed.example.com/report-images/x.png');
  });

  it('rejects a disallowed file type before ever touching storage', async () => {
    const bucket = fakeStorageBucket();
    storageFromMock.mockReturnValue(bucket);
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = new File(['x'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [badFile] } });

    await waitFor(() => expect(screen.getByText('Only JPEG, PNG, GIF, WEBP, or SVG images can be inserted.')).toBeInTheDocument());
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it('rejects a file over the 50MB limit before touching storage', async () => {
    const bucket = fakeStorageBucket();
    storageFromMock.mockReturnValue(bucket);
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const bigFile = pngFile('huge.png', 1);
    Object.defineProperty(bigFile, 'size', { value: 52428800 + 1 });
    fireEvent.change(input, { target: { files: [bigFile] } });

    await waitFor(() => expect(screen.getByText('That image is larger than the 50MB limit.')).toBeInTheDocument());
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it('shows an error and never inserts a link when the storage upload itself fails', async () => {
    const bucket = fakeStorageBucket({ uploadError: { message: 'network error' } });
    storageFromMock.mockReturnValue(bucket);
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pngFile()] } });

    await waitFor(() => expect(screen.getByText('Unable to insert that image. Confirm the report-images migration is applied.')).toBeInTheDocument());
    const textarea = screen.getByPlaceholderText('Pull sources or select a saved report') as HTMLTextAreaElement;
    expect(textarea.value).toBe('Saved report content');
  });

  it('rolls back the uploaded file and shows an error when recording report_images fails', async () => {
    const bucket = fakeStorageBucket();
    storageFromMock.mockReturnValue(bucket);
    fromMock.mockReturnValueOnce(fakeFromChain(err('insert failed')));
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [pngFile()] } });

    await waitFor(() => expect(bucket.remove).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Unable to insert that image. Confirm the report-images migration is applied.')).toBeInTheDocument());
  });

  it('requires the report to already be saved before an image can be inserted', async () => {
    // This is a brand-new, never-opened draft (no openReportId), so none of the describe block's
    // own beforeEach's queued fromMock.mockReturnValueOnce(...) report-detail responses (versions/
    // sources/suggestion) are ever consumed by the normal "open an existing report" fetches here.
    // buildPreview's own attachment-link lookups (fetchTaskAttachmentLinks/
    // fetchDailyLogAttachmentLinks) would otherwise wrongly consume those leftover queued values
    // instead, so clear the queue and restore the safe empty-array fallback first.
    fromMock.mockReset();
    fromMock.mockReturnValue(fakeFromChain(ok([])));
    rpcMock.mockResolvedValueOnce(ok(manifestOf()));
    render(<ReportDraftWorkspace {...baseProps()} />);
    fireEvent.click(screen.getByText('Pull sources again'));
    await waitFor(() => expect(screen.getByText('Save draft')).not.toBeDisabled());
    // No selectedReport yet (new, unsaved draft) -> the Insert-image button/input isn't rendered at all.
    expect(document.querySelector('input[type="file"]')).not.toBeInTheDocument();
  });
});

describe('ReportDraftWorkspace — HTML export', () => {
  beforeEach(() => {
    mockReportDetailFetches();
    buildReportHtmlAutoMock.mockClear();
    downloadHtmlReportMock.mockClear();
  });

  it('refuses to export until the current text is saved as a version', async () => {
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.change(screen.getByDisplayValue('Saved report content'), { target: { value: 'An unsaved edit' } });
    fireEvent.click(screen.getByText('HTML'));
    await waitFor(() => expect(screen.getByText('Save the current text as a version before exporting the HTML report.')).toBeInTheDocument());
    expect(buildReportHtmlAutoMock).not.toHaveBeenCalled();
  });

  it('builds and downloads the branded HTML report from the saved version, with a subject-led filename', async () => {
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.click(screen.getByText('HTML'));
    await waitFor(() => expect(buildReportHtmlAutoMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Natural Glow',
      contentText: 'Saved report content',
      period: '2026-12-01_2026-12-10',
    })));
    await waitFor(() => expect(downloadHtmlReportMock).toHaveBeenCalledWith('<html>fake report</html>', 'Natural Glow-2026-12-01_2026-12-10.html'));
  });

  it('uses the client display-name override, when given, in both the exported title and the filename', async () => {
    render(<ReportDraftWorkspace {...baseProps({ reports: [report()], openReportId: 'rep1', onOpenReportHandled: vi.fn() })} />);
    await waitFor(() => expect(screen.getByDisplayValue('Saved report content')).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText(/Name in PDF\/HTML \(optional\)/), { target: { value: 'Glow Cosmetics EN' } });
    fireEvent.click(screen.getByText('HTML'));
    await waitFor(() => expect(buildReportHtmlAutoMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Glow Cosmetics EN' })));
    await waitFor(() => expect(downloadHtmlReportMock).toHaveBeenCalledWith('<html>fake report</html>', 'Glow Cosmetics EN-2026-12-01_2026-12-10.html'));
  });
});
