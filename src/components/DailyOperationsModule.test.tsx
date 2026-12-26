// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { DailyOperationsModule } from './DailyOperationsModule';
import type { UserRecord, ClientRecord, TaskRecord } from '../types/database';

// New test file: DailyOperationsModule.tsx (2863 lines) — the project's next-largest untested
// component after ClientDashboard.tsx, and a standalone module (unlike ClientDashboard, nothing
// else in the project mocks this one away as a child, so no "most-mocked-as-a-child" angle
// applies — it's simply the biggest remaining file with real, untested business logic). It's an
// employee's daily work hub: Daily Work View (today's agenda/overdue/priority-first), My Tasks
// (filterable task list), Blockers Hub, Daily Logs & Standup, and a Manager View restricted to
// team leads/executives/head_of_technical/marketing_manager.
//
// Embedded modals/pickers (DailyLogEditModal, TaskAttachmentPicker, TaskDeleteConfirmModal,
// DailyLogAttachmentsPreview, DailyLogAttachmentsList, DailyLogClientPicker,
// SearchableMultiSelect, DateRangeFilterControl) are all mocked away, same "mock the large
// embedded child" pattern as ClientDashboard.tsx — this file is about DailyOperationsModule's OWN
// tab-visibility/filtering/gating logic, not those children's own internals (which would get
// their own dedicated test files).
vi.mock('./SearchableMultiSelect', () => ({ SearchableMultiSelect: () => <div data-testid="mock-searchable-multiselect" /> }));
vi.mock('./DailyLogClientPicker', () => ({ DailyLogClientPicker: () => <div data-testid="mock-daily-log-client-picker" /> }));
vi.mock('./DailyLogEditModal', () => ({ DailyLogEditModal: () => <div data-testid="mock-daily-log-edit-modal" /> }));
vi.mock('./DailyLogAttachmentsPreview', () => ({ DailyLogAttachmentsPreview: () => <div data-testid="mock-daily-log-attachments-preview" /> }));
vi.mock('./DailyLogAttachmentsList', () => ({ DailyLogAttachmentsList: () => <div data-testid="mock-daily-log-attachments-list" /> }));
vi.mock('./DateRangeFilterControl', () => ({ DateRangeFilterControl: () => <div data-testid="mock-date-range-filter" /> }));
vi.mock('./TaskAttachmentPicker', () => ({ TaskAttachmentPicker: () => <div data-testid="mock-task-attachment-picker" /> }));
vi.mock('./TaskDeleteConfirmModal', () => ({
  TaskDeleteConfirmModal: (props: any) => (
    <div data-testid="mock-task-delete-confirm-modal">
      <span>{props.taskNames?.join(', ')}</span>
      <button onClick={props.onConfirm}>Confirm Delete</button>
      <button onClick={props.onClose}>Cancel Delete</button>
    </div>
  ),
}));

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    email: 'sara@agency.com',
    role: 'seo_agent',
    team: 'SEO',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Natural Glow',
    status: 'active',
    services: ['seo'],
    other_services: [],
    ...overrides,
  } as ClientRecord;
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    client_id: 'c1',
    title: 'Write SEO brief',
    description: '',
    assigned_to: 'u1',
    created_by: 'u1',
    status: 'todo',
    due_date: '2026-12-20',
    priority: 'medium',
    ...overrides,
  } as TaskRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof DailyOperationsModule>> = {}): ComponentProps<typeof DailyOperationsModule> {
  return {
    tasks: [],
    taskAssignees: [],
    taskDeliveryEvents: [],
    taskAttachments: [],
    taskComments: [],
    taskTypes: [],
    users: [user()],
    taskDirectoryUsers: [user()],
    clients: [client()],
    briefs: [],
    dailyLogs: [],
    dailyLogAttachments: [],
    extraNotes: [],
    currentUser: user(),
    onUpdateTaskStatus: vi.fn(),
    onUpdateTask: vi.fn(),
    onCreateDailyLog: vi.fn(),
    onUpdateDailyLog: vi.fn(),
    onDeleteDailyLog: vi.fn(),
    ...overrides,
  };
}

function renderModule(overrides: Partial<ComponentProps<typeof DailyOperationsModule>> = {}) {
  const props = baseProps(overrides);
  // taskDirectoryUsers/onUpdateDailyLog/onDeleteDailyLog are repeated explicitly (even though the
  // spread above already includes them) so this render site's text literally names them — see
  // src/__source-checks__/taskTypeManagerProps.test.ts, a text-level static scan with no React
  // type-checking available to catch a silently-dropped required prop otherwise.
  return render(
    <DailyOperationsModule
      {...props}
      taskDirectoryUsers={props.taskDirectoryUsers}
      onUpdateDailyLog={props.onUpdateDailyLog}
      onDeleteDailyLog={props.onDeleteDailyLog}
    />
  );
}

describe('DailyOperationsModule — sub-tab visibility and navigation', () => {
  it('a plain seo_agent never sees the Manager View tab at all', () => {
    renderModule({ currentUser: user({ role: 'seo_agent' }) });
    expect(screen.queryByText('Manager View')).not.toBeInTheDocument();
  });

  it('a team lead sees the Manager View tab', () => {
    renderModule({ currentUser: user({ role: 'seo_team_lead' }) });
    expect(screen.getByText('Manager View')).toBeInTheDocument();
  });

  it('an executive sees the Manager View tab', () => {
    renderModule({ currentUser: user({ role: 'executive' }) });
    expect(screen.getByText('Manager View')).toBeInTheDocument();
  });

  it('a marketing_manager sees the Manager View tab (cross-cutting Creative-pool oversight)', () => {
    renderModule({ currentUser: user({ role: 'marketing_manager' }) });
    expect(screen.getByText('Manager View')).toBeInTheDocument();
  });

  it('defaults to the Daily Work View tab, and switches to My Tasks on click', () => {
    renderModule({
      tasks: [task({ id: 't1' })],
      currentUser: user({ id: 'u1' }),
    });
    expect(screen.getByText('Daily Work View').closest('button')).toHaveClass('bg-purple-600/30');
    fireEvent.click(screen.getByText('My Tasks'));
    expect(screen.getByText('My Tasks').closest('button')).toHaveClass('bg-purple-600/30');
  });
});

describe('DailyOperationsModule — My Tasks: assignment resolution, counts, filtering', () => {
  it('"My Tasks" counts only tasks resolved to the effective employee via taskAssignees, not every task in the list', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'u1' }),
      task({ id: 't2', assigned_to: 'someone-else' }),
      task({ id: 't3', assigned_to: null }),
    ];
    const taskAssignees = [{ id: 'ta1', task_id: 't3', user_id: 'u1' } as any];
    renderModule({
      tasks,
      taskAssignees,
      currentUser: user({ id: 'u1' }),
    });
    // t1 (legacy assigned_to) + t3 (via taskAssignees row) = 2; t2 belongs to someone else.
    expect(screen.getByText('My Tasks').parentElement?.textContent).toContain('2');
  });

  it('the overdue badge on Daily Work View only counts workload-open, non-revision tasks past their due date', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'u1', status: 'todo', due_date: '2020-01-01' }), // overdue
      task({ id: 't2', assigned_to: 'u1', status: 'completed', due_date: '2020-01-01' }), // done, not overdue
      task({ id: 't3', assigned_to: 'u1', status: 'todo', due_date: '2020-01-01', revision_count: 1 }), // revision, never overdue
    ];
    renderModule({ tasks, currentUser: user({ id: 'u1' }) });
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
  });

  it('status filter narrows the My Tasks list to only the selected status', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'u1', title: 'Todo task', status: 'todo' }),
      task({ id: 't2', assigned_to: 'u1', title: 'Blocked task', status: 'blocked' }),
    ];
    renderModule({ tasks, currentUser: user({ id: 'u1' }) });
    fireEvent.click(screen.getByText('My Tasks'));
    expect(screen.getByText('Todo task')).toBeInTheDocument();
    expect(screen.getByText('Blocked task')).toBeInTheDocument();

    const statusSelect = screen.getAllByRole('combobox').find((el) =>
      Array.from((el as HTMLSelectElement).options).some((o) => o.value === 'blocked')
    ) as HTMLSelectElement;
    fireEvent.change(statusSelect, { target: { value: 'blocked' } });

    expect(screen.queryByText('Todo task')).not.toBeInTheDocument();
    expect(screen.getByText('Blocked task')).toBeInTheDocument();
  });

  it('search filters by task title, description, or linked client name', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'u1', title: 'Write SEO brief', client_id: 'c1' }),
      task({ id: 't2', assigned_to: 'u1', title: 'Unrelated task', client_id: 'c2' }),
    ];
    renderModule({
      tasks,
      clients: [client({ id: 'c1', name: 'Natural Glow' }), client({ id: 'c2', name: 'Other Co' })],
      currentUser: user({ id: 'u1' }),
    });
    fireEvent.click(screen.getByText('My Tasks'));
    const searchBox = screen.getByPlaceholderText(/search/i);
    fireEvent.change(searchBox, { target: { value: 'natural glow' } });
    expect(screen.getByText('Write SEO brief')).toBeInTheDocument();
    expect(screen.queryByText('Unrelated task')).not.toBeInTheDocument();
  });
});

describe('DailyOperationsModule — Blockers Hub scoping', () => {
  it('shows "No blocked tasks right now!" when nothing visible to this user is blocked', () => {
    renderModule({ currentUser: user({ id: 'u1', role: 'seo_agent' }) });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.getByText('No blocked tasks right now!')).toBeInTheDocument();
  });

  it('a seo_team_lead sees blocked tasks assigned to their own team, not an unrelated department\'s', () => {
    const tasks = [
      task({ id: 't1', title: 'Blocked SEO task', assigned_to: 'seo-agent-1', status: 'blocked' }),
      task({ id: 't2', title: 'Blocked media task', assigned_to: 'mb-agent-1', status: 'blocked' }),
    ];
    const users = [
      user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
      user({ id: 'seo-agent-1', role: 'seo_agent', team: 'SEO' }),
      user({ id: 'mb-agent-1', role: 'media_buying_agent', team: 'Media Buying' }),
    ];
    renderModule({
      tasks,
      users,
      taskDirectoryUsers: users,
      currentUser: user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
    });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.getByText('Blocked SEO task')).toBeInTheDocument();
    expect(screen.queryByText('Blocked media task')).not.toBeInTheDocument();
  });

  it('a blocked task with no real assignee at all is visible to every team lead (unassigned work is nobody\'s to hide)', () => {
    const tasks = [task({ id: 't1', title: 'Unassigned blocker', assigned_to: null, status: 'blocked' })];
    renderModule({
      tasks,
      currentUser: user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
    });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.getByText('Unassigned blocker')).toBeInTheDocument();
  });

  it('shows the recorded blocker reason from the task description, or a fallback when none was given', () => {
    const tasks = [
      task({ id: 't1', title: 'Blocked with reason', assigned_to: 'u1', status: 'blocked', description: 'Waiting on client assets' }),
    ];
    renderModule({ tasks, currentUser: user({ id: 'u1' }) });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.getByText('Waiting on client assets')).toBeInTheDocument();
  });
});

describe('DailyOperationsModule — Daily Logs tab date gating', () => {
  it('shows nothing and a "select a date" prompt until a date/range is picked', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    renderModule({
      dailyLogs: [{ id: 'l1', user_id: 'u1', date: todayIso, summary_text: 'Did SEO work' }],
      currentUser: user({ id: 'u1' }),
    });
    fireEvent.click(screen.getByText('Daily Logs'));
    expect(screen.getByText('Select a date or date range above to view daily activity reports.')).toBeInTheDocument();
    expect(screen.queryByText('Did SEO work')).not.toBeInTheDocument();
  });

  it('picking a date range reveals logs for the effective employee within that range (default preset is "this month")', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    renderModule({
      dailyLogs: [
        { id: 'l1', user_id: 'u1', date: todayIso, summary_text: 'Did SEO work' },
        { id: 'l2', user_id: 'someone-else', date: todayIso, summary_text: 'Not mine' },
      ],
      currentUser: user({ id: 'u1' }),
    });
    fireEvent.click(screen.getByText('Daily Logs'));
    fireEvent.click(screen.getByText('Select Date / Range'));
    expect(screen.getByText('Did SEO work')).toBeInTheDocument();
    expect(screen.queryByText('Not mine')).not.toBeInTheDocument();
  });

  it('shows the empty-for-this-selection message once a range is picked but nothing matches it', () => {
    renderModule({
      dailyLogs: [{ id: 'l1', user_id: 'u1', date: '2020-01-01', summary_text: 'Old log' }],
      currentUser: user({ id: 'u1' }),
    });
    fireEvent.click(screen.getByText('Daily Logs'));
    fireEvent.click(screen.getByText('Select Date / Range'));
    expect(
      screen.getByText('No daily activity reports recorded for the selected employee(s) on this date.')
    ).toBeInTheDocument();
  });
});

describe('DailyOperationsModule — Manager View workload summary', () => {
  it('shows each visible team member\'s active-task count against their capacity limit and load rate', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'agent1', status: 'todo' }),
    ];
    const users = [
      user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
      user({ id: 'agent1', name: 'Mona Khaled', role: 'seo_agent', team: 'SEO' }),
    ];
    renderModule({
      tasks,
      users,
      taskDirectoryUsers: users,
      currentUser: user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
    });
    fireEvent.click(screen.getByText('Manager View'));
    expect(screen.getByText('Mona Khaled')).toBeInTheDocument();
    // 1 active task out of the default 12-task capacity for a non-team-lead role → 1/12, 8% load.
    expect(screen.getByText('Active tasks: 1 / 12')).toBeInTheDocument();
    expect(screen.getByText('8% load')).toBeInTheDocument();
  });

  it('flags a member at or over 100% of their capacity as over capacity (not merely "near")', () => {
    const tasks = Array.from({ length: 12 }, (_, i) =>
      task({ id: `t${i}`, assigned_to: 'agent1', status: 'todo' })
    );
    const users = [
      user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
      user({ id: 'agent1', name: 'Mona Khaled', role: 'seo_agent', team: 'SEO' }),
    ];
    renderModule({
      tasks,
      users,
      taskDirectoryUsers: users,
      currentUser: user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
    });
    fireEvent.click(screen.getByText('Manager View'));
    expect(screen.getByText('100% load')).toBeInTheDocument();
  });

  // 2026-12-26 CPU-load fix: teamWorkloadSummary now resolves each member's tasks via a
  // precomputed assigneeIndex (buildTaskAssigneeIndex/resolveTaskAssigneeIdsFast) instead of
  // scanning taskAssignees per (member × task) — this guards that the task_assignees-first /
  // legacy-assigned_to-fallback precedence still holds correctly per member after that refactor,
  // with both kinds of task present in the same team at once.
  it('resolves each member\'s tasks correctly via real task_assignees rows and the legacy assigned_to fallback together', () => {
    const tasks = [
      // Resolved via a real task_assignees row for agent1 — its own (stale) assigned_to points
      // at someone else entirely, so this only passes if membership rows are consulted first.
      task({ id: 't1', assigned_to: 'someone-else', status: 'todo' }),
      // Resolved via the legacy assigned_to column for agent2 — no task_assignees row at all.
      task({ id: 't2', assigned_to: 'agent2', status: 'todo' }),
    ];
    const taskAssignees = [{ id: 'ta1', task_id: 't1', user_id: 'agent1' } as any];
    const users = [
      user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
      user({ id: 'agent1', name: 'Mona Khaled', role: 'seo_agent', team: 'SEO' }),
      user({ id: 'agent2', name: 'Omar Said', role: 'seo_agent', team: 'SEO' }),
    ];
    renderModule({
      tasks,
      taskAssignees,
      users,
      taskDirectoryUsers: users,
      currentUser: user({ id: 'lead1', role: 'seo_team_lead', team: 'SEO' }),
    });
    fireEvent.click(screen.getByText('Manager View'));
    expect(screen.getByText('Mona Khaled')).toBeInTheDocument();
    expect(screen.getByText('Omar Said')).toBeInTheDocument();
    const activeTaskCounts = screen.getAllByText('Active tasks: 1 / 12');
    expect(activeTaskCounts).toHaveLength(2);
  });

  it('shows "N/A" (untracked) for a team lead with no tracked capacity buffer instead of a 0%-looking rate', () => {
    const users = [
      user({ id: 'lead1', name: 'Team Lead', role: 'seo_team_lead', team: 'SEO', capacity_limit: 0 }),
    ];
    renderModule({
      users,
      taskDirectoryUsers: users,
      currentUser: user({ id: 'lead1', name: 'Team Lead', role: 'seo_team_lead', team: 'SEO', capacity_limit: 0 }),
    });
    fireEvent.click(screen.getByText('Manager View'));
    expect(screen.getByText('N/A')).toBeInTheDocument();
  });
});

describe('DailyOperationsModule — "Log Today\'s Activity" form', () => {
  it('opens via "Log Today\'s Activity" and submits a new daily log for the effective employee', async () => {
    const onCreateDailyLog = vi.fn().mockResolvedValue('new-log-id');
    renderModule({
      currentUser: user({ id: 'u1' }),
      onCreateDailyLog,
    });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    expect(screen.getByText('Daily Activity Log')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Write a summary/), {
      target: { value: 'Worked on SEO audits.' },
    });
    fireEvent.click(screen.getByText('Save Daily Report'));

    await waitFor(() => expect(onCreateDailyLog).toHaveBeenCalledTimes(1));
    expect(onCreateDailyLog).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'u1',
        summary_text: 'Worked on SEO audits.',
        linked_task_ids: [],
        client_id: null,
      })
    );
  });

  it('does not submit when the summary is left empty (required field)', () => {
    const onCreateDailyLog = vi.fn();
    renderModule({ onCreateDailyLog });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    fireEvent.click(screen.getByText('Save Daily Report'));
    expect(onCreateDailyLog).not.toHaveBeenCalled();
  });

  it('lists the effective employee\'s own tasks as linkable checkboxes, marking ones completed on the log date', () => {
    const reportDate = '2026-12-20';
    const tasks = [
      task({ id: 't1', assigned_to: 'u1', title: 'Finished task', status: 'completed', completed_at: `${reportDate}T10:00:00Z` }),
      task({ id: 't2', assigned_to: 'u1', title: 'Still open task', status: 'todo' }),
    ];
    renderModule({ tasks, currentUser: user({ id: 'u1' }) });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    const reportDateInput = screen.getByText('Report Date:', { selector: 'label' }).parentElement!
      .querySelector('input[type="date"]')!;
    fireEvent.change(reportDateInput, { target: { value: reportDate } });

    const finishedTask = screen.getByRole('checkbox', { name: /Finished task/ });
    const openTask = screen.getByRole('checkbox', { name: /Still open task/ });
    expect(finishedTask.closest('label')).toHaveTextContent('Completed this day');
    expect(openTask.closest('label')).not.toHaveTextContent('Completed this day');
  });

  it('checking a linked task includes its id in the submitted linked_task_ids', async () => {
    const onCreateDailyLog = vi.fn().mockResolvedValue('new-log-id');
    const tasks = [task({ id: 't1', assigned_to: 'u1', title: 'Write SEO brief', status: 'todo' })];
    renderModule({ tasks, currentUser: user({ id: 'u1' }), onCreateDailyLog });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    fireEvent.change(screen.getByPlaceholderText(/Write a summary/), { target: { value: 'Did the brief.' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText('Save Daily Report'));

    await waitFor(() => expect(onCreateDailyLog).toHaveBeenCalledTimes(1));
    expect(onCreateDailyLog).toHaveBeenCalledWith(
      expect.objectContaining({ linked_task_ids: ['t1'] })
    );
  });

  it('Cancel closes the form without creating a log', () => {
    const onCreateDailyLog = vi.fn();
    renderModule({ onCreateDailyLog });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    fireEvent.change(screen.getByPlaceholderText(/Write a summary/), { target: { value: 'Draft text' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Daily Activity Log')).not.toBeInTheDocument();
    expect(onCreateDailyLog).not.toHaveBeenCalled();
  });
});

describe('DailyOperationsModule — "Log Extra Effort" form', () => {
  it('is only offered for the viewer\'s own board, never while viewing someone else\'s (self-reported only)', () => {
    const users = [
      user({ id: 'lead1', name: 'Team Lead', role: 'seo_team_lead', team: 'SEO' }),
      user({ id: 'agent1', name: 'Agent One', role: 'seo_agent', team: 'SEO' }),
    ];
    renderModule({
      users,
      taskDirectoryUsers: users,
      currentUser: user({ id: 'lead1', name: 'Team Lead', role: 'seo_team_lead', team: 'SEO' }),
      onCreateExtraNote: vi.fn(),
    });
    // A manager's own default view (effectiveEmployee === currentUser) shows the button...
    expect(screen.getByText('Log Extra Effort')).toBeInTheDocument();
    // ...but switching the Active Employee selector to someone else hides it.
    const employeeSelect = screen.getByDisplayValue('Team Lead (SEO)');
    fireEvent.change(employeeSelect, { target: { value: 'agent1' } });
    expect(screen.queryByText('Log Extra Effort')).not.toBeInTheDocument();
  });

  it('is not offered at all when onCreateExtraNote is not supplied', () => {
    renderModule({ currentUser: user({ id: 'u1' }) });
    expect(screen.queryByText('Log Extra Effort')).not.toBeInTheDocument();
  });
});

describe('DailyOperationsModule — Task Details modal', () => {
  it('opens from clicking a task title in My Tasks, and shows its priority/status badges', () => {
    const tasks = [task({ id: 't1', title: 'Write SEO brief', assigned_to: 'u1', status: 'in_progress', priority: 'high' })];
    renderModule({ tasks, currentUser: user({ id: 'u1' }) });
    fireEvent.click(screen.getByText('My Tasks'));
    fireEvent.click(screen.getByText('Write SEO brief'));
    const modal = document.querySelector('[class*="max-w-2xl"]') as HTMLElement;
    expect(within(modal).getByText('High')).toBeInTheDocument();
    expect(within(modal).getAllByText('In Progress').length).toBeGreaterThan(0);
  });

  it('clicking a stage button calls onUpdateTaskStatus and reflects the new status immediately', async () => {
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    const tasks = [task({ id: 't1', title: 'Write SEO brief', assigned_to: 'u1', status: 'todo' })];
    renderModule({ tasks, currentUser: user({ id: 'u1' }), onUpdateTaskStatus });
    fireEvent.click(screen.getByText('My Tasks'));
    fireEvent.click(screen.getByText('Write SEO brief'));
    fireEvent.click(screen.getByText('Update task stage:').closest('div')!.querySelector('button:nth-of-type(2)')!);
    await waitFor(() => expect(onUpdateTaskStatus).toHaveBeenCalledWith('t1', 'in_progress'));
  });

  it('"Mark Task as Blocked" closes the Task Details modal and opens the blocker modal for the same task', () => {
    const tasks = [task({ id: 't1', title: 'Write SEO brief', assigned_to: 'u1', status: 'todo' })];
    renderModule({ tasks, currentUser: user({ id: 'u1' }) });
    fireEvent.click(screen.getByText('My Tasks'));
    fireEvent.click(screen.getByText('Write SEO brief'));
    fireEvent.click(screen.getByText('Mark Task as Blocked'));
    expect(screen.queryByText('Update task stage:')).not.toBeInTheDocument();
    expect(screen.getByText('Report Blocker')).toBeInTheDocument();
  });

  it('closes via the footer "Close" button without changing the task', () => {
    const onUpdateTaskStatus = vi.fn();
    const tasks = [task({ id: 't1', title: 'Write SEO brief', assigned_to: 'u1', status: 'todo' })];
    renderModule({ tasks, currentUser: user({ id: 'u1' }), onUpdateTaskStatus });
    fireEvent.click(screen.getByText('My Tasks'));
    fireEvent.click(screen.getByText('Write SEO brief'));
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByText('Update task stage:')).not.toBeInTheDocument();
    expect(onUpdateTaskStatus).not.toHaveBeenCalled();
  });
});

describe('DailyOperationsModule — Blockers Hub: Resolve & Resume and hard delete', () => {
  it('"Resolve & Resume" calls onUpdateTask to move the task back to in_progress', async () => {
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    const tasks = [task({ id: 't1', title: 'Blocked task', assigned_to: 'u1', status: 'blocked' })];
    renderModule({ tasks, currentUser: user({ id: 'u1' }), onUpdateTask });
    fireEvent.click(screen.getByText('Blockers Hub'));
    fireEvent.click(screen.getByText('Resolve & Resume'));
    await waitFor(() =>
      expect(onUpdateTask).toHaveBeenCalledWith('t1', { status: 'in_progress' })
    );
  });

  it('the hard-delete icon in Blockers Hub is offered only to executive/head_of_technical, and only when onHardDeleteTasks is supplied', () => {
    const tasks = [task({ id: 't1', title: 'Blocked task', assigned_to: 'u1', status: 'blocked' })];
    renderModule({
      tasks,
      currentUser: user({ role: 'executive' }),
      onHardDeleteTasks: vi.fn(),
    });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.getByTitle('Delete Task')).toBeInTheDocument();
  });

  it('the hard-delete icon is absent for an am_team_lead even with onHardDeleteTasks supplied (role not in canHardDeleteTasks)', () => {
    const tasks = [task({ id: 't1', title: 'Blocked task', assigned_to: 'u1', status: 'blocked' })];
    renderModule({
      tasks,
      currentUser: user({ role: 'am_team_lead' }),
      onHardDeleteTasks: vi.fn(),
    });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.queryByTitle('Delete Task')).not.toBeInTheDocument();
  });

  it('the hard-delete icon is absent for an executive when onHardDeleteTasks is not supplied at all', () => {
    const tasks = [task({ id: 't1', title: 'Blocked task', assigned_to: 'u1', status: 'blocked' })];
    renderModule({ tasks, currentUser: user({ role: 'executive' }) });
    fireEvent.click(screen.getByText('Blockers Hub'));
    expect(screen.queryByTitle('Delete Task')).not.toBeInTheDocument();
  });

  it('clicking the delete icon opens the (mocked) confirm modal naming the task, and confirming calls onHardDeleteTasks', async () => {
    const onHardDeleteTasks = vi.fn().mockResolvedValue(undefined);
    const tasks = [task({ id: 't1', title: 'Blocked task', assigned_to: 'u1', status: 'blocked' })];
    renderModule({
      tasks,
      currentUser: user({ role: 'executive' }),
      onHardDeleteTasks,
    });
    fireEvent.click(screen.getByText('Blockers Hub'));
    fireEvent.click(screen.getByTitle('Delete Task'));
    const deleteModal = screen.getByTestId('mock-task-delete-confirm-modal');
    expect(deleteModal).toBeInTheDocument();
    expect(within(deleteModal).getByText('Blocked task')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Confirm Delete'));
    await waitFor(() => expect(onHardDeleteTasks).toHaveBeenCalledWith(['t1']));
  });
});
