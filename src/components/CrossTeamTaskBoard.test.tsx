// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import type { DndContextProps, DragEndEvent } from '@dnd-kit/core';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { CrossTeamTaskBoard } from './CrossTeamTaskBoard';
import {
  clearTaskCreateRecovery, createTaskRecovery, readTaskCreateRecovery, saveTaskCreateRecovery,
  type RecoveryAttachment,
} from '../lib/taskCreateRecovery';
import { GENERIC_OTHER_TASK_TYPE_ID } from '../lib/taskTypePoints';
import { getOperationalTeams, type AssignableEmployee } from '../lib/departmentStaffing';
import type { UserRecord, ClientRecord, TaskRecord, TaskAssigneeRecord, TaskTypeRecord } from '../types/database';

const {
  captureDragContext, fetchAssignableEmployees, fetchTaskEvents, fetchLegacyTaskActivities, fetchLegacyTaskAssigneeLog,
} = vi.hoisted(() => ({
  captureDragContext: vi.fn<(props: DndContextProps) => void>(),
  fetchAssignableEmployees: vi.fn(async (_team: string): Promise<AssignableEmployee[]> => []),
  fetchTaskEvents: vi.fn<typeof import('../lib/taskOperations').fetchTaskEvents>(),
  fetchLegacyTaskActivities: vi.fn<typeof import('../lib/taskOperations').fetchLegacyTaskActivities>(),
  fetchLegacyTaskAssigneeLog: vi.fn<typeof import('../lib/taskOperations').fetchLegacyTaskAssigneeLog>(),
}));

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...original,
    DndContext: (props: DndContextProps) => {
      captureDragContext(props);
      return <original.DndContext {...props} />;
    },
  };
});
vi.mock('../lib/departmentStaffing', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/departmentStaffing')>(),
  fetchAssignableEmployees,
}));
vi.mock('../lib/taskOperations', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/taskOperations')>(),
  fetchTaskEvents,
  fetchLegacyTaskActivities,
  fetchLegacyTaskAssigneeLog,
}));
vi.mock('./TaskCalendarView', () => ({ TaskCalendarView: () => null }));
vi.mock('./KanbanColumn', () => ({
  KanbanColumn: (props: any) => (
    <div data-testid={`kanban-column-${props.column.id}`} data-reorder-enabled={props.canReorder}>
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
vi.mock('./SubtaskList', () => ({ SubtaskList: () => null }));
vi.mock('./TaskCommentThread', () => ({ TaskCommentThread: () => null }));
vi.mock('./TaskAttachmentList', () => ({ TaskAttachmentList: () => null }));
vi.mock('./TaskAttachmentPicker', () => ({ TaskAttachmentPicker: () => null }));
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

describe('CrossTeamTaskBoard — "Date:" range filter (2026-12-27: due_date dropped entirely)', () => {
  // Goal: confirm due_date no longer takes part in this filter's condition at all (owner-requested
  // 2026-12-27 — due_date is an unreliable, rarely-edited placeholder, so even a correctly-entered
  // one shouldn't decide whether a task is "in range"). The filter now matches on created_at (when
  // the task was registered, whatever status/column it's in now) OR completed_at (when it was
  // actually delivered) — never due_date. Fixed system time so the default "This Month" preset
  // resolves to a known, deterministic range.
  beforeAll(() => vi.setSystemTime(new Date(2026, 11, 15))); // 2026-12-15 (This Month = Dec 1-31)
  afterAll(() => vi.useRealTimers());

  it('a task created this month is shown even though its due_date falls in a completely different month', () => {
    const tasks = [
      task({
        id: 't1', title: 'Created in range, due far outside it',
        created_at: '2026-12-05T00:00:00Z', due_date: '2027-06-01', status: 'todo',
      }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Any Date')); // activates the default "This Month" preset
    expect(screen.getByText('Created in range, due far outside it')).toBeInTheDocument();
  });

  it('a still-open task with a due_date inside this month but created in an earlier month is NOT shown (due_date is no longer a match condition)', () => {
    const tasks = [
      task({
        id: 't1', title: 'Due in range, but created last month and still open',
        created_at: '2026-11-02T00:00:00Z', due_date: '2026-12-20', status: 'todo', completed_at: null,
      }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Any Date'));
    expect(screen.queryByText('Due in range, but created last month and still open')).not.toBeInTheDocument();
  });

  it('a task completed this month is still shown even if it was created in an earlier month (completed_at match preserved)', () => {
    const tasks = [
      task({
        id: 't1', title: 'Created earlier, completed this month',
        created_at: '2026-10-01T00:00:00Z', due_date: '2026-10-05', status: 'completed',
        completed_at: '2026-12-10T12:00:00Z',
      }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Any Date'));
    expect(screen.getByText('Created earlier, completed this month')).toBeInTheDocument();
  });

  it('a task created and due entirely outside this month, and not completed, is excluded', () => {
    const tasks = [
      task({
        id: 't1', title: 'Fully out of range',
        created_at: '2026-09-01T00:00:00Z', due_date: '2026-09-10', status: 'todo', completed_at: null,
      }),
    ];
    renderBoard({ tasks, currentUser: user({ id: 'me' }), currentUserId: 'me' });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Any Date'));
    expect(screen.queryByText('Fully out of range')).not.toBeInTheDocument();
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

const formUser = user({ id: 'form-user' });
const secondClient = client({ id: 'c2', name: 'Desert Rose' });

function renderTaskWorkflow(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>> = {}) {
  renderBoard({ clients: [client(), secondClient], currentUser: formUser, currentUserId: formUser.id, ...overrides });
}

function taskForm(heading: string) {
  return within(screen.getByRole('heading', { name: heading }).closest('div.space-y-4')!);
}

function field(form: ReturnType<typeof within>, label: string) {
  return within(form.getByText(label, { selector: 'label' }).parentElement!);
}

function change(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

function fillNewTask(form: ReturnType<typeof within>) {
  change(form.getByPlaceholderText('e.g., SEO Technical Audit or Campaign Launch'), '  Review landing page  ');
  change(form.getByPlaceholderText('Provide technical specifications and deliverables...'), '  Check redirects  ');
  const dueDate = field(form, 'Due Date:').getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/);
  change(dueDate, '2027-01-22');
}

function chooseClients(form: ReturnType<typeof within>, ...names: string[]) {
  fireEvent.click(form.getByRole('button', { name: 'Select clients…' }));
  const list = within(screen.getByRole('listbox'));
  names.forEach((name) => fireEvent.click(list.getByRole('option', { name: new RegExp(name) })));
  fireEvent.keyDown(list.getByRole('textbox'), { key: 'Escape' });
}

const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeAll(() => {
  if (!scrollIntoView) {
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  }
});

afterAll(() => {
  if (!scrollIntoView) Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

afterEach(() => {
  clearTaskCreateRecovery(formUser.id);
  captureDragContext.mockClear();
  fetchAssignableEmployees.mockReset();
  fetchTaskEvents.mockReset();
  fetchLegacyTaskActivities.mockReset();
  fetchLegacyTaskAssigneeLog.mockReset();
  vi.restoreAllMocks();
});

describe('CrossTeamTaskBoard — task history and Done Link', () => {
  const taskTitle = 'Audit delivery';
  const taskId = 'audit';
  const event = {
    id: 'event', task_id: taskId, actor_id: null, event_type: 'status_changed' as const,
    old_value: 'todo', new_value: 'in_progress', created_at: '2026-12-03T12:00:00Z',
  };
  const activity = {
    id: 'activity', user_id: 'author', action_type: 'complete' as const, target_type: 'task' as const,
    target_id: taskId, target_name: taskTitle, created_at: '2026-12-02T12:00:00Z',
  };

  function openDetails(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>> = {}, taskFields: Partial<TaskRecord> = {}) {
    renderTaskWorkflow({ tasks: [task({ id: taskId, title: taskTitle, ...taskFields })], initialOpenTaskId: taskId, ...overrides });
    return taskForm(taskTitle);
  }

  it('loads both histories only after opening History and retries the event feed independently', async () => {
    fetchTaskEvents.mockRejectedValueOnce(new Error('Task event feed unavailable')).mockResolvedValueOnce([event]);
    fetchLegacyTaskActivities.mockResolvedValue([activity]);
    fetchLegacyTaskAssigneeLog.mockResolvedValue([]);
    const details = openDetails();
    expect(fetchTaskEvents).not.toHaveBeenCalled();
    expect(fetchLegacyTaskActivities).not.toHaveBeenCalled();
    expect(fetchLegacyTaskAssigneeLog).not.toHaveBeenCalled();

    fireEvent.click(details.getByRole('button', { name: 'History' }));
    expect(await details.findByText('Task event feed unavailable')).toBeInTheDocument();
    expect(await details.findByText('Task completed')).toBeInTheDocument();
    expect(fetchTaskEvents).toHaveBeenCalledExactlyOnceWith(taskId);
    expect(fetchLegacyTaskActivities).toHaveBeenCalledExactlyOnceWith(taskId);
    expect(fetchLegacyTaskAssigneeLog).toHaveBeenCalledExactlyOnceWith(taskId);
    fireEvent.click(details.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await details.findByText(/غيّر الحالة من To Do إلى In Progress/)).toBeInTheDocument();
    expect(details.getByText('Task completed')).toBeInTheDocument();
    expect(fetchTaskEvents.mock.calls).toEqual([[taskId], [taskId]]);
    expect(fetchLegacyTaskActivities).toHaveBeenCalledTimes(1);
    expect(fetchLegacyTaskAssigneeLog).toHaveBeenCalledTimes(1);
  });

  it('keeps the event feed visible and reloads both legacy sources on legacy retry', async () => {
    fetchTaskEvents.mockResolvedValue([event]);
    fetchLegacyTaskActivities.mockResolvedValue([activity]);
    fetchLegacyTaskAssigneeLog.mockRejectedValueOnce(new Error('Older history unavailable')).mockResolvedValueOnce([]);
    const details = openDetails();
    fireEvent.click(details.getByRole('button', { name: 'History' }));
    expect(await details.findByText('Older history unavailable')).toBeInTheDocument();
    expect(await details.findByText(/غيّر الحالة من To Do إلى In Progress/)).toBeInTheDocument();

    fireEvent.click(details.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await details.findByText('Task completed')).toBeInTheDocument();
    expect(fetchTaskEvents).toHaveBeenCalledExactlyOnceWith(taskId);
    expect(fetchLegacyTaskActivities.mock.calls).toEqual([[taskId], [taskId]]);
    expect(fetchLegacyTaskAssigneeLog.mock.calls).toEqual([[taskId], [taskId]]);
  });

  it('ignores a pending history response after leaving and reopening History', async () => {
    let finishFirstRequest!: (rows: [typeof event]) => void;
    fetchTaskEvents
      .mockReturnValueOnce(new Promise((resolve) => { finishFirstRequest = resolve; }))
      .mockResolvedValueOnce([]);
    fetchLegacyTaskActivities.mockResolvedValue([]);
    fetchLegacyTaskAssigneeLog.mockResolvedValue([]);
    const details = openDetails();
    fireEvent.click(details.getByRole('button', { name: 'History' }));
    expect(await details.findByText('جارٍ تحميل السجل...')).toBeInTheDocument();
    fireEvent.click(details.getByRole('button', { name: 'Details' }));
    fireEvent.click(details.getByRole('button', { name: 'History' }));
    expect(await details.findByText('لا يوجد سجل بعد')).toBeInTheDocument();
    await act(async () => { finishFirstRequest([event]); });
    expect(details.getByText('لا يوجد سجل بعد')).toBeInTheDocument();
    expect(details.queryByText(/غيّر الحالة من To Do إلى In Progress/)).not.toBeInTheDocument();
    expect(fetchTaskEvents.mock.calls).toEqual([[taskId], [taskId]]);
  });

  it('saves trimmed multiline deliverable links and clears them with a null update', async () => {
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    const firstLink = 'https://files.example/brief';
    const secondLink = 'https://files.example/delivery';
    const details = openDetails({ onUpdateTask }, { status: 'in_progress' });
    const input = details.getByPlaceholderText(/Link\(s\) to the finished work/);
    const links = within(input.parentElement!.parentElement!);
    expect(links.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    change(input, `  ${firstLink}\n\n${secondLink}  `);
    fireEvent.click(links.getByRole('button', { name: 'Save' }));
    expect(await links.findByRole('link', { name: firstLink })).toHaveAttribute('href', firstLink);
    expect(links.getByRole('link', { name: secondLink })).toHaveAttribute('href', secondLink);
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith(taskId, { done_link: `${firstLink}\n\n${secondLink}` });

    change(input, '   ');
    fireEvent.click(links.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(links.queryByRole('link')).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenLastCalledWith(taskId, { done_link: null });
  });

  it('keeps saved deliverable links visible and read-only on closed tasks', () => {
    const onUpdateTask = vi.fn();
    const link = 'https://files.example/final';
    const details = openDetails({ onUpdateTask }, { status: 'closed', done_link: link });
    const input = details.getByPlaceholderText(/Link\(s\) to the finished work/);
    const links = within(input.parentElement!.parentElement!);
    expect(input).toBeDisabled();
    expect(links.getByRole('link', { name: link })).toHaveAttribute('href', link);
    expect(links.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(onUpdateTask).not.toHaveBeenCalled();
  });
});

describe('CrossTeamTaskBoard — task creation', () => {
  it('requires a client selection and submits just the explicitly selected clients', async () => {
    const onCreateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ onCreateTask });
    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    const form = taskForm('Create New Task');
    const submit = form.getByRole('button', { name: 'Create Task' });

    fillNewTask(form);
    fireEvent.click(submit);
    expect(form.getAllByText(/at least one client/)[0]).toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();

    chooseClients(form, 'Desert Rose');
    fireEvent.click(submit);
    expect(await screen.findByText('1 task copy was created successfully.')).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      clientIds: ['c2'], parentTaskId: null, title: 'Review landing page',
      description: 'Check redirects', dueDate: '2027-01-22', status: undefined,
    }));
  });

  it('requires an explanation for the generic Other type when no configured option matches the task', async () => {
    const onCreateTask = vi.fn().mockResolvedValue(undefined);
    const roleType: TaskTypeRecord = {
      id: 'audit', label: 'SEO audit type', scope_type: 'role', scope_value: 'seo_agent',
      is_other: false, is_active: true, sort_order: 0, points: 1,
    };
    renderTaskWorkflow({ onCreateTask, taskTypes: [roleType], taskDirectoryUsers: [formUser] });
    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    const form = taskForm('Create New Task');
    const submit = form.getByRole('button', { name: 'Create Task' });
    fillNewTask(form);
    chooseClients(form, 'Natural Glow');

    fireEvent.click(submit);
    expect(form.getAllByText('Task Type is required for this team.')[0]).toBeInTheDocument();
    expect(form.queryByRole('option', { name: roleType.label })).not.toBeInTheDocument();
    change(form.getByDisplayValue('-- Select a Task Type --'), GENERIC_OTHER_TASK_TYPE_ID);
    expect(form.getByPlaceholderText('e.g., SEO Technical Audit or Campaign Launch')).toHaveValue('  Review landing page  ');
    fireEvent.submit(submit.closest('form')!);
    expect(form.getAllByText(/Please specify the task type/)[0]).toBeInTheDocument();
    expect(onCreateTask).not.toHaveBeenCalled();

    change(form.getByPlaceholderText('Describe the task type...'), '  Redirect review  ');
    fireEvent.click(submit);
    expect(await screen.findByText('1 task copy was created successfully.')).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      taskType: GENERIC_OTHER_TASK_TYPE_ID, taskTypeOther: 'Redirect review', title: 'Review landing page',
    }));
  });

  it('creates a subtask with the parent client and task ID', async () => {
    const onCreateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ tasks: [task({ client_id: 'c2' })], onCreateTask });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Write SEO audit'));
    fireEvent.click(screen.getByRole('button', { name: 'Add Subtask' }));
    const form = taskForm('Add Subtask');

    expect(form.getByText('Desert Rose')).toBeInTheDocument();
    expect(form.queryByRole('button', { name: 'Select clients…' })).not.toBeInTheDocument();
    fillNewTask(form);
    fireEvent.click(form.getByRole('button', { name: 'Create Task' }));
    expect(await screen.findByText('Subtask created successfully.')).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      clientIds: ['c2'], parentTaskId: 't1', team: 'SEO',
    }));
  });

  it('resumes a failed multi-client batch using the original ID and locked fields', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onCreateTask = vi.fn()
      .mockRejectedValueOnce(new Error('Save unavailable'))
      .mockImplementation(async ({ batchId }) => clearTaskCreateRecovery(formUser.id, batchId));
    renderTaskWorkflow({ onCreateTask });
    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    const form = taskForm('Create New Task');
    fillNewTask(form);
    chooseClients(form, 'Natural Glow', 'Desert Rose');
    fireEvent.click(form.getByRole('button', { name: 'Create Task' }));

    expect((await form.findAllByText('Failed to create task: Save unavailable'))[0]).toBeInTheDocument();
    const savedBatch = readTaskCreateRecovery(formUser.id);
    expect(savedBatch).toEqual(expect.objectContaining({
      batchId: expect.any(String), input: expect.objectContaining({ clientIds: ['c1', 'c2'] }),
    }));
    fireEvent.click(form.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume batch' }));
    const resumed = taskForm('Create New Task');
    const title = resumed.getByPlaceholderText('e.g., SEO Technical Audit or Campaign Launch');
    expect(title).toBeDisabled();
    expect(title).toHaveValue('Review landing page');

    fireEvent.click(resumed.getByRole('button', { name: 'Create Task' }));
    expect(await screen.findByText('2 task copies were created successfully.')).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledTimes(2);
    expect(onCreateTask.mock.calls[1][0]).toEqual(onCreateTask.mock.calls[0][0]);
    expect(readTaskCreateRecovery(formUser.id)).toBeNull();
  });
});

describe('CrossTeamTaskBoard — task dialogs and batch recovery', () => {
  function closeCreateHeader(heading: string) {
    const header = screen.getByRole('heading', { name: heading }).parentElement!.parentElement!;
    fireEvent.click(within(header).getByRole('button', { name: '' }));
  }

  async function seedIncompleteBatch(attachments: RecoveryAttachment[] = []) {
    const recovery = await createTaskRecovery(formUser.id, {
      batchId: 'incomplete-batch', clientIds: ['c1', 'c2'], assigneeIds: [],
      title: 'Restore an unfinished audit', description: 'Review the original deliverables',
      team: 'SEO', dueDate: '2027-01-22', priority: 'medium', estimatedHours: 3, attachments: [],
    });
    saveTaskCreateRecovery({ ...recovery, confirmedClientIds: ['c1'], attachments });
    return recovery.batchId;
  }

  it('closes task details and can later open the edit form for the same task', () => {
    renderTaskWorkflow({ tasks: [task({ description: 'Original deliverables' })] });
    fireEvent.click(screen.getByText('Task List'));
    const rowTitle = within(screen.getByRole('table')).getByText('Write SEO audit');
    fireEvent.click(rowTitle);
    fireEvent.click(taskForm('Write SEO audit').getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('heading', { name: 'Write SEO audit' })).not.toBeInTheDocument();

    fireEvent.click(rowTitle);
    fireEvent.click(taskForm('Write SEO audit').getByRole('button', { name: 'Edit Task' }));
    expect(screen.queryByRole('heading', { name: 'Write SEO audit' })).not.toBeInTheDocument();
    const edit = taskForm('Edit Task');
    expect(field(edit, 'Task Title:').getByRole('textbox')).toHaveValue('Write SEO audit');
    expect(edit.getByDisplayValue('Original deliverables')).toBeInTheDocument();
  });

  it('closes an unsaved subtask from the header and reopens the normal create form', () => {
    const onCreateTask = vi.fn();
    renderTaskWorkflow({ tasks: [task({ client_id: 'c2' })], onCreateTask });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(within(screen.getByRole('table')).getByText('Write SEO audit'));
    fireEvent.click(taskForm('Write SEO audit').getByRole('button', { name: 'Add Subtask' }));
    expect(taskForm('Add Subtask').getByText('Desert Rose')).toBeInTheDocument();

    closeCreateHeader('Add Subtask');
    expect(screen.queryByRole('heading', { name: 'Add Subtask' })).not.toBeInTheDocument();
    fireEvent.click(taskForm('Write SEO audit').getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    fireEvent.click(field(taskForm('Create New Task'), 'Clients:').getByRole('button', { expanded: false }));
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /Natural Glow/ })).toBeInTheDocument();
    expect(readTaskCreateRecovery(formUser.id)).toBeNull();
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it.each([
    { position: 'top', index: 0 },
    { position: 'bottom', index: 1 },
  ])('clears both copies of the validation error using the $position dismiss button', ({ index }) => {
    const onCreateTask = vi.fn();
    renderTaskWorkflow({ onCreateTask });
    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    const form = taskForm('Create New Task');
    fillNewTask(form);
    fireEvent.click(form.getByRole('button', { name: 'Create Task' }));
    const errors = form.getAllByText(/at least one client/);
    expect(errors).toHaveLength(2);

    const errorBanner = errors[index].parentElement!.parentElement!;
    fireEvent.click(within(errorBanner).getByRole('button'));
    expect(form.queryByText(/at least one client/)).not.toBeInTheDocument();
    expect(form.getByPlaceholderText('e.g., SEO Technical Audit or Campaign Launch')).toHaveValue('  Review landing page  ');
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it('preserves a partial batch when discard is declined and clears it after confirmation', async () => {
    const batchId = await seedIncompleteBatch();
    const confirmDiscard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const onCreateTask = vi.fn();
    renderTaskWorkflow({ onCreateTask });
    expect(screen.getByText(/1 of 2 client copies are confirmed complete/)).toBeInTheDocument();

    const discard = screen.getByRole('button', { name: 'Discard recovery' });
    fireEvent.click(discard);
    expect(screen.getByRole('button', { name: 'Resume batch' })).toBeInTheDocument();
    expect(readTaskCreateRecovery(formUser.id)).toMatchObject({ batchId, confirmedClientIds: ['c1'] });
    fireEvent.click(discard);
    expect(confirmDiscard).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Resume batch' })).not.toBeInTheDocument();
    expect(readTaskCreateRecovery(formUser.id)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    expect(field(taskForm('Create New Task'), 'Clients:').getByRole('button')).toBeEnabled();
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it('requires the missing original attachment and preserves the batch when the header closes recovery', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const attachment = {
      size: 8, type: 'application/pdf', lastModified: 0, sha256: 'a'.repeat(64),
    };
    const batchId = await seedIncompleteBatch([
      { ...attachment, id: 'pending', name: 'audit.pdf', status: 'metadata_retry' },
      { ...attachment, id: 'confirmed', name: 'notes.pdf', status: 'confirmed' },
    ]);
    const onCreateTask = vi.fn();
    renderTaskWorkflow({ onCreateTask });
    fireEvent.click(screen.getByRole('button', { name: 'Resume batch' }));
    const form = taskForm('Create New Task');
    expect(form.getByText('Re-select exactly: audit.pdf (safe metadata retry pending)')).toBeInTheDocument();
    expect(form.queryByText(/Re-select exactly: notes.pdf/)).not.toBeInTheDocument();
    fireEvent.click(form.getByRole('button', { name: 'Create Task' }));
    expect(await form.findAllByText(/Re-select the original attachment files: audit.pdf/)).toHaveLength(2);
    expect(onCreateTask).not.toHaveBeenCalled();

    closeCreateHeader('Create New Task');
    expect(screen.getByText(/1 of 2 client copies are confirmed complete/)).toBeInTheDocument();
    expect(readTaskCreateRecovery(formUser.id)).toMatchObject({ batchId, confirmedClientIds: ['c1'] });
    fireEvent.click(screen.getByRole('button', { name: 'Resume batch' }));
    const title = taskForm('Create New Task').getByDisplayValue('Restore an unfinished audit');
    expect(title).toBeDisabled();
  });
});

describe('CrossTeamTaskBoard — scheduling suggestions in task forms', () => {
  const designer: AssignableEmployee = {
    id: 'designer', name: 'Creative Designer', role: 'graphic_designer', team: 'Creative & Design', capacity_limit: 6,
  };
  const editor: AssignableEmployee = {
    ...designer, id: 'editor', name: 'Creative Editor', role: 'video_editor',
  };
  const today = '2026-12-20';
  const originalDueDate = '2027-01-22';

  function openCreateForm() {
    fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
    const form = taskForm('Create New Task');
    fillNewTask(form);
    change(field(form, 'Team:').getByRole('combobox'), designer.team!);
    return form;
  }

  async function selectCreativeAssignees(form: ReturnType<typeof within>, ...names: string[]) {
    fireEvent.click(form.getByRole('button', { name: 'Select assignees…' }));
    const list = within(screen.getByRole('listbox'));
    for (const name of names) {
      fireEvent.click(await list.findByRole('option', { name: new RegExp(name) }));
    }
    fireEvent.keyDown(list.getByRole('textbox'), { key: 'Escape' });
  }

  function openEditForm(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>>) {
    renderTaskWorkflow({
      tasks: [task({
        team: designer.team!, description: 'Prepare creative assets', assigned_to: designer.id,
        due_date: originalDueDate, estimated_hours: 3,
      })],
      taskDirectoryUsers: [user(designer)],
      ...overrides,
    });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(within(screen.getByRole('table')).getByTitle('Edit Task'));
    return taskForm('Edit Task');
  }

  it('prefills the date for a multi-client batch using the busiest creative assignee and allows a manual override', async () => {
    fetchAssignableEmployees.mockResolvedValue([designer, editor]);
    const onGetServerToday = vi.fn().mockResolvedValue(today);
    const onGetUserScheduleLoad = vi.fn(async (id: string) => ({
      loadByDate: { [today]: id === editor.id ? 3 : 1 },
      carriedOverCount: id === editor.id ? 1 : 0,
    }));
    const onCreateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ onGetServerToday, onGetUserScheduleLoad, onCreateTask });
    const form = openCreateForm();
    chooseClients(form, 'Natural Glow');
    await selectCreativeAssignees(form, designer.name, editor.name);

    const suggestion = await form.findByText(/most loaded of 2 creative assignees/);
    expect(suggestion).toHaveTextContent(editor.name);
    expect(suggestion).not.toHaveTextContent(/at or near/);
    fireEvent.click(form.getByRole('button', { name: /Natural Glow/ }));
    const clients = within(screen.getByRole('listbox'));
    fireEvent.click(clients.getByRole('option', { name: /Desert Rose/ }));
    fireEvent.keyDown(clients.getByRole('textbox'), { key: 'Escape' });

    const batchSuggestion = await form.findByText(/at or near the 6\/day limit once these copies are added/);
    expect(batchSuggestion).toHaveTextContent('Creating 2 copies (one per client), all on this date.');
    expect(batchSuggestion).toHaveTextContent('1 overdue open task carried over.');
    expect(onGetUserScheduleLoad).toHaveBeenCalledWith(designer.id, today, '2027-02-18');
    expect(onGetUserScheduleLoad).toHaveBeenCalledWith(editor.id, today, '2027-02-18');
    const dueDate = field(form, 'Due Date:').getByDisplayValue(today);
    const hours = field(form, 'Estimated Hours:').getByRole('spinbutton');
    expect(hours).toHaveValue(1.33);

    change(dueDate, originalDueDate);
    change(hours, '2.5');
    fireEvent.click(form.getByRole('button', { name: 'Create Task' }));
    expect(await screen.findByText('2 task copies were created successfully.')).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      clientIds: ['c1', 'c2'], assigneeIds: [designer.id, editor.id], dueDate: originalDueDate, estimatedHours: 2.5,
    }));
  });

  it('keeps the manually entered date and permits creation when the schedule load fails', async () => {
    fetchAssignableEmployees.mockResolvedValue([designer]);
    const onGetServerToday = vi.fn().mockResolvedValue(today);
    const onGetUserScheduleLoad = vi.fn().mockRejectedValue(new Error('Schedule load failed'));
    const onCreateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ onGetServerToday, onGetUserScheduleLoad, onCreateTask });
    const form = openCreateForm();
    chooseClients(form, 'Natural Glow');
    await selectCreativeAssignees(form, designer.name);

    expect(await form.findByText('Schedule suggestion unavailable: Schedule load failed')).toBeInTheDocument();
    expect(field(form, 'Due Date:').getByDisplayValue(originalDueDate)).toBeInTheDocument();
    fireEvent.click(form.getByRole('button', { name: 'Create Task' }));
    expect(await screen.findByText('1 task copy was created successfully.')).toBeInTheDocument();
    expect(onCreateTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ dueDate: originalDueDate }));
  });

  it.each([
    { action: 'keeps the original date without applying', apply: false, dueDate: originalDueDate, hours: 3 },
    { action: 'writes the suggested date and hours after applying', apply: true, dueDate: today, hours: 1.33 },
  ])('$action when editing a task', async ({ apply, dueDate, hours }) => {
    const onGetServerToday = vi.fn().mockResolvedValue(today);
    const onGetUserScheduleLoad = vi.fn().mockResolvedValue({ loadByDate: {}, carriedOverCount: 2 });
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    const form = openEditForm({ onGetServerToday, onGetUserScheduleLoad, onUpdateTask });

    const suggestion = await form.findByText(/Suggested: 2026-12-20, 1\.33h/);
    expect(suggestion).toHaveTextContent('2 overdue open tasks carried over.');
    const dueDateInput = field(form, 'Due Date:').getByDisplayValue(originalDueDate);
    const hoursInput = field(form, 'Estimated Hours:').getByRole('spinbutton');
    expect(hoursInput).toHaveValue(3);
    expect(onUpdateTask).not.toHaveBeenCalled();

    if (apply) fireEvent.click(form.getByRole('button', { name: 'Use suggestion' }));
    expect(dueDateInput).toHaveValue(dueDate);
    expect(hoursInput).toHaveValue(hours);
    fireEvent.click(form.getByRole('button', { name: 'Update Task' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Task' })).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith('t1', expect.objectContaining({
      due_date: dueDate, estimated_hours: hours,
    }), [designer.id], [], []);
  });

  it('leaves existing scheduling fields editable when the server date is unavailable', async () => {
    const onGetServerToday = vi.fn().mockRejectedValue('unavailable');
    const onGetUserScheduleLoad = vi.fn();
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    const form = openEditForm({ onGetServerToday, onGetUserScheduleLoad, onUpdateTask });

    expect(await form.findByText('Schedule suggestion unavailable: Unable to load schedule data.')).toBeInTheDocument();
    expect(form.queryByRole('button', { name: 'Use suggestion' })).not.toBeInTheDocument();
    expect(onGetUserScheduleLoad).not.toHaveBeenCalled();
    change(field(form, 'Estimated Hours:').getByRole('spinbutton'), '4');
    fireEvent.click(form.getByRole('button', { name: 'Update Task' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Task' })).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith('t1', expect.objectContaining({
      due_date: originalDueDate, estimated_hours: 4,
    }), [designer.id], [], []);
  });
});

describe('CrossTeamTaskBoard — task updates', () => {
  it('validates, preserves legacy assignees and platforms, and updates the open details after retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onUpdateTask = vi.fn().mockRejectedValueOnce(new Error('Update unavailable')).mockResolvedValue(undefined);
    renderTaskWorkflow({
      tasks: [task({ description: 'Original deliverables', assigned_to: 'legacy' })],
      taskDirectoryUsers: [user({ id: 'legacy' })],
      platforms: [{ id: 'platform-1', name: 'Website', active: true, sort_order: 0 }],
      taskPlatformLinks: [{ task_id: 't1', platform_id: 'platform-1' }],
      onUpdateTask,
    });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(screen.getByText('Write SEO audit'));
    fireEvent.click(within(screen.getByRole('table')).getByTitle('Edit Task'));
    const form = taskForm('Edit Task');
    const submit = form.getByRole('button', { name: 'Update Task' });
    const title = field(form, 'Task Title:').getByRole('textbox');

    change(title, '   ');
    fireEvent.click(submit);
    expect(form.getAllByText(/none can be cleared/)[0]).toBeInTheDocument();
    expect(onUpdateTask).not.toHaveBeenCalled();

    change(title, '  Updated audit  ');
    fireEvent.click(submit);
    expect((await form.findAllByText('Error updating task: Update unavailable'))[0]).toBeInTheDocument();
    expect(title).toHaveValue('  Updated audit  ');
    fireEvent.click(submit);
    expect(await screen.findByRole('heading', { name: 'Updated audit' })).toBeInTheDocument();
    expect(onUpdateTask).toHaveBeenCalledTimes(2);
    expect(onUpdateTask).toHaveBeenLastCalledWith('t1', expect.objectContaining({
      title: 'Updated audit', description: 'Original deliverables', status: 'todo', client_id: 'c1',
    }), ['legacy'], [], ['platform-1']);
  });

  it('confirms bulk priority changes and reports a partial failure while clearing the selection', async () => {
    const onUpdateTask = vi.fn()
      .mockRejectedValueOnce(new Error('Task update unavailable'))
      .mockResolvedValueOnce(undefined);
    renderTaskWorkflow({
      tasks: [task({ id: 't1', title: 'First task' }), task({ id: 't2', title: 'Second task' })],
      onUpdateTask,
    });
    fireEvent.click(screen.getByText('Task List'));
    const selectAll = screen.getByRole('checkbox', { name: 'Select all tasks' });
    fireEvent.click(selectAll);
    const toolbar = within(screen.getByText('2 task(s) selected').parentElement!.parentElement!.parentElement!);
    fireEvent.click(toolbar.getByRole('button', { name: 'Priority' }));
    change(toolbar.getByRole('combobox'), 'urgent');
    fireEvent.click(toolbar.getByRole('button', { name: 'Apply' }));
    expect(screen.getByText('Change priority to "Urgent" for 2 task(s)?')).toBeInTheDocument();
    expect(onUpdateTask).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('heading', { name: 'Change priority — result' })).toBeInTheDocument();
    expect(screen.getByText('Succeeded 1')).toBeInTheDocument();
    expect(screen.getByText('Failed 1')).toBeInTheDocument();
    expect(screen.getByText(/Task update unavailable/)).toBeInTheDocument();
    expect(onUpdateTask).toHaveBeenCalledTimes(2);
    expect(onUpdateTask).toHaveBeenCalledWith('t1', { priority: 'urgent' });
    expect(onUpdateTask).toHaveBeenCalledWith('t2', { priority: 'urgent' });
    expect(selectAll).not.toBeChecked();
  });
});

describe('CrossTeamTaskBoard — bulk actions', () => {
  const selectedTasks = [
    task({ id: 'first', title: 'First audit' }),
    task({ id: 'second', title: 'Second audit' }),
  ];

  function selectAllTasks() {
    fireEvent.click(screen.getByText('Task List'));
    const selectAll = screen.getByRole('checkbox', { name: 'Select all tasks' });
    fireEvent.click(selectAll);
    return selectAll;
  }

  function bulkPanel(name: 'Status' | 'Due date' | 'Move' | 'Assignees' | 'Duplicate', selected = 2) {
    const selectionLabel = screen.getByText(`${selected} task(s) selected`);
    const toolbar = within(selectionLabel.parentElement!.parentElement!.parentElement!);
    fireEvent.click(toolbar.getByRole('button', { name }));
    return toolbar;
  }

  async function confirmBulkAction(action: string) {
    const confirmation = taskForm('Confirm bulk action');
    fireEvent.click(confirmation.getByRole('button', { name: 'Confirm' }));
    const heading = await screen.findByRole('heading', { name: `${action} — result` });
    return within(heading.parentElement!);
  }

  it('closes only eligible completed tasks and reports skipped and failed tasks separately', async () => {
    const onUpdateTaskStatus = vi.fn(async (id: string) => {
      if (id === 'failed') throw new Error('Status save failed');
    });
    renderTaskWorkflow({
      tasks: [
        task({ id: 'ready', title: 'Completed audit', status: 'completed', created_by: formUser.id }),
        task({ id: 'not-ready', title: 'Open audit', status: 'todo', created_by: formUser.id }),
        task({ id: 'outside', title: 'Other team audit', status: 'completed', created_by: 'other' }),
        task({ id: 'failed', title: 'Blocked write', status: 'completed', created_by: formUser.id }),
      ],
      onUpdateTaskStatus,
    });
    const selectAll = selectAllTasks();
    const panel = bulkPanel('Status', 4);
    const status = panel.getByRole('combobox');
    expect(within(status).queryByRole('option', { name: 'Edit' })).not.toBeInTheDocument();
    change(status, 'closed');
    fireEvent.click(panel.getByRole('button', { name: 'Apply' }));
    expect(taskForm('Confirm bulk action').getByText('Change status to "Closed" for 4 task(s)?')).toBeInTheDocument();
    expect(onUpdateTaskStatus).not.toHaveBeenCalled();

    const result = await confirmBulkAction('Change status');
    expect(result.getByText('Succeeded 1')).toBeInTheDocument();
    expect(result.getByText('Skipped 2')).toBeInTheDocument();
    expect(result.getByText('Failed 1')).toBeInTheDocument();
    expect(result.getByText('Open audit: This task must reach Completed before it can be closed.')).toBeInTheDocument();
    expect(result.getByText(/^Other team audit: Only the task's creator/)).toBeInTheDocument();
    expect(result.getByText('Blocked write: Status save failed')).toBeInTheDocument();
    expect(onUpdateTaskStatus).toHaveBeenCalledTimes(2);
    expect(onUpdateTaskStatus).toHaveBeenCalledWith('ready', 'closed');
    expect(onUpdateTaskStatus).toHaveBeenCalledWith('failed', 'closed');
    expect(selectAll).not.toBeChecked();
  });

  it('requires a due date, honors cancellation, and updates only the due date after confirmation', async () => {
    const onUpdateTask = vi.fn(async (id: string) => {
      if (id === 'first') throw new Error('Due date save failed');
    });
    renderTaskWorkflow({ tasks: selectedTasks, onUpdateTask });
    const selectAll = selectAllTasks();
    const panel = bulkPanel('Due date');
    const apply = panel.getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    change(panel.getByDisplayValue(''), '2027-01-22');
    expect(apply).toBeEnabled();
    fireEvent.click(apply);

    const confirmation = taskForm('Confirm bulk action');
    expect(confirmation.getByText(/Change due date to 2027-01-22 for 2 task/)).toBeInTheDocument();
    fireEvent.click(confirmation.getByRole('button', { name: 'Cancel' }));
    expect(selectAll).toBeChecked();
    expect(onUpdateTask).not.toHaveBeenCalled();
    fireEvent.click(apply);

    const result = await confirmBulkAction('Change due date');
    expect(result.getByText('Succeeded 1')).toBeInTheDocument();
    expect(result.getByText('Skipped 0')).toBeInTheDocument();
    expect(result.getByText('Failed 1')).toBeInTheDocument();
    expect(result.getByText('First audit: Due date save failed')).toBeInTheDocument();
    expect(onUpdateTask).toHaveBeenCalledTimes(2);
    expect(onUpdateTask).toHaveBeenCalledWith('first', { due_date: '2027-01-22' });
    expect(onUpdateTask).toHaveBeenCalledWith('second', { due_date: '2027-01-22' });
    expect(selectAll).not.toBeChecked();
  });

  it.each([
    { name: 'client', destination: 'client to "Desert Rose"', patch: { client_id: 'c2' } },
    { name: 'team', destination: 'team to "Media Buying"', patch: { team: 'Media Buying' } },
    { name: 'client and team', destination: 'client to "Desert Rose" and team to "Media Buying"', patch: { client_id: 'c2', team: 'Media Buying' } },
  ])('moves selected tasks by $name and sends only the selected destination fields', async ({ destination, patch }) => {
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({
      tasks: [...selectedTasks, task({ id: 'untouched', title: 'Unselected audit' })],
      onUpdateTask,
    });
    fireEvent.click(screen.getByText('Task List'));
    for (const selected of selectedTasks) {
      fireEvent.click(screen.getByRole('checkbox', { name: `Select ${selected.title}` }));
    }
    const panel = bulkPanel('Move');
    const apply = panel.getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    if (patch.client_id) change(panel.getByDisplayValue('Client: no change'), patch.client_id);
    if (patch.team) change(panel.getByDisplayValue('Team: no change'), patch.team);
    fireEvent.click(apply);
    expect(taskForm('Confirm bulk action').getByText(`Move ${destination} for 2 task(s)?`)).toBeInTheDocument();
    expect(onUpdateTask).not.toHaveBeenCalled();

    const result = await confirmBulkAction('Move');
    expect(result.getByText('Succeeded 2')).toBeInTheDocument();
    expect(onUpdateTask).toHaveBeenCalledTimes(2);
    expect(onUpdateTask).toHaveBeenCalledWith('first', patch);
    expect(onUpdateTask).toHaveBeenCalledWith('second', patch);
    expect(screen.queryByText('2 task(s) selected')).not.toBeInTheDocument();
  });

  it('keeps due date and move disabled when the update callback is unavailable', () => {
    renderTaskWorkflow({ tasks: selectedTasks });
    selectAllTasks();
    const dates = bulkPanel('Due date');
    change(dates.getByDisplayValue(''), '2027-01-22');
    expect(dates.getByRole('button', { name: 'Apply' })).toBeDisabled();

    const move = bulkPanel('Move');
    change(move.getByDisplayValue('Client: no change'), 'c2');
    expect(move.getByRole('button', { name: 'Apply' })).toBeDisabled();
    expect(screen.queryByRole('heading', { name: 'Confirm bulk action' })).not.toBeInTheDocument();
  });

  it.each([
    { mode: 'add', label: 'Add', firstIds: ['picked', 'existing'], secondIds: ['existing', 'picked'] },
    { mode: 'replace', label: 'Replace', firstIds: ['picked'], secondIds: ['picked'] },
    { mode: 'remove', label: 'Remove', firstIds: ['existing'], secondIds: ['existing'] },
  ])('applies the $mode operation to each eligible task using its current assignees', async ({ mode, label, firstIds, secondIds }) => {
    fetchAssignableEmployees.mockResolvedValue([
      { id: 'picked', name: 'Picked Teammate', role: 'seo_agent', team: 'SEO', capacity_limit: null },
    ]);
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({
      tasks: [
        { ...selectedTasks[0], created_by: formUser.id, assigned_to: 'stale-assignee' },
        { ...selectedTasks[1], created_by: formUser.id, assigned_to: 'existing' },
        task({ id: 'outside', title: 'Other team audit', created_by: 'other' }),
      ],
      taskAssignees: [{ task_id: 'first', user_id: 'picked' }, { task_id: 'first', user_id: 'existing' }],
      onUpdateTask,
    });
    const selectAll = selectAllTasks();
    const panel = bulkPanel('Assignees', 3);
    const apply = panel.getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    fireEvent.click(panel.getByRole('button', { name: mode }));
    fireEvent.click(await panel.findByRole('button', { name: 'Pick people…' }));
    const picker = within(screen.getByRole('listbox'));
    expect(picker.getAllByRole('option')).toHaveLength(1);
    fireEvent.click(picker.getByRole('option', { name: /Picked Teammate/ }));
    fireEvent.click(apply);
    expect(taskForm('Confirm bulk action').getByText(`${label} 1 assignee(s) on 3 task(s)?`)).toBeInTheDocument();
    expect(onUpdateTask).not.toHaveBeenCalled();

    const result = await confirmBulkAction('Update assignees');
    expect(result.getByText('Succeeded 2')).toBeInTheDocument();
    expect(result.getByText('Skipped 1')).toBeInTheDocument();
    expect(result.getByText(/Other team audit: You do not have permission to modify/)).toBeInTheDocument();
    expect(onUpdateTask).toHaveBeenCalledTimes(2);
    expect(onUpdateTask).toHaveBeenCalledWith('first', {}, firstIds);
    expect(onUpdateTask).toHaveBeenCalledWith('second', {}, secondIds);
    expect(selectAll).not.toBeChecked();
  });

  it.each([false, true])('honors the Include subtasks option (%s) and continues after a duplication failure', async (includeSubtasks) => {
    const onDuplicateTask = vi.fn(async (id: string) => {
      if (id === 'first') throw new Error('Could not create copy');
    });
    renderTaskWorkflow({
      tasks: [...selectedTasks, task({ id: 'child', title: 'Child audit', parent_task_id: 'first' })],
      onDuplicateTask,
    });
    const selectAll = selectAllTasks();
    const panel = bulkPanel('Duplicate');
    const checkbox = panel.getByRole('checkbox', { name: 'Include subtasks' });
    expect(checkbox).not.toBeChecked();
    if (includeSubtasks) fireEvent.click(checkbox);
    const apply = panel.getByRole('button', { name: 'Apply' });
    fireEvent.click(apply);
    const confirmation = taskForm('Confirm bulk action');
    const scope = includeSubtasks ? ', including their subtasks' : '';
    expect(confirmation.getByText(
      `Duplicate 2 task(s)${scope}? Comments, attachments, and the Done Link are never copied; status starts at To Do.`,
    )).toBeInTheDocument();
    fireEvent.click(confirmation.getByRole('button', { name: 'Cancel' }));
    expect(onDuplicateTask).not.toHaveBeenCalled();
    expect(selectAll).toBeChecked();
    fireEvent.click(apply);

    const result = await confirmBulkAction('Duplicate');
    expect(result.getByText('Succeeded 1')).toBeInTheDocument();
    expect(result.getByText('Failed 1')).toBeInTheDocument();
    expect(result.getByText('First audit: Could not create copy')).toBeInTheDocument();
    expect(onDuplicateTask).toHaveBeenCalledTimes(2);
    expect(onDuplicateTask).toHaveBeenCalledWith('first', includeSubtasks);
    expect(onDuplicateTask).toHaveBeenCalledWith('second', includeSubtasks);
    expect(selectAll).not.toBeChecked();
  });

  it('reports duplication as skipped for a sales user', async () => {
    const onDuplicateTask = vi.fn();
    renderTaskWorkflow({ tasks: selectedTasks, currentUser: user({ id: formUser.id, role: 'sales' }), onDuplicateTask });
    selectAllTasks();
    fireEvent.click(bulkPanel('Duplicate').getByRole('button', { name: 'Apply' }));
    const result = await confirmBulkAction('Duplicate');
    expect(result.getByText('Succeeded 0')).toBeInTheDocument();
    expect(result.getByText('Skipped 2')).toBeInTheDocument();
    expect(result.getByText('First audit: sales may not create tasks.')).toBeInTheDocument();
    expect(onDuplicateTask).not.toHaveBeenCalled();
  });

  it('keeps the selection and prevents writes when the 100-task limit is exceeded', async () => {
    const onDuplicateTask = vi.fn();
    const tasks = Array.from({ length: 101 }, (_, index) => task({ id: `task-${index}`, title: `Audit ${index}` }));
    renderTaskWorkflow({ tasks, onDuplicateTask });
    const selectAll = selectAllTasks();
    const panel = bulkPanel('Duplicate', 101);
    fireEvent.click(panel.getByRole('button', { name: 'Apply' }));
    fireEvent.click(taskForm('Confirm bulk action').getByRole('button', { name: 'Confirm' }));
    expect(await panel.findByText('You can act on at most 100 tasks at once (101 selected).')).toBeInTheDocument();
    expect(selectAll).toBeChecked();
    expect(onDuplicateTask).not.toHaveBeenCalled();
  });
});

describe('CrossTeamTaskBoard — permanent task deletion', () => {
  const tasks = [
    task({ id: 'parent', title: 'Parent audit', created_by: formUser.id }),
    task({ id: 'child', title: 'Child audit', parent_task_id: 'parent' }),
    task({ id: 'grandchild', title: 'Grandchild audit', parent_task_id: 'child' }),
    task({ id: 'separate', title: 'Separate audit' }),
    task({ id: 'untouched', title: 'Untouched audit' }),
  ];
  const taskComments = ['parent', 'grandchild', 'untouched'].map((taskId) => ({
    id: `comment-${taskId}`, task_id: taskId, author_id: formUser.id, body: 'Review notes',
    created_at: '2026-12-03T00:00:00Z',
  }));
  const taskAttachments = ['child', 'untouched'].map((taskId) => ({
    id: `file-${taskId}`, task_id: taskId, storage_path: `${taskId}/audit.pdf`, filename: 'audit.pdf',
    file_size: 12, mime_type: 'application/pdf', uploaded_by: formUser.id, uploaded_at: '2026-12-03T00:00:00Z',
  }));
  const singleHeading = 'Delete task permanently?';
  const bulkHeading = 'Delete 2 tasks permanently?';

  function renderDeletionBoard(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>> = {}) {
    renderTaskWorkflow({
      tasks, taskComments, taskAttachments, currentUser: user({ id: formUser.id, role: 'executive' }),
      ...overrides,
    });
    fireEvent.click(screen.getByText('Task List'));
  }

  function openTaskDetails(title: string) {
    fireEvent.click(within(screen.getByRole('table')).getByText(title));
  }

  function selectTask(title: string) {
    const checkbox = screen.getByRole('checkbox', { name: `Select ${title}` });
    fireEvent.click(checkbox);
    return checkbox;
  }

  it('requires the exact confirmation word and resets the prompt after cancellation', () => {
    const onHardDeleteTasks = vi.fn();
    renderDeletionBoard({ onHardDeleteTasks });
    openTaskDetails('Parent audit');
    fireEvent.click(screen.getByTitle('Delete Task'));
    const modal = taskForm(singleHeading);
    const confirm = modal.getByRole('button', { name: 'Delete Permanently' });
    const input = modal.getByPlaceholderText('DELETE');
    expect(confirm).toBeDisabled();
    change(input, 'delete');
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    change(input, 'DELETE');
    expect(confirm).toBeEnabled();
    fireEvent.click(modal.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('heading', { name: singleHeading })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Parent audit' })).toBeInTheDocument();
    expect(onHardDeleteTasks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle('Delete Task'));
    expect(taskForm(singleHeading).getByPlaceholderText('DELETE')).toHaveValue('');
    expect(taskForm(singleHeading).getByRole('button', { name: 'Delete Permanently' })).toBeDisabled();
  });

  it('previews nested dependencies, prevents duplicate requests, and keeps unrelated selections', async () => {
    let finishDelete!: () => void;
    const pendingDelete = new Promise<void>((resolve) => { finishDelete = resolve; });
    const onHardDeleteTasks = vi.fn().mockReturnValue(pendingDelete);
    renderDeletionBoard({ onHardDeleteTasks });
    const parent = selectTask('Parent audit');
    const unrelated = selectTask('Untouched audit');
    openTaskDetails('Parent audit');
    fireEvent.click(screen.getByTitle('Delete Task'));
    const modal = taskForm(singleHeading);
    expect(modal.getByText('Parent audit')).toBeInTheDocument();
    expect(modal.getByText('2 subtasks')).toBeInTheDocument();
    expect(modal.getByText('2 comments')).toBeInTheDocument();
    expect(modal.getByText('1 attachment')).toBeInTheDocument();

    const input = modal.getByPlaceholderText('DELETE');
    change(input, ' DELETE ');
    fireEvent.click(modal.getByRole('button', { name: 'Delete Permanently' }));
    const deleting = await modal.findByRole('button', { name: 'Deleting...' });
    expect(deleting).toBeDisabled();
    expect(input).toBeDisabled();
    expect(modal.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.click(deleting);
    expect(onHardDeleteTasks).toHaveBeenCalledExactlyOnceWith(['parent']);

    await act(async () => { finishDelete(); });
    expect(screen.queryByRole('heading', { name: singleHeading })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Parent audit' })).not.toBeInTheDocument();
    expect(parent).not.toBeChecked();
    expect(unrelated).toBeChecked();
  });

  it('shows a bulk deletion error and retries the same selection on confirmation', async () => {
    const onHardDeleteTasks = vi.fn()
      .mockRejectedValueOnce({ message: 'Task records are locked', code: 'fixture-error' })
      .mockResolvedValueOnce(undefined);
    renderDeletionBoard({ currentUser: user({ role: 'head_of_technical' }), onHardDeleteTasks });
    const parent = selectTask('Parent audit');
    const separate = selectTask('Separate audit');
    fireEvent.click(screen.getByRole('button', { name: 'Delete (2)' }));
    const modal = taskForm(bulkHeading);
    expect(modal.getByText('Parent audit')).toBeInTheDocument();
    expect(modal.getByText('Separate audit')).toBeInTheDocument();
    expect(modal.queryByText('Untouched audit')).not.toBeInTheDocument();
    expect(modal.getByText('2 subtasks')).toBeInTheDocument();
    expect(onHardDeleteTasks).not.toHaveBeenCalled();

    change(modal.getByPlaceholderText('DELETE'), 'DELETE');
    fireEvent.click(modal.getByRole('button', { name: 'Delete Permanently' }));
    expect(await modal.findByText('Task records are locked')).toBeInTheDocument();
    expect(parent).toBeChecked();
    expect(separate).toBeChecked();
    expect(modal.getByPlaceholderText('DELETE')).toHaveValue('DELETE');
    fireEvent.click(modal.getByRole('button', { name: 'Delete Permanently' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: bulkHeading })).not.toBeInTheDocument());
    expect(onHardDeleteTasks.mock.calls).toEqual([
      [['parent', 'separate']], [['parent', 'separate']],
    ]);
    expect(parent).not.toBeChecked();
    expect(separate).not.toBeChecked();
  });

  it('shows a fallback for an unknown failure and clears it on reopening', async () => {
    const onHardDeleteTasks = vi.fn().mockRejectedValue(undefined);
    renderDeletionBoard({ onHardDeleteTasks });
    openTaskDetails('Parent audit');
    fireEvent.click(screen.getByTitle('Delete Task'));
    const modal = taskForm(singleHeading);
    change(modal.getByPlaceholderText('DELETE'), 'DELETE');
    fireEvent.click(modal.getByRole('button', { name: 'Delete Permanently' }));
    expect(await modal.findByText('Unable to delete the selected task(s).')).toBeInTheDocument();
    fireEvent.click(modal.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByTitle('Delete Task'));
    expect(taskForm(singleHeading).queryByText('Unable to delete the selected task(s).')).not.toBeInTheDocument();
    expect(taskForm(singleHeading).getByRole('button', { name: 'Delete Permanently' })).toBeDisabled();
    expect(onHardDeleteTasks).toHaveBeenCalledExactlyOnceWith(['parent']);
  });

  it('hides both deletion entry points from a task creator without delete permission', () => {
    const onHardDeleteTasks = vi.fn();
    renderDeletionBoard({ currentUser: formUser, onHardDeleteTasks });
    selectTask('Parent audit');
    expect(screen.getByText('1 task(s) selected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete (1)' })).not.toBeInTheDocument();
    openTaskDetails('Parent audit');
    expect(screen.getByRole('heading', { name: 'Parent audit' })).toBeInTheDocument();
    expect(screen.queryByTitle('Delete Task')).not.toBeInTheDocument();
    expect(onHardDeleteTasks).not.toHaveBeenCalled();
  });
});

async function dropTask(activeId: string, overId: string | null) {
  // Deliver a sensor result at the DndContext boundary. The board still renders the
  // real context and sortable rows, so enabling and disabling the handles is observable.
  const context = captureDragContext.mock.lastCall?.[0];
  if (!context?.onDragEnd) throw new Error('Task drag context is missing');
  const event = { active: { id: activeId }, over: overId === null ? null : { id: overId } } as DragEndEvent;
  await act(async () => {
    context.onDragStart?.(event);
    context.onDragEnd?.(event);
  });
}

describe('CrossTeamTaskBoard — drag and drop', () => {
  const tasks = [
    task({ id: 'audit', title: 'Audit', sort_order: 0 }),
    task({ id: 'brief', title: 'Brief', sort_order: 1 }),
    task({ id: 'check', title: 'Check', sort_order: 2 }),
    task({ id: 'draft', title: 'Draft', sort_order: 3, status: 'in_progress' }),
  ];

  it('reorders within a Kanban column and writes only changed positions', async () => {
    const onReorderTasks = vi.fn().mockResolvedValue(undefined);
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ tasks, onReorderTasks, onUpdateTaskStatus });
    expect(screen.getByTestId('kanban-column-todo')).toHaveAttribute('data-reorder-enabled', 'true');
    await dropTask('audit', 'brief');
    expect(onReorderTasks).toHaveBeenCalledExactlyOnceWith([
      { id: 'brief', sort_order: 0 }, { id: 'audit', sort_order: 1 },
    ]);
    expect(onUpdateTaskStatus).not.toHaveBeenCalled();
  });

  it.each(['draft', 'in_progress'])('changes status when dropped on another column or its task (%s)', async (target) => {
    const onReorderTasks = vi.fn().mockResolvedValue(undefined);
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ tasks, onReorderTasks, onUpdateTaskStatus });
    await dropTask('audit', target);
    expect(onUpdateTaskStatus).toHaveBeenCalledExactlyOnceWith('audit', 'in_progress');
    expect(onReorderTasks).not.toHaveBeenCalled();
  });

  it('reorders the flat table across statuses without changing task status', async () => {
    const onReorderTasks = vi.fn().mockResolvedValue(undefined);
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ tasks, onReorderTasks, onUpdateTaskStatus });
    fireEvent.click(screen.getByText('Task List'));
    await dropTask('check', 'draft');
    expect(onReorderTasks).toHaveBeenCalledExactlyOnceWith([
      { id: 'draft', sort_order: 2 }, { id: 'check', sort_order: 3 },
    ]);
    expect(onUpdateTaskStatus).not.toHaveBeenCalled();
  });

  it('ignores cancelled drops, missing tasks and unchanged positions', async () => {
    const onReorderTasks = vi.fn().mockResolvedValue(undefined);
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ tasks, onReorderTasks, onUpdateTaskStatus });
    await dropTask('audit', null);
    await dropTask('missing', 'todo');
    await dropTask('audit', 'missing');
    await dropTask('audit', 'audit');
    await dropTask('audit', 'todo');
    fireEvent.click(screen.getByText('Task List'));
    await dropTask('audit', 'missing');
    await dropTask('audit', 'audit');
    expect(onReorderTasks).not.toHaveBeenCalled();
    expect(onUpdateTaskStatus).not.toHaveBeenCalled();
  });

  it('disables reorder for a filtered board and a column-sorted table', async () => {
    const onReorderTasks = vi.fn().mockResolvedValue(undefined);
    const onUpdateTaskStatus = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({ tasks, onReorderTasks, onUpdateTaskStatus });
    const search = screen.getByPlaceholderText('Search tasks, clients, team members...');
    change(search, 'Audit');
    expect(screen.getByTestId('kanban-column-todo')).toHaveAttribute('data-reorder-enabled', 'false');
    await dropTask('audit', 'in_progress');
    expect(onUpdateTaskStatus).toHaveBeenCalledExactlyOnceWith('audit', 'in_progress');
    expect(onReorderTasks).not.toHaveBeenCalled();

    change(search, '');
    fireEvent.click(screen.getByText('Task List'));
    const table = screen.getByRole('table');
    expect(table.querySelectorAll('[aria-roledescription="draggable"]')).toHaveLength(tasks.length);
    fireEvent.click(within(table).getByTitle('Sort by Task'));
    expect(table.querySelector('[aria-roledescription="draggable"]')).not.toBeInTheDocument();
    expect(onReorderTasks).not.toHaveBeenCalled();
  });
});

describe('CrossTeamTaskBoard — task list sorting', () => {
  const tasks = [
    task({
      id: 'a', title: 'task A', client_id: 'c1', assigned_to: 'staff-z', team: 'SEO',
      priority: 'high', status: 'completed', created_at: '2026-12-04T12:00:00Z',
      due_date: '2026-12-08', estimated_hours: 9, actual_hours: 0,
    }),
    task({
      id: 'b', title: 'Task B', client_id: 'c2', assigned_to: 'staff-a', team: 'Content',
      priority: 'urgent', status: 'todo', created_at: '2026-12-02T12:00:00Z',
      due_date: '2026-12-10', estimated_hours: 10, actual_hours: 9,
    }),
    task({
      id: 'c', title: 'Task C', client_id: 'missing-client', team: null,
      priority: 'low', status: 'blocked', created_at: undefined, due_date: '',
      estimated_hours: null, actual_hours: 10,
    }),
    task({
      id: 'd', title: 'Task D', client_id: 'missing-client', assigned_to: 'missing-staff', team: 'Video Production',
      priority: 'medium', status: 'in_progress', created_at: '2026-12-03T12:00:00Z',
      due_date: '2026-12-09', estimated_hours: 0, actual_hours: null,
    }),
  ];

  function openTaskList(listTasks: TaskRecord[] = tasks) {
    renderTaskWorkflow({
      tasks: listTasks,
      clients: [client({ name: 'Zulu Media' }), client({ id: 'c2', name: 'Alpha Media' })],
      taskDirectoryUsers: [user({ id: 'staff-z', name: 'Zara' }), user({ id: 'staff-a', name: 'Amina' })],
    });
    fireEvent.click(screen.getByText('Task List'));
    return within(screen.getByRole('table'));
  }

  function displayedOrder(table: ReturnType<typeof within>) {
    return table.getAllByRole('row').slice(1).map((row) =>
      within(row).getByText(/^Task [A-D]$/i).textContent?.slice(-1),
    ).join('');
  }

  it.each([
    { column: 'Task', initial: 'ABCD', reversed: 'DCBA' },
    { column: 'Client', initial: 'BACD', reversed: 'ABCD' },
    { column: 'Assignee', initial: 'BACD', reversed: 'ABCD' },
    { column: 'Team', initial: 'BADC', reversed: 'DABC' },
    { column: 'Priority', initial: 'BADC', reversed: 'CDAB' },
    { column: 'Status', initial: 'BDAC', reversed: 'CADB' },
    { column: 'Created', initial: 'ADBC', reversed: 'BDAC' },
    { column: 'Due Date', initial: 'BDAC', reversed: 'ADBC' },
    { column: 'Est. Hours', initial: 'BADC', reversed: 'DABC' },
    { column: 'Act. Hours', initial: 'CBAD', reversed: 'ABCD' },
  ])('sorts by $column in both directions with missing values last', ({ column, initial, reversed }) => {
    const table = openTaskList();
    const header = table.getByTitle(`Sort by ${column}`);
    fireEvent.click(header);
    expect(displayedOrder(table)).toBe(initial);
    fireEvent.click(header);
    expect(displayedOrder(table)).toBe(reversed);
  });

  it('keeps unpositioned tasks above the manual order until a column sort takes precedence', () => {
    const table = openTaskList([
      tasks[0],
      { ...tasks[1], sort_order: 1 },
      { ...tasks[2], due_date: '2026-12-01' },
      { ...tasks[3], sort_order: 0 },
    ]);
    expect(displayedOrder(table)).toBe('ACDB');

    const dateSort = screen.getByDisplayValue('Newest First');
    change(dateSort, 'oldest');
    expect(displayedOrder(table)).toBe('CADB');

    fireEvent.click(table.getByTitle('Sort by Task'));
    expect(displayedOrder(table)).toBe('ABCD');
    change(dateSort, 'newest');
    expect(displayedOrder(table)).toBe('ABCD');
    fireEvent.click(table.getByTitle('Sort by Created'));
    expect(displayedOrder(table)).toBe('ADBC');
  });
});

describe('CrossTeamTaskBoard — task types when editing a task', () => {
  const graphicDesigner = user({ id: 'designer', role: 'graphic_designer', team: 'Creative & Design' });
  const videoEditor = user({ id: 'editor', role: 'video_editor', team: 'Creative & Design' });
  const graphicType: TaskTypeRecord = {
    id: 'logo-design', label: 'Logo Design', scope_type: 'role', scope_value: 'graphic_designer',
    is_other: false, is_active: true, sort_order: 0, points: 1,
  };
  const videoType: TaskTypeRecord = {
    ...graphicType, id: 'video-cut', label: 'Video Cut', scope_value: 'video_editor',
  };

  function openTaskTypeEditor(taskTypes: TaskTypeRecord[], overrides: Partial<TaskRecord> = {}) {
    const onUpdateTask = vi.fn().mockResolvedValue(undefined);
    renderTaskWorkflow({
      tasks: [task({
        team: 'Creative & Design', description: 'Edit the product footage', assigned_to: videoEditor.id,
        created_by: formUser.id, ...overrides,
      })],
      taskDirectoryUsers: [graphicDesigner, videoEditor],
      taskTypes,
      onUpdateTask,
    });
    fireEvent.click(screen.getByText('Task List'));
    fireEvent.click(within(screen.getByRole('table')).getByTitle('Edit Task'));
    const form = taskForm('Edit Task');
    const typeField = form.getByText(/^Task Type/, { selector: 'label' }).parentElement!;
    return {
      form, typeField, select: within(typeField).getByRole('combobox'),
      submit: form.getByRole('button', { name: 'Update Task' }), onUpdateTask,
    };
  }

  it('requires a description for Other when types exist on the team but none match the assignee role', async () => {
    const { form, typeField, select, submit, onUpdateTask } = openTaskTypeEditor([graphicType]);
    expect(typeField).toHaveTextContent('(required)');
    expect(within(select).getAllByRole('option').map(option => option.textContent)).toEqual([
      '-- Select a Task Type --', 'Other',
    ]);
    fireEvent.click(submit);
    expect(form.getAllByText('Task Type is required for this team.')).not.toHaveLength(0);
    change(select, GENERIC_OTHER_TASK_TYPE_ID);
    fireEvent.click(submit);
    expect(form.getAllByText('Please specify the task type for the "Other" option.')).not.toHaveLength(0);
    expect(onUpdateTask).not.toHaveBeenCalled();

    change(form.getByPlaceholderText('Describe the task type...'), '  Product teaser  ');
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Task' })).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith('t1', expect.objectContaining({
      task_type: GENERIC_OTHER_TASK_TYPE_ID, task_type_other: 'Product teaser',
    }), [videoEditor.id], [], []);
  });

  it.each([
    {
      label: 'a previously saved generic Other', taskType: GENERIC_OTHER_TASK_TYPE_ID, option: 'Other',
      additionalTypes: [] as TaskTypeRecord[], description: 'Product teaser',
    },
    {
      label: 'an inactive saved type', taskType: 'legacy-cut', option: 'Legacy Cut (inactive)',
      additionalTypes: [{ ...videoType, id: 'legacy-cut', label: 'Legacy Cut', is_active: false }], description: null,
    },
  ])('preserves $label when a matching active type is available', async ({ taskType, option, additionalTypes, description }) => {
    const { form, select, submit, onUpdateTask } = openTaskTypeEditor([graphicType, videoType, ...additionalTypes], {
      task_type: taskType, task_type_other: description,
    });
    expect(select).toHaveValue(taskType);
    expect(within(select).getByRole('option', { name: option })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Video Cut' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: 'Logo Design' })).not.toBeInTheDocument();
    if (description) {
      expect(form.getByPlaceholderText('Describe the task type...')).toHaveValue(description);
    }
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Task' })).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith('t1', expect.objectContaining({
      task_type: taskType, task_type_other: description,
    }), [videoEditor.id], [], []);
  });

  it('keeps the type optional when the team has no active task types', async () => {
    const { typeField, select, submit, onUpdateTask } = openTaskTypeEditor([
      { ...graphicType, is_active: false },
      { ...graphicType, id: 'seo-type', scope_type: 'team', scope_value: 'SEO' },
    ]);
    expect(typeField).toHaveTextContent('(optional)');
    expect(within(select).getAllByRole('option').map(option => option.textContent)).toEqual(['-- No Task Type --']);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Task' })).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith('t1', expect.objectContaining({
      task_type: null, task_type_other: null,
    }), [videoEditor.id], [], []);
  });
});

describe('CrossTeamTaskBoard — changing assignees', () => {
  const creator = user({ id: formUser.id, name: 'Task Creator' });
  const member = user({ id: 'member', name: 'Existing Assignee' });
  const teammate: AssignableEmployee = {
    id: 'teammate', name: 'New Teammate', role: 'seo_agent', team: 'SEO', capacity_limit: 6,
  };
  const designer: AssignableEmployee = {
    id: 'designer', name: 'Creative Teammate', role: 'graphic_designer', team: 'Creative & Design', capacity_limit: 6,
  };

  function showTaskAssignees(overrides: Partial<ComponentProps<typeof CrossTeamTaskBoard>> = {}) {
    renderTaskWorkflow({
      tasks: [task({ created_by: creator.id, assigned_to: member.id })],
      initialOpenTaskId: 't1',
      currentUser: creator,
      taskDirectoryUsers: [creator, member],
      ...overrides,
    });
    return within(screen.getByText('Assignees:', { selector: 'label' }).parentElement!);
  }

  async function openAssigneePicker(panel: ReturnType<typeof within>) {
    fireEvent.click(panel.getByRole('button', { name: 'Add assignee' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Pick someone to add…' }));
    return within(screen.getByRole('listbox'));
  }

  it('loads the roster lazily, excludes duplicate and ineligible choices, and retries adding to a legacy assignment', async () => {
    fetchAssignableEmployees.mockResolvedValue([
      { ...teammate, id: member.id, name: member.name },
      teammate, { ...teammate, id: 'executive', name: 'Executive User', role: 'executive' },
    ]);
    const onUpdateTask = vi.fn().mockRejectedValueOnce(new Error('Assignment save failed')).mockResolvedValueOnce(undefined);
    const onGetCapacitySnapshot = vi.fn().mockResolvedValue({ [teammate.id]: 2 });
    const panel = showTaskAssignees({ onUpdateTask, onGetCapacitySnapshot });
    // The create/edit forms preload their own teams. The Details picker loads the full roster on demand.
    const rosterCallsBeforeOpening = fetchAssignableEmployees.mock.calls.length;
    expect(onGetCapacitySnapshot).not.toHaveBeenCalled();
    expect(panel.getByText(member.name)).toBeInTheDocument();

    const roster = await openAssigneePicker(panel);
    expect(fetchAssignableEmployees.mock.calls.slice(rosterCallsBeforeOpening).map(([team]) => team)).toEqual(getOperationalTeams());
    const option = roster.getByRole('option', { name: /New Teammate/ });
    expect(roster.getAllByRole('option')).toHaveLength(1);
    await waitFor(() => expect(option).toHaveTextContent('2/6'));
    fireEvent.click(option);
    expect(await panel.findByText('Assignment save failed')).toBeInTheDocument();
    fireEvent.click(roster.getByRole('option', { name: /New Teammate/ }));
    await waitFor(() => expect(panel.queryByText('Assignment save failed')).not.toBeInTheDocument());
    expect(onUpdateTask.mock.calls).toEqual([
      ['t1', {}, [member.id, teammate.id]], ['t1', {}, [member.id, teammate.id]],
    ]);
  });

  it('retains the creator and other members when removing one assignee', async () => {
    const onUpdateTask = vi.fn().mockRejectedValueOnce(new Error('Removal failed')).mockResolvedValueOnce(undefined);
    const other = user({ id: 'other', name: 'Other Assignee' });
    const panel = showTaskAssignees({
      onUpdateTask, taskDirectoryUsers: [creator, member, other],
      taskAssignees: [creator, member, other].map((assignee) => ({
        task_id: 't1', user_id: assignee.id, added_by: creator.id, created_at: '2026-12-03T00:00:00Z',
      })),
    });
    expect(within(panel.getByText('(creator)').parentElement!).queryByTitle('Remove assignee')).not.toBeInTheDocument();
    expect(panel.getAllByText('Assigned by Task Creator · 2026-12-03')).toHaveLength(3);
    const remove = within(panel.getByText(member.name)).getByTitle('Remove assignee');
    fireEvent.click(remove);
    expect(await panel.findByText('Removal failed')).toBeInTheDocument();
    fireEvent.click(remove);
    await waitFor(() => expect(panel.queryByText('Removal failed')).not.toBeInTheDocument());
    expect(onUpdateTask.mock.calls).toEqual([
      ['t1', {}, [creator.id, other.id]], ['t1', {}, [creator.id, other.id]],
    ]);
  });

  it('shows assignees without edit actions to a viewer outside the task', () => {
    const onUpdateTask = vi.fn();
    const panel = showTaskAssignees({ currentUser: user({ id: 'unrelated' }), onUpdateTask });
    expect(panel.getByText(member.name)).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Add assignee' })).not.toBeInTheDocument();
    expect(panel.queryByTitle('Remove assignee')).not.toBeInTheDocument();
    expect(onUpdateTask).not.toHaveBeenCalled();
  });

  it('offers a creative scheduling suggestion and writes the new date only after Apply', async () => {
    fetchAssignableEmployees.mockResolvedValue([designer]);
    const onGetServerToday = vi.fn().mockResolvedValue('2026-12-20');
    const onGetUserScheduleLoad = vi.fn().mockResolvedValue({ loadByDate: {}, carriedOverCount: 1 });
    const onUpdateTask = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Schedule update failed'))
      .mockResolvedValueOnce(undefined);
    const panel = showTaskAssignees({ onGetServerToday, onGetUserScheduleLoad, onUpdateTask });
    const roster = await openAssigneePicker(panel);
    fireEvent.click(roster.getByRole('option', { name: /Creative Teammate/ }));
    expect(await panel.findByText(/Suggested for Creative Teammate: 2026-12-20, 1\.33h/)).toBeInTheDocument();
    expect(onGetUserScheduleLoad).toHaveBeenCalledWith(designer.id, '2026-12-20', '2027-02-18');
    expect(onUpdateTask).toHaveBeenCalledExactlyOnceWith('t1', {}, [member.id, designer.id]);

    const apply = panel.getByRole('button', { name: 'Apply' });
    fireEvent.click(apply);
    expect(await panel.findByText('Schedule update failed')).toBeInTheDocument();
    fireEvent.click(apply);
    await waitFor(() => expect(panel.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument());
    expect(onUpdateTask).toHaveBeenCalledTimes(3);
    expect(onUpdateTask).toHaveBeenLastCalledWith('t1', { due_date: '2026-12-20', estimated_hours: 1.33 });
  });
});
