// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MyWorkHub } from './MyWorkHub';
import type { UserRecord, ClientRecord, TaskRecord, AssignmentRecord, DailyLogRecord, ExtraNoteRecord } from '../types/database';

// EmployeePerformancePage is a large, separately-built page in its own right (deserves its own
// dedicated test file later) — mocked here so the My Performance button test only checks what
// MyWorkHub itself is responsible for: opening it with the right employee.
vi.mock('./EmployeePerformancePage', () => ({
  EmployeePerformancePage: (props: { employee: UserRecord; onClose: () => void }) => (
    <div data-testid="performance-page">
      Performance for {props.employee.name}
      <button onClick={props.onClose}>Close performance</button>
    </div>
  ),
}));

// New test: MyWorkHub.tsx (1427 lines) had no test at all. It's the "My Work" landing screen
// nearly every role sees first, built almost entirely around one piece of business logic: which
// clients/tasks a given role's "myClients"/task-summary computation shows them. Given the file's
// size, this first batch focuses on that resolution logic (rendered via the My Clients section
// and the task-summary badges), one role branch at a time, rather than the full daily-log/
// extra-effort/performance-modal surface — those are separate, still-untested areas noted for a
// later batch (see TESTING_LOG.md).
//
// A fixed "today" (2026-12-16) is pinned via fake timers so due_date-relative assertions
// (overdue/due today) are deterministic rather than depending on the real clock.

const NOW = new Date('2026-12-16T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function user(role: string, id = 'me'): UserRecord {
  return { id, name: 'Sara Ahmed', role, auth_id: 'a1' } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Natural Glow', status: 'active', ...overrides } as ClientRecord;
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    client_id: 'c1',
    title: 'Task',
    description: '',
    created_by: 'u1',
    status: 'todo',
    due_date: '2026-12-20',
    priority: 'medium',
    ...overrides,
  } as TaskRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof MyWorkHub>> = {}) {
  return {
    currentUser: user('am_agent'),
    clients: [] as ClientRecord[],
    assignments: [] as AssignmentRecord[],
    tasks: [] as TaskRecord[],
    dailyLogs: [],
    extraNotes: [],
    capacityLogs: [],
    taskTypes: [],
    onUpdateTaskStatus: vi.fn(),
    onCreateDailyLog: vi.fn(),
    onUpdateDailyLog: vi.fn(),
    onDeleteDailyLog: vi.fn(),
    onCreateExtraNote: vi.fn(),
    ...overrides,
  };
}

// Renders with onUpdateDailyLog/onDeleteDailyLog also passed as literal JSX attributes (in
// addition to the spread above, which already supplies them) — src/__source-checks__/
// taskTypeManagerProps.test.ts statically scans source text for these two props on every
// MyWorkHub render site (it can't see through a spread), so every render call here must still
// show them literally.
function renderHub(overrides: Partial<ComponentProps<typeof MyWorkHub>> = {}) {
  const props = baseProps(overrides);
  return render(<MyWorkHub {...props} onUpdateDailyLog={props.onUpdateDailyLog} onDeleteDailyLog={props.onDeleteDailyLog} />);
}

describe('MyWorkHub — My Clients resolution by role', () => {
  it('am_agent sees only clients assigned to them via am_agent_id', () => {
    const clients = [client({ id: 'c1', am_agent_id: 'me' }), client({ id: 'c2', name: 'Other Co', am_agent_id: 'other' })];
    renderHub({ currentUser: user('am_agent'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Other Co')).not.toBeInTheDocument();
  });

  it('am_team_lead sees every client, regardless of status', () => {
    const clients = [client({ id: 'c1' }), client({ id: 'c2', name: 'Pre-handoff Co', am_agent_id: null })];
    renderHub({ currentUser: user('am_team_lead'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Pre-handoff Co', { selector: 'p' })).toBeInTheDocument();
  });

  it('sales sees only clients where they are the sales_owner', () => {
    const clients = [client({ id: 'c1', sales_owner_id: 'me' }), client({ id: 'c2', name: 'Not Mine', sales_owner_id: 'other' })];
    renderHub({ currentUser: user('sales'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Not Mine')).not.toBeInTheDocument();
  });

  it('a department team lead (seo_team_lead) sees every client subscribed to that service', () => {
    const clients = [
      client({ id: 'c1', services: ['seo'] } as Partial<ClientRecord>),
      client({ id: 'c2', name: 'Media Only', services: ['media_buying'] } as Partial<ClientRecord>),
    ];
    renderHub({ currentUser: user('seo_team_lead'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Media Only')).not.toBeInTheDocument();
  });

  it('a department agent (seo_agent) is further narrowed to clients formally assigned to them', () => {
    const clients = [
      client({ id: 'c1', services: ['seo'] } as Partial<ClientRecord>),
      client({ id: 'c2', name: 'Not Assigned To Me', services: ['seo'] } as Partial<ClientRecord>),
    ];
    const assignments: AssignmentRecord[] = [
      { client_id: 'c1', service_type: 'seo', agent_id: 'me' } as AssignmentRecord,
    ];
    renderHub({ currentUser: user('seo_agent'), clients, assignments });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Not Assigned To Me')).not.toBeInTheDocument();
  });

  it('a graphic_designer sees clients via a real assignments-table relationship', () => {
    const clients = [client({ id: 'c1' }), client({ id: 'c2', name: 'Not Mine' })];
    const assignments: AssignmentRecord[] = [
      { client_id: 'c1', service_type: 'graphic_design', agent_id: 'me' } as AssignmentRecord,
    ];
    renderHub({ currentUser: user('graphic_designer'), clients, assignments });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Not Mine')).not.toBeInTheDocument();
  });

  it('a video_editor is shown a client only if they have a task for it, and only an OPEN task while the client is still active', () => {
    const clients = [client({ id: 'c1', status: 'active' })];
    const tasks = [task({ id: 't1', client_id: 'c1', status: 'completed', assigned_to: 'me' })];
    renderHub({ currentUser: user('video_editor'), clients, tasks });
    expect(screen.getByText('No clients currently assigned to you.')).toBeInTheDocument();
  });

  it('a video_editor keeps seeing a CLOSED client even via a long-done task, unlike an active one', () => {
    const clients = [client({ id: 'c1', status: 'closed' })];
    const tasks = [task({ id: 't1', client_id: 'c1', status: 'completed', assigned_to: 'me' })];
    renderHub({ currentUser: user('video_editor'), clients, tasks });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
  });

  it('shows no My Clients section at all for ai_engineer', () => {
    renderHub({ currentUser: user('ai_engineer'), clients: [client()] });
    expect(screen.queryByText('My Clients')).not.toBeInTheDocument();
  });

  it('excludes closed/paused clients from the My Clients header count, while still listing them', () => {
    const clients = [
      client({ id: 'c1', am_agent_id: 'me', status: 'active' }),
      client({ id: 'c2', name: 'Paused Co', am_agent_id: 'me', status: 'paused' }),
    ];
    renderHub({ currentUser: user('am_agent'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Paused Co', { selector: 'p' })).toBeInTheDocument();
    // the header count badge next to "My Clients" only counts the one active client
    const header = screen.getByText('My Clients').closest('div')!.parentElement!;
    expect(header).toHaveTextContent('1');
  });
});

describe('MyWorkHub — My Tasks & Deadlines summary', () => {
  it('shows no Tasks section at all for sales', () => {
    renderHub({ currentUser: user('sales') });
    expect(screen.queryByText('My Tasks & Deadlines')).not.toBeInTheDocument();
  });

  it('shows the "all clear" message when this user has no active tasks', () => {
    renderHub({ currentUser: user('seo_agent'), tasks: [] });
    expect(screen.getByText('All clear! No active tasks pending.')).toBeInTheDocument();
  });

  it('counts overdue and due-today tasks correctly for this assignee', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'me', due_date: '2026-12-10', status: 'todo' }), // overdue
      task({ id: 't2', assigned_to: 'me', due_date: '2026-12-16', status: 'todo' }), // due today
      task({ id: 't3', assigned_to: 'me', due_date: '2026-12-25', status: 'todo' }), // not due yet
    ];
    renderHub({ currentUser: user('seo_agent'), tasks });
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
    expect(screen.getByText('1 due today')).toBeInTheDocument();
  });

  it('never counts a revision (sent back by the client) as overdue, even past its due_date', () => {
    const tasks = [task({ id: 't1', assigned_to: 'me', due_date: '2026-12-01', status: 'todo', revision_count: 1 })];
    renderHub({ currentUser: user('seo_agent'), tasks });
    expect(screen.queryByText(/overdue/)).not.toBeInTheDocument();
  });

  it('excludes completed/closed tasks from the active task list', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'me', status: 'completed', title: 'Done task' }),
      task({ id: 't2', assigned_to: 'me', status: 'todo', title: 'Open task' }),
    ];
    renderHub({ currentUser: user('seo_agent'), tasks });
    expect(screen.getByText('Open task')).toBeInTheDocument();
    expect(screen.queryByText('Done task')).not.toBeInTheDocument();
  });
});

function dailyLog(overrides: Partial<DailyLogRecord> = {}): DailyLogRecord {
  return {
    id: 'log1',
    user_id: 'me',
    date: '2026-12-10',
    summary_text: 'Worked on the onboarding flow',
    linked_task_ids: [],
    client_id: null,
    created_at: NOW.toISOString(),
    ...overrides,
  } as DailyLogRecord;
}

function extraNote(overrides: Partial<ExtraNoteRecord> = {}): ExtraNoteRecord {
  return {
    id: 'note1',
    user_id: 'me',
    date: '2026-12-10',
    note_text: 'Helped onboard a new teammate',
    category: 'initiative',
    ...overrides,
  } as ExtraNoteRecord;
}

describe('MyWorkHub — Daily Log form', () => {
  it('opens the create form when "Log Today\'s Activity" is clicked', () => {
    renderHub({ currentUser: user('seo_agent') });
    expect(screen.queryByPlaceholderText("What did you work on today?")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Log Today's Activity"));
    expect(screen.getByPlaceholderText("What did you work on today?")).toBeInTheDocument();
  });

  it('disables Save Log until a non-whitespace summary is entered', () => {
    renderHub({ currentUser: user('seo_agent') });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    const saveButton = screen.getByText('Save Log');
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("What did you work on today?"), { target: { value: '   ' } });
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("What did you work on today?"), { target: { value: 'Did real work' } });
    expect(saveButton).not.toBeDisabled();
  });

  it('submits one daily log with client_id null when no client is selected', async () => {
    const onCreateDailyLog = vi.fn().mockResolvedValue('new-log-id');
    renderHub({ currentUser: user('seo_agent'), onCreateDailyLog });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    fireEvent.change(screen.getByPlaceholderText("What did you work on today?"), { target: { value: '  Fixed the thing  ' } });
    fireEvent.click(screen.getByText('Save Log'));
    await vi.waitFor(() =>
      expect(onCreateDailyLog).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: 'me', summary_text: 'Fixed the thing', client_id: null })
      )
    );
  });

  it('closes the form and clears the summary when Cancel is clicked', () => {
    renderHub({ currentUser: user('seo_agent') });
    fireEvent.click(screen.getByText("Log Today's Activity"));
    fireEvent.change(screen.getByPlaceholderText("What did you work on today?"), { target: { value: 'Draft text' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByPlaceholderText("What did you work on today?")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Log Today's Activity"));
    expect(screen.getByPlaceholderText("What did you work on today?")).toHaveValue('');
  });

  it('prompts to pick a date range before showing any logs, then lists logs within the selected range', () => {
    const logs = [dailyLog({ id: 'l1', date: '2026-12-10', summary_text: 'In range' })];
    renderHub({ currentUser: user('seo_agent'), dailyLogs: logs });
    expect(screen.getByText('Select a date or date range above to view your daily logs.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    expect(screen.getByText('In range')).toBeInTheDocument();
  });

  it('shows edit/delete controls on a recent own log, and deletes it after confirming', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onDeleteDailyLog = vi.fn().mockResolvedValue(undefined);
    const logs = [dailyLog({ id: 'l1', created_at: NOW.toISOString() })];
    renderHub({ currentUser: user('seo_agent'), dailyLogs: logs, onDeleteDailyLog });
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    fireEvent.click(screen.getByTitle('Delete this log'));
    expect(window.confirm).toHaveBeenCalled();
    expect(onDeleteDailyLog).toHaveBeenCalledWith('l1');
  });

  it('does not delete when the confirm dialog is declined', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onDeleteDailyLog = vi.fn();
    const logs = [dailyLog({ id: 'l1', created_at: NOW.toISOString() })];
    renderHub({ currentUser: user('seo_agent'), dailyLogs: logs, onDeleteDailyLog });
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    fireEvent.click(screen.getByTitle('Delete this log'));
    expect(onDeleteDailyLog).not.toHaveBeenCalled();
  });

  it('hides edit/delete controls once the log is past the edit window', () => {
    const oldDate = new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(); // 8 days ago
    const logs = [dailyLog({ id: 'l1', created_at: oldDate })];
    renderHub({ currentUser: user('seo_agent'), dailyLogs: logs });
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    expect(screen.queryByTitle('Edit this log')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete this log')).not.toBeInTheDocument();
  });
});

describe('MyWorkHub — Extra Effort form and notes', () => {
  it('opens the Log Extra Effort form and submits with category "initiative"', async () => {
    const onCreateExtraNote = vi.fn().mockResolvedValue(undefined);
    renderHub({ currentUser: user('seo_agent'), onCreateExtraNote });
    fireEvent.click(screen.getByRole('button', { name: 'Log Extra Effort' }));
    fireEvent.change(
      screen.getByPlaceholderText('Describe the initiative or effort beyond your normal scope...'),
      { target: { value: '  Covered a teammate shift  ' } }
    );
    fireEvent.click(screen.getByText('Save'));
    await vi.waitFor(() =>
      expect(onCreateExtraNote).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: 'me', note_text: 'Covered a teammate shift', category: 'initiative' })
      )
    );
  });

  it('lists extra-effort notes once a date range is selected', () => {
    const notes = [extraNote({ id: 'n1', note_text: 'Picked up an extra client' })];
    renderHub({ currentUser: user('seo_agent'), extraNotes: notes });
    expect(screen.getByText('Select a date or date range above to view your Extra Effort notes.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    expect(screen.getByText('Picked up an extra client')).toBeInTheDocument();
  });

  it('edits an extra-effort note and saves the trimmed text', async () => {
    const onUpdateExtraNote = vi.fn().mockResolvedValue(undefined);
    const notes = [extraNote({ id: 'n1', note_text: 'Original text' })];
    renderHub({ currentUser: user('seo_agent'), extraNotes: notes, onUpdateExtraNote });
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    fireEvent.click(screen.getByTitle('Edit this note'));
    const textarea = screen.getByDisplayValue('Original text');
    fireEvent.change(textarea, { target: { value: '  Updated text  ' } });
    fireEvent.click(screen.getByText('Save'));
    await vi.waitFor(() =>
      expect(onUpdateExtraNote).toHaveBeenCalledWith('n1', expect.objectContaining({ note_text: 'Updated text' }))
    );
  });

  it('deletes an extra-effort note after confirming', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onDeleteExtraNote = vi.fn().mockResolvedValue(undefined);
    const notes = [extraNote({ id: 'n1' })];
    renderHub({ currentUser: user('seo_agent'), extraNotes: notes, onDeleteExtraNote });
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    fireEvent.click(screen.getByTitle('Delete this note'));
    expect(onDeleteExtraNote).toHaveBeenCalledWith('n1');
  });

  it('does not show edit/delete controls on notes when the handlers are not provided', () => {
    const notes = [extraNote({ id: 'n1' })];
    renderHub({ currentUser: user('seo_agent'), extraNotes: notes });
    fireEvent.click(screen.getAllByText('Select Date / Range')[0]);
    expect(screen.queryByTitle('Edit this note')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete this note')).not.toBeInTheDocument();
  });
});

describe('MyWorkHub — Hard Delete (task permanent delete)', () => {
  it('never shows the delete-task button for a role other than executive/head_of_technical, even with the handler wired', () => {
    const tasks = [task({ id: 't1', assigned_to: 'me', status: 'todo' })];
    renderHub({ currentUser: user('seo_agent'), tasks, onHardDeleteTasks: vi.fn() });
    expect(screen.queryByTitle('Delete Task')).not.toBeInTheDocument();
  });

  it('never shows the delete-task button for executive when the handler is not passed', () => {
    const tasks = [task({ id: 't1', assigned_to: 'me', status: 'todo' })];
    renderHub({ currentUser: user('executive'), tasks });
    expect(screen.queryByTitle('Delete Task')).not.toBeInTheDocument();
  });

  it('shows the delete-task button for executive with the handler wired, and opens the confirm modal naming the task', () => {
    const tasks = [task({ id: 't1', assigned_to: 'me', status: 'todo', title: 'Fix the footer' })];
    renderHub({ currentUser: user('executive'), tasks, onHardDeleteTasks: vi.fn() });
    fireEvent.click(screen.getByTitle('Delete Task'));
    expect(screen.getByText('Delete task permanently?')).toBeInTheDocument();
    expect(screen.getByText('Fix the footer', { selector: 'p' })).toBeInTheDocument();
  });

  it('keeps the confirm button disabled until the literal word DELETE is typed, then calls onHardDeleteTasks', async () => {
    const onHardDeleteTasks = vi.fn().mockResolvedValue(undefined);
    const tasks = [task({ id: 't1', assigned_to: 'me', status: 'todo' })];
    renderHub({ currentUser: user('head_of_technical'), tasks, onHardDeleteTasks });
    fireEvent.click(screen.getByTitle('Delete Task'));
    const confirmButton = screen.getByText('Delete Permanently');
    expect(confirmButton).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('DELETE'), { target: { value: 'DELETE' } });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);
    await vi.waitFor(() => expect(onHardDeleteTasks).toHaveBeenCalledWith(['t1']));
  });

  it('closes the confirm modal without deleting when Cancel is clicked', () => {
    const onHardDeleteTasks = vi.fn();
    const tasks = [task({ id: 't1', assigned_to: 'me', status: 'todo' })];
    renderHub({ currentUser: user('executive'), tasks, onHardDeleteTasks });
    fireEvent.click(screen.getByTitle('Delete Task'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Delete task permanently?')).not.toBeInTheDocument();
    expect(onHardDeleteTasks).not.toHaveBeenCalled();
  });
});

describe('MyWorkHub — My Performance', () => {
  it('opens the performance page for the current user when "My Performance" is clicked, and closes it', () => {
    renderHub({ currentUser: user('seo_agent') });
    expect(screen.queryByTestId('performance-page')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('My Performance'));
    expect(screen.getByTestId('performance-page')).toHaveTextContent('Performance for Sara Ahmed');
    fireEvent.click(screen.getByText('Close performance'));
    expect(screen.queryByTestId('performance-page')).not.toBeInTheDocument();
  });
});
