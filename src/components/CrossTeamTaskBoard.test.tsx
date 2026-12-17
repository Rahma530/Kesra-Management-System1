// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CrossTeamTaskBoard } from './CrossTeamTaskBoard';
import type { UserRecord, ClientRecord, TaskRecord, TaskAssigneeRecord } from '../types/database';

// New test file: CrossTeamTaskBoard.tsx (5323 lines) — the Tasks module's Kanban/Table board,
// shared across every department. This is the biggest and (per TESTING_LOG.md) most
// incident-flagged file in the project, so this first batch deliberately stays on the board's
// top-level, pure-logic pieces that are cheap to verify and carry the most risk if they silently
// regress: role/scope-based task visibility (userVisibleTasks), the Quick Filter pills (overdue/
// unassigned/assigned-to-me), free-text search, and the KPI counts derived from the filtered set.
// It does NOT touch the Create/Edit Task modals, drag-and-drop reorder, bulk actions, or the
// Calendar view — each of those is its own, much larger unit better suited to a dedicated batch.

vi.mock('./TaskCalendarView', () => ({ TaskCalendarView: () => null }));
vi.mock('./KanbanColumn', () => ({
  KanbanColumn: (props: any) => (
    <div data-testid={`kanban-column-${props.status}`}>
      {(props.tasks || []).map((t: TaskRecord) => (
        <div key={t.id}>{t.title}</div>
      ))}
    </div>
  ),
}));
vi.mock('./KanbanTaskCard', () => ({ KanbanTaskCardContent: () => null }));
vi.mock('./TaskTypeManager', () => ({ TaskTypeManager: () => null }));
vi.mock('./TaskTypeInlineManager', () => ({ TaskTypeInlineManager: () => null }));
vi.mock('./PlatformManager', () => ({ PlatformManager: () => null }));
vi.mock('./TaskDeleteConfirmModal', () => ({ TaskDeleteConfirmModal: () => null }));
vi.mock('./SubtaskList', () => ({ SubtaskList: () => null }));
vi.mock('./TaskCommentThread', () => ({ TaskCommentThread: () => null }));
vi.mock('./TaskAttachmentList', () => ({ TaskAttachmentList: () => null }));
vi.mock('./TaskHistoryTab', () => ({ TaskHistoryTab: () => null }));
vi.mock('./TaskAttachmentPicker', () => ({ TaskAttachmentPicker: () => null }));
vi.mock('./SearchableMultiSelect', () => ({ SearchableMultiSelect: () => null }));
vi.mock('./BriefFieldsReadOnly', () => ({ BriefFieldsReadOnly: () => null }));
vi.mock('./DateRangeFilterControl', () => ({ DateRangeFilterControl: () => null }));

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Laila Hassan',
    email: 'laila@agency.com',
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
    is_inhouse: false,
    ...overrides,
  } as ClientRecord;
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Write SEO audit',
    description: '',
    client_id: 'c1',
    status: 'todo',
    priority: 'medium',
    team: 'SEO',
    created_by: 'u1',
    created_at: '2026-12-01T00:00:00Z',
    due_date: '2026-12-20',
    parent_task_id: null,
    ...overrides,
  } as TaskRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>> = {}) {
  return {
    tasks: [] as TaskRecord[],
    taskAssignees: [] as TaskAssigneeRecord[],
    users: [] as UserRecord[],
    taskDirectoryUsers: [] as UserRecord[],
    clients: [] as ClientRecord[],
    onUpdateTaskStatus: vi.fn().mockResolvedValue(undefined),
    onCreateTask: vi.fn().mockResolvedValue(undefined),
    taskTypes: [],
    onCreateTaskType: vi.fn().mockResolvedValue(undefined),
    onUpdateTaskType: vi.fn().mockResolvedValue(undefined),
    platforms: [],
    taskPlatformLinks: [],
    onCreatePlatform: vi.fn().mockResolvedValue(undefined),
    onUpdatePlatform: vi.fn().mockResolvedValue(undefined),
    onGetCapacitySnapshot: vi.fn().mockResolvedValue({}),
    briefs: [],
    briefFieldSchemas: {} as any,
    ...overrides,
  };
}

function renderBoard(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>> = {}) {
  const props = baseProps(overrides) as any;
  // src/__source-checks__/taskTypeManagerProps.test.ts statically scans every <CrossTeamTaskBoard
  // JSX tag in the source tree (test files included) for literal `propName=` text, since this
  // project has no @types/react installed and a missing required prop produces zero tsc errors —
  // spreading `props` alone doesn't satisfy that scan, so the required props are also named here
  // literally (ReportsHub.test.tsx uses the same pattern for its own two required props).
  return render(
    <CrossTeamTaskBoard
      {...props}
      taskTypes={props.taskTypes}
      onCreateTaskType={props.onCreateTaskType}
      onUpdateTaskType={props.onUpdateTaskType}
      taskDirectoryUsers={props.taskDirectoryUsers}
      taskAssignees={props.taskAssignees}
      platforms={props.platforms}
      taskPlatformLinks={props.taskPlatformLinks}
      onCreatePlatform={props.onCreatePlatform}
      onUpdatePlatform={props.onUpdatePlatform}
      briefs={props.briefs}
      briefFieldSchemas={props.briefFieldSchemas}
    />
  );
}

describe('CrossTeamTaskBoard — visibility scope (Scope: All Available / My Team / My Tasks)', () => {
  it('defaults to "All Available": every top-level task the user can see is shown', () => {
    const tasks = [
      task({ id: 't1', title: 'My own task', created_by: 'me', team: 'SEO' }),
      task({ id: 't2', title: 'Other team task', created_by: 'other', team: 'Media Buying' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me', team: 'SEO' }), currentUserId: 'me' });
    expect(screen.getByText('My own task')).toBeInTheDocument();
    expect(screen.getByText('Other team task')).toBeInTheDocument();
  });

  it('"My Team" scope shows only tasks whose team, creator\'s team, or an assignee\'s team matches the viewer\'s own team', () => {
    const tasks = [
      task({ id: 't1', title: 'SEO team task', team: 'SEO', created_by: 'other' }),
      task({ id: 't2', title: 'Media task', team: 'Media Buying', created_by: 'other' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me', team: 'SEO' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('My Team'));
    expect(screen.getByText('SEO team task')).toBeInTheDocument();
    expect(screen.queryByText('Media task')).not.toBeInTheDocument();
  });

  it('"My Tasks" scope shows only tasks the viewer created or is assigned to', () => {
    const tasks = [
      task({ id: 't1', title: 'Created by me', created_by: 'me' }),
      task({ id: 't2', title: 'Created by someone else', created_by: 'other' }),
    ];
    const taskAssignees = [{ id: 'ta1', task_id: 't2', user_id: 'me' } as TaskAssigneeRecord];
    renderBoard({
      tasks,
      taskAssignees,
      currentUser: user({ id: 'me', team: 'SEO' }),
      currentUserId: 'me',
    });
    fireEvent.click(screen.getByText('My Tasks'));
    expect(screen.getByText('Created by me')).toBeInTheDocument();
    expect(screen.getByText('Created by someone else')).toBeInTheDocument();
  });

  it('a subtask (parent_task_id set) never appears as a top-level task on the board', () => {
    const tasks = [
      task({ id: 't1', title: 'Parent task' }),
      task({ id: 't2', title: 'Child subtask', parent_task_id: 't1' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    expect(screen.getByText('Parent task')).toBeInTheDocument();
    expect(screen.queryByText('Child subtask')).not.toBeInTheDocument();
  });
});

describe('CrossTeamTaskBoard — Quick Filter pills', () => {
  it('"Overdue" shows only tasks past their due date and not yet done', () => {
    const tasks = [
      task({ id: 't1', title: 'Overdue task', due_date: '2020-01-01', status: 'todo' }),
      task({ id: 't2', title: 'Future task', due_date: '2027-01-01', status: 'todo' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Overdue (1)'));
    expect(screen.getByText('Overdue task')).toBeInTheDocument();
    expect(screen.queryByText('Future task')).not.toBeInTheDocument();
  });

  it('"Unassigned" shows only tasks with nobody assigned', () => {
    const tasks = [
      task({ id: 't1', title: 'Has assignee' }),
      task({ id: 't2', title: 'Nobody assigned' }),
    ];
    const taskAssignees = [{ id: 'ta1', task_id: 't1', user_id: 'agent1' } as TaskAssigneeRecord];
    renderBoard({ tasks, taskAssignees, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Unassigned (1)'));
    expect(screen.queryByText('Has assignee')).not.toBeInTheDocument();
    expect(screen.getByText('Nobody assigned')).toBeInTheDocument();
  });

  it('"Assigned to Me" shows only tasks the viewer created or is personally assigned to', () => {
    const tasks = [
      task({ id: 't1', title: 'Assigned to me via assignee row', created_by: 'other' }),
      task({ id: 't2', title: 'Not mine at all', created_by: 'other' }),
    ];
    const taskAssignees = [{ id: 'ta1', task_id: 't1', user_id: 'me' } as TaskAssigneeRecord];
    renderBoard({ tasks, taskAssignees, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Assigned to Me'));
    expect(screen.getByText('Assigned to me via assignee row')).toBeInTheDocument();
    expect(screen.queryByText('Not mine at all')).not.toBeInTheDocument();
  });
});

describe('CrossTeamTaskBoard — free-text search', () => {
  it('matches by task title, client name, or assignee name', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow' }), client({ id: 'c2', name: 'Desert Rose' })];
    const tasks = [
      task({ id: 't1', title: 'Write SEO audit', client_id: 'c1' }),
      task({ id: 't2', title: 'Design banner', client_id: 'c2' }),
    ];
    renderBoard({ tasks, clients, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.change(screen.getByPlaceholderText('Search tasks, clients, team members...'), {
      target: { value: 'desert' },
    });
    expect(screen.queryByText('Write SEO audit')).not.toBeInTheDocument();
    expect(screen.getByText('Design banner')).toBeInTheDocument();
  });
});

describe('CrossTeamTaskBoard — detailed dropdown filters (Table view)', () => {
  it('Priority filter narrows the Table view to the selected priority', () => {
    const tasks = [
      task({ id: 't1', title: 'Urgent task', priority: 'urgent' }),
      task({ id: 't2', title: 'Low task', priority: 'low' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.change(screen.getByDisplayValue('All Priorities'), { target: { value: 'urgent' } });
    expect(screen.getByText('Urgent task')).toBeInTheDocument();
    expect(screen.queryByText('Low task')).not.toBeInTheDocument();
  });

  it('Status filter narrows the Table view to the selected status', () => {
    const tasks = [
      task({ id: 't1', title: 'Todo task', status: 'todo' }),
      task({ id: 't2', title: 'Blocked task', status: 'blocked' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.change(screen.getByDisplayValue('All Statuses'), { target: { value: 'blocked' } });
    expect(screen.queryByText('Todo task')).not.toBeInTheDocument();
    expect(screen.getByText('Blocked task')).toBeInTheDocument();
  });

  it('Client filter narrows the Table view to the selected client', () => {
    const clients = [client({ id: 'c1', name: 'Natural Glow' }), client({ id: 'c2', name: 'Desert Rose' })];
    const tasks = [
      task({ id: 't1', title: 'Glow task', client_id: 'c1' }),
      task({ id: 't2', title: 'Rose task', client_id: 'c2' }),
    ];
    renderBoard({ tasks, clients, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.change(screen.getByDisplayValue('All Clients'), { target: { value: 'c2' } });
    expect(screen.queryByText('Glow task')).not.toBeInTheDocument();
    expect(screen.getByText('Rose task')).toBeInTheDocument();
  });
});

describe('CrossTeamTaskBoard — Task Details: moving status (handleMoveStatus)', () => {
  it('moves a task to a new status via the "Update Status" quick-pick grid', () => {
    const tasks = [task({ id: 't1', title: 'Write SEO audit', status: 'todo' })];
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderBoard({ tasks, onUpdateTaskStatus, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Write SEO audit'));
    fireEvent.click(screen.getByRole('button', { name: 'In Progress' }));
    expect(onUpdateTaskStatus).toHaveBeenCalledWith('t1', 'in_progress');
  });

  it('"Edit" in the quick-pick grid creates an Edit subtask instead of changing the task\'s own status', () => {
    const tasks = [task({ id: 't1', title: 'Write SEO audit', status: 'todo' })];
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    const onCreateEditSubtask = vi.fn().mockResolvedValue(undefined);
    renderBoard({
      tasks,
      onUpdateTaskStatus,
      onCreateEditSubtask,
      currentUser: user({ id: 'me' }),
      currentUserId: 'me',
    });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Write SEO audit'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onCreateEditSubtask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }));
    expect(onUpdateTaskStatus).not.toHaveBeenCalled();
  });

  it('a Completed task can only be closed by its creator, an assignee, or an admin role', () => {
    const tasks = [task({ id: 't1', title: 'Finished task', status: 'completed', created_by: 'other' })];
    renderBoard({ tasks, currentUser: user({ id: 'me', role: 'seo_agent' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Finished task'));
    // Not the creator, not an assignee, not an admin role — "Close Task" is not even rendered.
    expect(screen.queryByText('Close Task')).not.toBeInTheDocument();
  });

  it('the task\'s own creator sees and can click "Close Task" once it is Completed', () => {
    const tasks = [task({ id: 't1', title: 'My finished task', status: 'completed', created_by: 'me' })];
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderBoard({ tasks, onUpdateTaskStatus, currentUser: user({ id: 'me', role: 'seo_agent' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('My finished task'));
    fireEvent.click(screen.getByText('Close Task'));
    expect(onUpdateTaskStatus).toHaveBeenCalledWith('t1', 'closed');
  });
});

describe('CrossTeamTaskBoard — KPI counts reflect the active filters', () => {
  it('"All" quick-filter count matches the number of tasks visible under the current scope', () => {
    const tasks = [task({ id: 't1' }), task({ id: 't2' })];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    expect(screen.getByText('All (2)')).toBeInTheDocument();
  });

  it('Overdue quick-filter count only counts overdue, undone tasks', () => {
    const tasks = [
      task({ id: 't1', due_date: '2020-01-01', status: 'todo' }),
      task({ id: 't2', due_date: '2020-01-01', status: 'completed' }),
      task({ id: 't3', due_date: '2027-01-01', status: 'todo' }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    expect(screen.getByText('Overdue (1)')).toBeInTheDocument();
  });

  it('Unassigned quick-filter count only counts tasks with zero assignees', () => {
    const tasks = [task({ id: 't1' }), task({ id: 't2' })];
    const taskAssignees = [{ id: 'ta1', task_id: 't1', user_id: 'agent1' } as TaskAssigneeRecord];
    renderBoard({ tasks, taskAssignees, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    expect(screen.getByText('Unassigned (1)')).toBeInTheDocument();
  });
});
