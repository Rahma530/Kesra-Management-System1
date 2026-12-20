// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { CrossTeamTaskBoard } from './CrossTeamTaskBoard';
import { clearTaskCreateRecovery, readTaskCreateRecovery } from '../lib/taskCreateRecovery';
import { GENERIC_OTHER_TASK_TYPE_ID } from '../lib/taskTypePoints';
import type { UserRecord, ClientRecord, TaskRecord, TaskAssigneeRecord, TaskTypeRecord } from '../types/database';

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
  vi.restoreAllMocks();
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
