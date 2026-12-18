// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { EmployeeProfileModal } from './EmployeeProfileModal';
import type { UserRecord, TaskRecord, ClientRecord, TaskAssigneeRecord } from '../types/database';

// New test file: EmployeeProfileModal.tsx (183 lines) — next-largest untested file after
// DepartmentComparisonPanel.tsx finished. Confirmed standalone (only real render site is
// OnlineUsersWidget.tsx, which has no test file). Pure props-driven, no supabase; renders via
// createPortal to document.body, so queries go through `screen` directly (RTL attaches to body).
function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', email: 'sara@kesraa.com', role: 'media_buying_agent', ...overrides } as UserRecord;
}

// The component also renders a 'review' status badge even though it's not a real TaskStatus
// literal (dead/legacy branch) — overrides is typed loosely enough to still exercise it.
function task(overrides: Partial<Omit<TaskRecord, 'status'>> & { status?: string } = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Prepare campaign brief',
    description: 'Draft the Q3 brief',
    status: 'todo',
    assigned_to: 'u1',
    ...overrides,
  } as unknown as TaskRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Kesraa HQ', am_agent_id: null, sales_owner_id: null, ...overrides } as ClientRecord;
}

function baseProps(overrides: Partial<Parameters<typeof EmployeeProfileModal>[0]> = {}) {
  return {
    user: user(),
    tasks: [] as TaskRecord[],
    taskAssignees: [] as TaskAssigneeRecord[],
    clients: [] as ClientRecord[],
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('EmployeeProfileModal — header', () => {
  it('shows the user\'s name, avatar initial, role (underscores replaced), and email', () => {
    render(<EmployeeProfileModal {...baseProps({ user: user({ name: 'Sara Agent', role: 'media_buying_agent', email: 'sara@kesraa.com' }) })} />);
    expect(screen.getByText('Sara Agent')).toBeInTheDocument();
    expect(screen.getByText('S')).toBeInTheDocument();
    expect(screen.getByText('media buying agent')).toBeInTheDocument();
    expect(screen.getByText('sara@kesraa.com')).toBeInTheDocument();
  });

  it('calls onClose when the close button is clicked', () => {
    const onClose = vi.fn();
    render(<EmployeeProfileModal {...baseProps({ onClose })} />);
    const closeButtons = document.querySelectorAll('button');
    closeButtons[0].click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('EmployeeProfileModal — task assignment via real multi-assignee membership', () => {
  it('counts a task only when the user is in its real task_assignees membership, not just the legacy assigned_to mirror', () => {
    const tasks = [
      task({ id: 't1', status: 'todo', assigned_to: 'someone-else' }), // legacy mirror points elsewhere
    ];
    const taskAssignees: TaskAssigneeRecord[] = [{ task_id: 't1', user_id: 'u1' } as TaskAssigneeRecord];
    render(<EmployeeProfileModal {...baseProps({ tasks, taskAssignees })} />);
    expect(screen.getByText('مهام معلقة').nextSibling).toHaveTextContent('1');
  });

  it('falls back to the legacy assigned_to column when the task has no task_assignees rows', () => {
    const tasks = [task({ id: 't1', status: 'todo', assigned_to: 'u1' })];
    render(<EmployeeProfileModal {...baseProps({ tasks, taskAssignees: [] })} />);
    expect(screen.getByText('مهام معلقة').nextSibling).toHaveTextContent('1');
  });

  it('excludes a task where the user is neither a real assignee nor the legacy assigned_to', () => {
    const tasks = [task({ id: 't1', status: 'todo', assigned_to: 'someone-else' })];
    render(<EmployeeProfileModal {...baseProps({ tasks, taskAssignees: [] })} />);
    expect(screen.getByText('مهام معلقة').nextSibling).toHaveTextContent('0');
  });
});

describe('EmployeeProfileModal — status tile counts', () => {
  it('counts todo/in_progress/review/completed tasks into their own tiles', () => {
    const tasks = [
      task({ id: 't1', status: 'todo' }),
      task({ id: 't2', status: 'in_progress' }),
      task({ id: 't3', status: 'review' }),
      task({ id: 't4', status: 'completed' }),
      task({ id: 't5', status: 'closed' }),
    ];
    render(<EmployeeProfileModal {...baseProps({ tasks })} />);
    expect(screen.getByText('مهام معلقة').nextSibling).toHaveTextContent('1');
    expect(screen.getByText('قيد العمل').nextSibling).toHaveTextContent('1');
    expect(screen.getByText('مكتملة').nextSibling).toHaveTextContent('2'); // completed + closed
  });

  it('counts assigned clients where the user is the AM agent or sales owner', () => {
    const clients = [
      client({ id: 'c1', am_agent_id: 'u1' }),
      client({ id: 'c2', sales_owner_id: 'u1' }),
      client({ id: 'c3', am_agent_id: 'someone-else' }),
    ];
    render(<EmployeeProfileModal {...baseProps({ clients })} />);
    expect(screen.getByText('العملاء').nextSibling).toHaveTextContent('2');
  });
});

describe('EmployeeProfileModal — open tasks list', () => {
  it('shows the empty-state message when there are no open (non-done) tasks', () => {
    const tasks = [task({ id: 't1', status: 'completed' })];
    render(<EmployeeProfileModal {...baseProps({ tasks })} />);
    expect(screen.getByText('لا توجد مهام مفتوحة حالياً لهذا الموظف.')).toBeInTheDocument();
  });

  it('shows the open-tasks count in the section heading (todo+in_progress+review, excluding done)', () => {
    const tasks = [
      task({ id: 't1', status: 'todo' }),
      task({ id: 't2', status: 'in_progress' }),
      task({ id: 't3', status: 'review' }),
      task({ id: 't4', status: 'completed' }),
    ];
    render(<EmployeeProfileModal {...baseProps({ tasks })} />);
    expect(screen.getByText('المهام المفتوحة الحالية (3)')).toBeInTheDocument();
  });

  it('renders title/description and the correct Arabic status badge for each open task', () => {
    const tasks = [
      task({ id: 't1', title: 'Todo task', description: 'desc A', status: 'todo' }),
      task({ id: 't2', title: 'In progress task', description: 'desc B', status: 'in_progress' }),
      task({ id: 't3', title: 'Review task', description: 'desc C', status: 'review' }),
    ];
    render(<EmployeeProfileModal {...baseProps({ tasks })} />);
    expect(screen.getByText('Todo task')).toBeInTheDocument();
    expect(screen.getByText('في الانتظار')).toBeInTheDocument();
    expect(screen.getByText('In progress task')).toBeInTheDocument();
    expect(screen.getByText('جاري العمل')).toBeInTheDocument();
    expect(screen.getByText('Review task')).toBeInTheDocument();
    expect(screen.getByText('قيد المراجعة')).toBeInTheDocument();
  });

  it('excludes completed/closed tasks from the open-tasks list', () => {
    const tasks = [
      task({ id: 't1', title: 'Done task', status: 'completed' }),
      task({ id: 't2', title: 'Closed task', status: 'closed' }),
    ];
    render(<EmployeeProfileModal {...baseProps({ tasks })} />);
    expect(screen.queryByText('Done task')).not.toBeInTheDocument();
    expect(screen.queryByText('Closed task')).not.toBeInTheDocument();
  });

  it('brings in-progress tasks to the top of the list', () => {
    const tasks = [
      task({ id: 't1', title: 'Todo task', status: 'todo' }),
      task({ id: 't2', title: 'In progress task', status: 'in_progress' }),
    ];
    render(<EmployeeProfileModal {...baseProps({ tasks })} />);
    const titles = screen.getAllByText(/Todo task|In progress task/).map((el) => el.textContent);
    expect(titles[0]).toBe('In progress task');
  });
});
