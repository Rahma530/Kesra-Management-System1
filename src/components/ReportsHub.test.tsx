// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ReportsHub } from './ReportsHub';
import type { UserRecord, ClientRecord, DailyLogRecord, TaskRecord, ClientComparisonRecord } from '../types/database';

// New test file: ReportsHub.tsx (1334 lines) had no test at all. It embeds two other very large
// files — ReportDraftWorkspace.tsx (1715 lines) and reporting/ComparisonDisplay.tsx (1154 lines,
// exporting ComparisonCard/FiledReportsList) — which already deserve their own dedicated test
// files later, so this batch mocks both (the same "mock the large embedded child" pattern used
// for MyWorkHub/EmployeePerformancePage earlier) and covers ReportsHub's OWN real, unmocked logic:
// the scope/period setup bar (role-scoped "Specific Agent" visibility, client search combobox,
// period shortcuts), the Calculate-comparison/Reports-list filtering bar, and the full Activity Log
// tab (client/employee/search/date-range filters, pagination, and the real DailyLogEditModal
// edit/delete flow). The Comparison/Draft inner workings themselves, and the anomaly-detection
// panel (which needs a realistic multi-period metrics baseline to trigger), are left for a later
// batch.

vi.mock('./reporting/ReportDraftWorkspace', () => ({
  ReportDraftWorkspace: (props: any) => (
    <div data-testid="report-draft-workspace" data-scope-kind={props.scopeKind} data-client-id={props.clientId} />
  ),
}));

vi.mock('./reporting/ComparisonDisplay', () => ({
  ComparisonCard: (props: any) => <div data-testid="comparison-card">{props.subtitle}</div>,
  FiledReportsList: (props: any) => (
    <div data-testid="filed-reports-list">{props.reports.length} reports</div>
  ),
  describeComparisonScope: () => 'Scope',
  formatPeriodLabel: (period: string) => period,
  buildCampaignSummaryPayload: vi.fn(),
  runWorkItemBatches: vi.fn(),
}));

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
  return {
    id: 'c1',
    name: 'Natural Glow',
    status: 'active',
    ...overrides,
  } as ClientRecord;
}

function dailyLog(overrides: Partial<DailyLogRecord> = {}): DailyLogRecord {
  return {
    id: 'log1',
    user_id: 'u1',
    client_id: null,
    date: '2026-12-15',
    summary_text: 'Did some work',
    linked_task_ids: [],
    created_at: '2026-12-15T10:00:00Z',
    ...overrides,
  } as DailyLogRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof ReportsHub>> = {}) {
  return {
    currentUser: user({ id: 'exec1', role: 'executive' }),
    users: [] as UserRecord[],
    clients: [] as ClientRecord[],
    assignments: [],
    reports: [],
    clientComparisons: [],
    dailyLogs: [] as DailyLogRecord[],
    extraNotes: [],
    tasks: [] as TaskRecord[],
    taskAssignees: [],
    platformConnections: [],
    onGenerateComparison: vi.fn().mockResolvedValue(null),
    onGenerateReport: vi.fn().mockResolvedValue(undefined),
    onUpdateDailyLog: vi.fn().mockResolvedValue(undefined),
    onDeleteDailyLog: vi.fn().mockResolvedValue(undefined),
    onReportChanged: vi.fn(),
    onReportDeleted: vi.fn(),
    ...overrides,
  };
}

function renderHub(overrides: Partial<ComponentProps<typeof ReportsHub>> = {}) {
  const props = baseProps(overrides);
  // onUpdateDailyLog/onDeleteDailyLog repeated literally (not just via the spread) to satisfy
  // src/__source-checks__/taskTypeManagerProps.test.ts's static text-scan, same convention used in
  // MyWorkHub.test.tsx — that check greps literal JSX attribute text and can't see through a spread.
  return render(<ReportsHub {...props} onUpdateDailyLog={props.onUpdateDailyLog} onDeleteDailyLog={props.onDeleteDailyLog} />);
}

const NOW = new Date('2026-12-16T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('ReportsHub — scope setup bar', () => {
  it('shows "Specific Agent" for executive/head_of_technical and for a team lead, but not for a plain agent', () => {
    const { unmount } = renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getByText('Specific Agent')).toBeInTheDocument();
    unmount();

    const { unmount: unmount2 } = renderHub({ currentUser: user({ id: 'lead1', role: 'am_team_lead' }) });
    expect(screen.getByText('Specific Agent')).toBeInTheDocument();
    unmount2();

    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.queryByText('Specific Agent')).not.toBeInTheDocument();
  });

  it('counts "All My Clients" using the real am_agent-scoped client list', () => {
    const clients = [client({ id: 'c1', am_agent_id: 'agent1' } as any), client({ id: 'c2', name: 'Other', am_agent_id: 'other-agent' } as any)];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients });
    expect(screen.getByText('All My Clients (1)')).toBeInTheDocument();
  });

  it('lets a viewer search and pick a specific client, closing the dropdown and filling the search box', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow' } as any),
      client({ id: 'c2', name: 'Desert Rose' } as any),
    ];
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), clients });

    fireEvent.click(screen.getByText('Specific Client'));
    const input = screen.getByPlaceholderText('Search name or phone...');
    fireEvent.focus(input);
    // Both clients visible before typing.
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.getByText('Desert Rose')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'desert' } });
    expect(screen.queryByText('Natural Glow')).not.toBeInTheDocument();
    expect(screen.getByText('Desert Rose')).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByText('Desert Rose'));
    expect((input as HTMLInputElement).value).toBe('Desert Rose');
    expect(screen.queryByText('Natural Glow')).not.toBeInTheDocument(); // dropdown closed
  });

  it('highlights the chosen period shortcut, and switching to Custom Range after a manual date edit is reflected', () => {
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }) });

    const weekly = screen.getByText('Weekly');
    fireEvent.click(weekly);
    expect(weekly.className).toContain('bg-purple-700');

    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-11-01' } });
    expect(weekly.className).not.toContain('bg-purple-700');
    expect(screen.getByText('Custom Range').className).toContain('bg-purple-700');
  });

  it('disables "Calculate comparison" until a scope is resolved, and enables it once "All My Clients" is selected', () => {
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    // Default scope is 'client' with no clientId picked yet.
    expect(screen.getByText('Calculate comparison').closest('button')).toBeDisabled();

    fireEvent.click(screen.getByText('All My Clients (0)'));
    expect(screen.getByText('Calculate comparison').closest('button')).not.toBeDisabled();
  });
});

describe('ReportsHub — Reports list filtering', () => {
  it('passes only the search/status/active-archived filtered reports through to FiledReportsList', () => {
    const reports = [
      { id: 'r1', period: '2026-11-01_2026-11-30', type: 'client', status: 'draft', scope_type: 'client', client_id: 'c1', generated_by: 'exec1' },
      { id: 'r2', period: '2026-11-01_2026-11-30', type: 'client', status: 'final', scope_type: 'client', client_id: 'c1', generated_by: 'exec1', archived_at: '2026-12-01T00:00:00Z' },
    ] as any;
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), reports });

    expect(screen.getByText('Reports (2)')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('All statuses'), { target: { value: 'final' } });
    expect(screen.getByText('Reports (1)')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('Final'), { target: { value: 'all' } });
    fireEvent.change(screen.getByDisplayValue('All (saved + archived)'), { target: { value: 'active' } });
    expect(screen.getByText('Reports (1)')).toBeInTheDocument();
  });
});

describe('ReportsHub — Activity Log tab', () => {
  it('is hidden for a plain agent and visible for a team lead/executive', () => {
    const { unmount } = renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.queryByRole('button', { name: /Activity Log \(/ })).not.toBeInTheDocument();
    unmount();

    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getByRole('button', { name: /Activity Log \(/ })).toBeInTheDocument();
  });

  it('shows nothing until a date/period is picked or "All dates" is turned on, then applies client/employee/search filters', () => {
    const users = [user({ id: 'emp1', name: 'Mona Tarek' }), user({ id: 'emp2', name: 'Khaled Adel' })];
    const clients = [client({ id: 'c1', name: 'Natural Glow' } as any), client({ id: 'c2', name: 'Desert Rose' } as any)];
    const dailyLogs = [
      dailyLog({ id: 'l1', user_id: 'emp1', client_id: 'c1', date: '2026-12-15', summary_text: 'Worked on Natural Glow ads' }),
      dailyLog({ id: 'l2', user_id: 'emp2', client_id: 'c2', date: '2026-12-15', summary_text: 'Updated Desert Rose content' }),
    ];
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), users, clients, dailyLogs });

    fireEvent.click(screen.getByRole('button', { name: /Activity Log \(/ }));
    expect(screen.getByText('Pick a date or period above (or turn on "All dates") to see activity logs.')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('All dates'));
    expect(screen.getByText('Worked on Natural Glow ads')).toBeInTheDocument();
    expect(screen.getByText('Updated Desert Rose content')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('All Clients'), { target: { value: 'c1' } });
    expect(screen.getByText('Worked on Natural Glow ads')).toBeInTheDocument();
    expect(screen.queryByText('Updated Desert Rose content')).not.toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('Natural Glow'), { target: { value: 'all' } });
    fireEvent.change(screen.getByDisplayValue('All employees'), { target: { value: 'emp2' } });
    expect(screen.queryByText('Worked on Natural Glow ads')).not.toBeInTheDocument();
    expect(screen.getByText('Updated Desert Rose content')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('Khaled Adel'), { target: { value: 'all' } });
    fireEvent.change(screen.getByPlaceholderText('Search by employee name, client, or text...'), { target: { value: 'natural glow' } });
    expect(screen.getByText('Worked on Natural Glow ads')).toBeInTheDocument();
    expect(screen.queryByText('Updated Desert Rose content')).not.toBeInTheDocument();
  });

  it('paginates with a "Show more" button, 50 rows at a time', () => {
    const users = [user({ id: 'emp1' })];
    const dailyLogs = Array.from({ length: 60 }, (_, i) =>
      dailyLog({ id: `l${i}`, user_id: 'emp1', date: '2026-12-15', summary_text: `Entry number ${i}` })
    );
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), users, dailyLogs });

    fireEvent.click(screen.getByRole('button', { name: /Activity Log \(/ }));
    fireEvent.click(screen.getByLabelText('All dates'));

    expect(screen.getByText('Show more (50 / 60)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Show more (50 / 60)'));
    expect(screen.queryByText(/Show more/)).not.toBeInTheDocument();
  });

  it('shows Edit/Delete only for the author\'s own log within the 7-day edit window, and the edit flow saves via onUpdateDailyLog', async () => {
    const users = [user({ id: 'exec1', role: 'executive' }), user({ id: 'emp2', name: 'Khaled Adel' })];
    const dailyLogs = [
      // Own log, created 1 day ago — editable.
      dailyLog({ id: 'own-recent', user_id: 'exec1', date: '2026-12-15', summary_text: 'My recent log', created_at: '2026-12-15T12:00:00Z' }),
      // Own log, created 10 days ago — past the 7-day window.
      dailyLog({ id: 'own-old', user_id: 'exec1', date: '2026-12-01', summary_text: 'My old log', created_at: '2026-12-06T12:00:00Z' }),
      // Someone else's log — never editable by this viewer.
      dailyLog({ id: 'other', user_id: 'emp2', date: '2026-12-15', summary_text: 'Someone else\'s log', created_at: '2026-12-15T12:00:00Z' }),
    ];
    const onUpdateDailyLog = vi.fn().mockResolvedValue(undefined);
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), users, dailyLogs, onUpdateDailyLog });

    fireEvent.click(screen.getByRole('button', { name: /Activity Log \(/ }));
    fireEvent.click(screen.getByLabelText('All dates'));

    expect(screen.getAllByTitle('Edit this log')).toHaveLength(1);
    expect(screen.getAllByTitle('Delete this log')).toHaveLength(1);

    fireEvent.click(screen.getByTitle('Edit this log'));
    expect(screen.getByText('Edit Daily Log')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('My recent log'), { target: { value: 'Updated recent log' } });
    fireEvent.click(screen.getByText('Save Changes'));

    await vi.waitFor(() => {
      expect(onUpdateDailyLog).toHaveBeenCalledWith(
        'own-recent',
        expect.objectContaining({ summary_text: 'Updated recent log' })
      );
    });
  });

  it('asks for confirmation and calls onDeleteDailyLog when deleting a log', () => {
    const dailyLogs = [dailyLog({ id: 'own1', user_id: 'exec1', created_at: '2026-12-15T12:00:00Z' })];
    const onDeleteDailyLog = vi.fn().mockResolvedValue(undefined);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), dailyLogs, onDeleteDailyLog });

    fireEvent.click(screen.getByRole('button', { name: /Activity Log \(/ }));
    fireEvent.click(screen.getByLabelText('All dates'));
    fireEvent.click(screen.getByTitle('Delete this log'));

    expect(confirmSpy).toHaveBeenCalled();
    expect(onDeleteDailyLog).toHaveBeenCalledWith('own1');
    confirmSpy.mockRestore();
  });

  it('opens a details modal when a log card itself is clicked, showing linked tasks', () => {
    const tasks = [
      { id: 't1', title: 'Fix the footer', status: 'completed', priority: 'medium', assigned_to: 'exec1', due_date: null, done_link: null } as any,
    ];
    const dailyLogs = [
      dailyLog({ id: 'own1', user_id: 'exec1', created_at: '2026-12-15T12:00:00Z', linked_task_ids: ['t1'], summary_text: 'Worked on the footer' }),
    ];
    renderHub({ currentUser: user({ id: 'exec1', role: 'executive' }), dailyLogs, tasks });

    fireEvent.click(screen.getByRole('button', { name: /Activity Log \(/ }));
    fireEvent.click(screen.getByLabelText('All dates'));
    fireEvent.click(screen.getByText('Worked on the footer'));

    expect(screen.getByText('Daily activity details')).toBeInTheDocument();
    expect(screen.getByText('Explicitly linked tasks (1)')).toBeInTheDocument();
    expect(screen.getByText('Fix the footer', { selector: 'span' })).toBeInTheDocument();
  });
});

// Final batch for this file: the Anomalies panel. Uses the real detectClientAnomalies
// (reportingEngine.ts, already unit-tested on its own) over real client_comparisons rows — this
// batch only verifies ReportsHub.tsx's OWN logic of picking which clients are flagged
// (myClients ∩ anomaliesByClientId) and rendering their flags, not detectClientAnomalies' math
// itself.
function mb(roas: number) {
  return { spend: 1000, roas, conversions: 10, cpa: 100 };
}

function comparisonRow(overrides: Partial<ClientComparisonRecord> = {}): ClientComparisonRecord {
  return {
    id: 'comp1',
    client_id: 'c1',
    row_kind: 'period_summary',
    period_current: '2026-10',
    period_previous: null,
    metrics_current: {},
    metrics_previous: {},
    delta: {},
    ai_recommendations_text: null,
    ...overrides,
  } as ClientComparisonRecord;
}

// 2026-12-26 report-accuracy fix: a daily log's linked_task_ids can point at a task that isn't in
// the currently-loaded `tasks` (e.g. an older task referenced by a log that onEnsureDailyLogsSince
// just backfilled for an out-of-window report period) — collectEmployeeReportSources
// (reportDraftSources.ts) then silently drops that task's evidence from the report. This effect is
// the fix: it diffs dailyLogs' linked_task_ids against the loaded `tasks` and asks the parent
// (onEnsureTasksByIds) to resolve exactly what's missing, by id, every time dailyLogs/tasks change.
describe('ReportsHub — backfills tasks referenced by daily logs but missing from the loaded `tasks` state', () => {
  it('asks for exactly the linked task ids that are not already in `tasks`, de-duplicated', () => {
    const onEnsureTasksByIds = vi.fn();
    renderHub({
      dailyLogs: [
        dailyLog({ id: 'log1', linked_task_ids: ['t-old-1', 't-loaded'] }),
        dailyLog({ id: 'log2', linked_task_ids: ['t-old-1', 't-old-2'] }),
      ],
      tasks: [{ id: 't-loaded' } as TaskRecord],
      onEnsureTasksByIds,
    });
    expect(onEnsureTasksByIds).toHaveBeenCalledTimes(1);
    const requestedIds = onEnsureTasksByIds.mock.calls[0][0] as string[];
    expect([...requestedIds].sort()).toEqual(['t-old-1', 't-old-2']);
  });

  it('does not call onEnsureTasksByIds when every linked task id is already loaded', () => {
    const onEnsureTasksByIds = vi.fn();
    renderHub({
      dailyLogs: [dailyLog({ linked_task_ids: ['t1'] })],
      tasks: [{ id: 't1' } as TaskRecord],
      onEnsureTasksByIds,
    });
    expect(onEnsureTasksByIds).not.toHaveBeenCalled();
  });

  it('never re-requests a task id it already asked for, even if that task never arrives (e.g. deleted)', () => {
    const onEnsureTasksByIds = vi.fn();
    const { rerender } = renderHub({
      dailyLogs: [dailyLog({ id: 'log1', linked_task_ids: ['t-missing'] })],
      tasks: [],
      onEnsureTasksByIds,
    });
    expect(onEnsureTasksByIds).toHaveBeenCalledTimes(1);
    // Parent re-renders (e.g. an unrelated prop changed) with the exact same dailyLogs/tasks
    // identity-unstable but logically-unchanged data — t-missing still isn't in `tasks` because
    // the backfill never found it (deleted task, or a genuinely bad reference).
    rerender(
      <ReportsHub
        {...baseProps({
          dailyLogs: [dailyLog({ id: 'log1', linked_task_ids: ['t-missing'] })],
          tasks: [],
          onEnsureTasksByIds,
        })}
        onUpdateDailyLog={vi.fn()}
        onDeleteDailyLog={vi.fn()}
      />
    );
    expect(onEnsureTasksByIds).toHaveBeenCalledTimes(1);
  });
});

describe('ReportsHub — Anomalies panel', () => {
  it('flags a client whose latest ROAS is well below its own 3-period baseline, and shows the drop percentage', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' } as any)];
    const clientComparisons: ClientComparisonRecord[] = [
      comparisonRow({ id: 'comp1', period_current: '2026-08', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: 'comp2', period_current: '2026-09', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: 'comp3', period_current: '2026-10', metrics_current: { media_buying: mb(1) } }),
    ];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, clientComparisons });

    expect(screen.getByText('Anomalies — 1 client below baseline')).toBeInTheDocument();
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.getByText(/media buying — ROAS:/)).toBeInTheDocument();
    expect(screen.getByText(/75% below baseline/)).toBeInTheDocument();
  });

  it('shows no anomalies panel at all when no client is flagged', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' } as any)];
    const clientComparisons: ClientComparisonRecord[] = [
      comparisonRow({ id: 'comp1', period_current: '2026-09', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: 'comp2', period_current: '2026-10', metrics_current: { media_buying: mb(4) } }),
    ];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, clientComparisons });
    expect(screen.queryByText(/Anomalies —/)).not.toBeInTheDocument();
  });

  it('never flags a client with fewer than 2 historical comparisons (nothing to baseline against yet)', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' } as any)];
    const clientComparisons: ClientComparisonRecord[] = [
      comparisonRow({ id: 'comp1', period_current: '2026-10', metrics_current: { media_buying: mb(1) } }),
    ];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, clientComparisons });
    expect(screen.queryByText(/Anomalies —/)).not.toBeInTheDocument();
  });

  it('never flags a client outside this viewer\'s own client scope, even if their data would otherwise trip the threshold', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' } as any),
      client({ id: 'c2', name: 'Someone Else\'s Client', am_agent_id: 'other-agent' } as any),
    ];
    const clientComparisons: ClientComparisonRecord[] = [
      comparisonRow({ id: 'comp1', client_id: 'c2', period_current: '2026-08', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: 'comp2', client_id: 'c2', period_current: '2026-09', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: 'comp3', client_id: 'c2', period_current: '2026-10', metrics_current: { media_buying: mb(1) } }),
    ];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, clientComparisons });
    expect(screen.queryByText(/Anomalies —/)).not.toBeInTheDocument();
  });

  it('pluralizes the header correctly for 2+ flagged clients', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' } as any),
      client({ id: 'c2', name: 'Desert Rose', am_agent_id: 'agent1' } as any),
    ];
    const dropSeries = (clientId: string): ClientComparisonRecord[] => [
      comparisonRow({ id: `${clientId}-1`, client_id: clientId, period_current: '2026-08', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: `${clientId}-2`, client_id: clientId, period_current: '2026-09', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: `${clientId}-3`, client_id: clientId, period_current: '2026-10', metrics_current: { media_buying: mb(1) } }),
    ];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, clientComparisons: [...dropSeries('c1'), ...dropSeries('c2')] });
    expect(screen.getByText('Anomalies — 2 clients below baseline')).toBeInTheDocument();
  });

  it('marks a baseline built from fewer than 3 prior periods as "low confidence"', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow', am_agent_id: 'agent1' } as any)];
    const clientComparisons: ClientComparisonRecord[] = [
      comparisonRow({ id: 'comp1', period_current: '2026-09', metrics_current: { media_buying: mb(4) } }),
      comparisonRow({ id: 'comp2', period_current: '2026-10', metrics_current: { media_buying: mb(1) } }),
    ];
    renderHub({ currentUser: user({ id: 'agent1', role: 'am_agent' }), clients, clientComparisons });
    expect(screen.getByText(/\(low confidence\)/)).toBeInTheDocument();
  });
});
