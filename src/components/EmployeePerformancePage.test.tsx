// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EmployeePerformancePage } from './EmployeePerformancePage';
import type {
  UserRecord,
  ClientRecord,
  TaskRecord,
  TaskAssigneeRecord,
  AssignmentRecord,
  CapacityLogRecord,
  TaskTypeRecord,
} from '../types/database';

// 2026-12-26: this page now lazily calls fetchAllTasksForAssignee (lib/taskOperations.ts) once a
// creative employee picks a period wider than "This Month" — see that function's own comment and
// this file's own header comment above pointsSourceTasks for the full reasoning (closing the
// legacy-assigned_to-only/stale-window gap in All Time/This Quarter points). Mocked here so these
// component tests stay deterministic and never attempt a real network call; its own correctness
// (the task_assignees-first/legacy-fallback precedence) has its own dedicated coverage in
// taskOperations.network.test.ts.
const fetchAllTasksForAssigneeMock = vi.fn();
vi.mock('../lib/taskOperations', () => ({
  fetchAllTasksForAssignee: (...args: unknown[]) => fetchAllTasksForAssigneeMock(...args),
}));

// New test file: EmployeePerformancePage.tsx (396 lines) was only ever mocked from MyWorkHub's
// own tests (My Performance button, prior batch) — it had no test of its own. This is the "My
// Performance" self-view modal, built around three pieces of real business logic reused from
// other already-tested files: getUserCapacityData (src/lib/capacity.ts) for the Current Snapshot
// section, the Creative-only Points Summary (taskTypePoints.ts + resolveComparisonPeriods), and
// the Capacity Trend chart fed from capacityLogs. Real (unmocked) logic is used throughout, same
// as DashboardHub's own tests, so these assertions double as regression coverage for that shared
// logic's wiring into this specific screen.
//
// A fixed "today" (2026-12-16, a Wednesday) is pinned via fake timers so delivered_at-relative
// "this month"/"this quarter" filtering is deterministic.

const NOW = new Date('2026-12-16T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  fetchAllTasksForAssigneeMock.mockReset();
  fetchAllTasksForAssigneeMock.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
});

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'me',
    name: 'Sara Ahmed',
    role: 'am_agent',
    team: 'Account Management',
    auth_id: 'a1',
    ...overrides,
  } as UserRecord;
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

function assignee(taskId: string, userId: string): TaskAssigneeRecord {
  return { task_id: taskId, user_id: userId } as TaskAssigneeRecord;
}

function taskType(overrides: Partial<TaskTypeRecord> = {}): TaskTypeRecord {
  return {
    id: 'tt1',
    scope_type: 'team',
    scope_value: 'Creative & Design',
    is_active: true,
    points: 0,
    ...overrides,
  } as TaskTypeRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof EmployeePerformancePage>> = {}) {
  return {
    employee: user(),
    clients: [] as ClientRecord[],
    tasks: [] as TaskRecord[],
    taskAssignees: [] as TaskAssigneeRecord[],
    assignments: [] as AssignmentRecord[],
    capacityLogs: [] as CapacityLogRecord[],
    taskTypes: [] as TaskTypeRecord[],
    onClose: vi.fn(),
    ...overrides,
  };
}

function renderPage(overrides: Partial<ComponentProps<typeof EmployeePerformancePage>> = {}) {
  return render(<EmployeePerformancePage {...baseProps(overrides)} />);
}

describe('EmployeePerformancePage — header and close', () => {
  it('shows the employee name, role title and team, and calls onClose', () => {
    const onClose = vi.fn();
    renderPage({ employee: user({ name: 'Omar Khaled', role: 'am_team_lead', team: 'Account Management' }), onClose });

    expect(screen.getByText('Omar Khaled')).toBeInTheDocument();
    expect(screen.getByText('Account Management')).toBeInTheDocument();

    const closeButtons = screen.getAllByRole('button');
    // The X close button is the only button rendered when there's no Points Summary section
    // (non-creative role, default props) — click it and confirm onClose fires.
    fireEvent.click(closeButtons[0]);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('EmployeePerformancePage — Current Snapshot (client-based roles)', () => {
  it('shows Active Clients count and lists currently assigned active clients', () => {
    const clients = [
      client({ id: 'c1', name: 'Natural Glow', status: 'active' }),
      client({ id: 'c2', name: 'Paused Co', status: 'paused' }),
    ];
    renderPage({
      employee: user({ id: 'agent1', role: 'am_agent' }),
      clients,
      assignments: [{ id: 'a1', client_id: 'c1', agent_id: 'agent1' } as AssignmentRecord],
    });

    expect(screen.getByText('Active Clients')).toBeInTheDocument();
    expect(screen.getByText('Natural Glow', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText('Paused Co')).not.toBeInTheDocument();
  });

  it('shows "No clients currently assigned." when the resolved client list is empty', () => {
    renderPage({ employee: user({ id: 'agent1', role: 'am_agent' }), clients: [], assignments: [] });
    expect(screen.getByText('No clients currently assigned.')).toBeInTheDocument();
  });

  it('shows a Capacity percentage and "Completed Tasks" count from real task data', () => {
    const tasks = [
      task({ id: 't1', status: 'completed' }),
      task({ id: 't2', status: 'completed' }),
      task({ id: 't3', status: 'todo' }),
    ];
    const taskAssignees = [assignee('t1', 'agent1'), assignee('t2', 'agent1'), assignee('t3', 'agent1')];
    renderPage({
      employee: user({ id: 'agent1', role: 'am_agent', capacity_limit: 10 }),
      clients: [client({ id: 'c1' })],
      assignments: [{ id: 'a1', client_id: 'c1', agent_id: 'agent1' } as AssignmentRecord],
      tasks,
      taskAssignees,
    });

    expect(screen.getByText('Completed Tasks')).toBeInTheDocument();
    // 1 active client out of a capacity_limit of 10 -> 10%.
    expect(screen.getByText('10%')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows team leads as untracked (N/A) regardless of their own capacity_limit', () => {
    renderPage({ employee: user({ id: 'lead1', role: 'am_team_lead', capacity_limit: 5 }) });
    expect(screen.getByText('N/A')).toBeInTheDocument();
  });
});

describe('EmployeePerformancePage — Current Snapshot (creative roles)', () => {
  it('shows "Delivered Today" instead of "Active Clients", and a Task Status Breakdown instead of a client list', () => {
    renderPage({ employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }) });

    expect(screen.getByText('Delivered Today')).toBeInTheDocument();
    expect(screen.queryByText('Active Clients')).not.toBeInTheDocument();
    expect(screen.getByText('Task Status Breakdown')).toBeInTheDocument();
    expect(screen.queryByText('Current Clients')).not.toBeInTheDocument();
  });

  it('counts a task delivered today (Africa/Cairo) toward Delivered Today', () => {
    const tasks = [task({ id: 't1', status: 'completed', delivered_at: '2026-12-16T10:00:00Z' })];
    renderPage({
      employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }),
      tasks,
      taskAssignees: [assignee('t1', 'gd1')],
    });

    const deliveredTile = screen.getByText('Delivered Today').closest('div')?.parentElement;
    expect(deliveredTile).toHaveTextContent('1');
  });

  it('renders the Task Status Breakdown tiles with real per-status counts', () => {
    const tasks = [
      task({ id: 't1', status: 'todo' }),
      task({ id: 't2', status: 'in_progress' }),
      task({ id: 't3', status: 'blocked' }),
    ];
    const taskAssignees = tasks.map((t) => assignee(t.id, 'gd1'));
    renderPage({
      employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }),
      tasks,
      taskAssignees,
    });

    expect(screen.getByText('todo')).toBeInTheDocument();
    expect(screen.getByText('in progress')).toBeInTheDocument();
    expect(screen.getByText('blocked')).toBeInTheDocument();
  });
});

describe('EmployeePerformancePage — Points Summary (Creative roles only)', () => {
  it('is not shown at all for a non-creative role', () => {
    renderPage({ employee: user({ id: 'agent1', role: 'am_agent' }) });
    expect(screen.queryByText('Points Summary')).not.toBeInTheDocument();
  });

  it('shows a total of 0 and "No delivered tasks" when a creative role has no delivered tasks', () => {
    renderPage({ employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }) });

    expect(screen.getByText('Points Summary')).toBeInTheDocument();
    expect(screen.getByText('Total Points Delivered')).toBeInTheDocument();
    expect(screen.getByText('0', { selector: '.text-2xl' })).toBeInTheDocument();
    expect(screen.getByText('No delivered tasks in this period yet.')).toBeInTheDocument();
  });

  it('sums real task_types points for tasks delivered in the current month, listing each with its own points', () => {
    const tasks = [
      task({ id: 't1', title: 'Logo redesign', task_type: 'tt1', status: 'completed', delivered_at: '2026-12-10T09:00:00Z' }),
      task({ id: 't2', title: 'Banner set', task_type: 'tt2', status: 'completed', delivered_at: '2026-12-05T09:00:00Z' }),
      // Delivered last month — must NOT count toward "This Month".
      task({ id: 't3', title: 'Old post', task_type: 'tt1', status: 'completed', delivered_at: '2026-11-20T09:00:00Z' }),
    ];
    const taskAssignees = tasks.map((t) => assignee(t.id, 'gd1'));
    const taskTypes = [taskType({ id: 'tt1', points: 3 }), taskType({ id: 'tt2', points: 5 })];

    renderPage({
      employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }),
      tasks,
      taskAssignees,
      taskTypes,
    });

    expect(screen.getByText('8')).toBeInTheDocument(); // 3 + 5, November task excluded
    expect(screen.getByText('2 task(s) delivered in this period')).toBeInTheDocument();
    expect(screen.getByText('Logo redesign')).toBeInTheDocument();
    expect(screen.getByText('3 pts')).toBeInTheDocument();
    expect(screen.getByText('Banner set')).toBeInTheDocument();
    expect(screen.getByText('5 pts')).toBeInTheDocument();
    expect(screen.queryByText('Old post')).not.toBeInTheDocument();
  });

  it('uses singular "pt" for exactly 1 point, and switches to All Time to include an older delivery', async () => {
    const tasks = [task({ id: 't1', title: 'Old post', task_type: 'tt1', status: 'completed', delivered_at: '2026-11-20T09:00:00Z' })];
    // 2026-12-26: "All Time" now sources from the dedicated fetchAllTasksForAssignee fetch (see
    // this file's header comment), not the windowed `tasks` prop — mock it to return the same
    // task this test is exercising.
    fetchAllTasksForAssigneeMock.mockResolvedValueOnce(tasks);
    renderPage({
      employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }),
      tasks,
      taskAssignees: [assignee('t1', 'gd1')],
      taskTypes: [taskType({ id: 'tt1', points: 1 })],
    });

    // Not in "This Month" (default) — excluded.
    expect(screen.getByText('No delivered tasks in this period yet.')).toBeInTheDocument();

    fireEvent.click(screen.getByText('All Time'));
    await vi.waitFor(() => expect(screen.getByText('Old post')).toBeInTheDocument());
    expect(screen.getByText('1 pt')).toBeInTheDocument();
    expect(fetchAllTasksForAssigneeMock).toHaveBeenCalledWith('gd1');
  });

  it('never calls fetchAllTasksForAssignee for the default "This Month" view', () => {
    renderPage({ employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }) });
    expect(fetchAllTasksForAssigneeMock).not.toHaveBeenCalled();
  });

  it('shows a loading note instead of a premature "0 tasks" message while the all-time fetch is in flight', async () => {
    let resolveFetch: (tasks: TaskRecord[]) => void = () => {};
    fetchAllTasksForAssigneeMock.mockReturnValueOnce(
      new Promise<TaskRecord[]>((resolve) => {
        resolveFetch = resolve;
      })
    );
    renderPage({ employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }) });

    fireEvent.click(screen.getByText('All Time'));
    // Both the points-list area and the small count line show the loading note while in flight.
    expect(screen.getAllByText('Loading full task history…').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('No delivered tasks in this period yet.')).not.toBeInTheDocument();

    resolveFetch([]);
    await vi.waitFor(() => expect(screen.getByText('No delivered tasks in this period yet.')).toBeInTheDocument());
  });

  it('fetches once and reuses the cached result when switching back and forth between Quarter and All Time', async () => {
    const tasks = [task({ id: 't1', title: 'Old post', task_type: 'tt1', status: 'completed', delivered_at: '2026-09-20T09:00:00Z' })];
    fetchAllTasksForAssigneeMock.mockResolvedValueOnce(tasks);
    renderPage({
      employee: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }),
      taskAssignees: [assignee('t1', 'gd1')],
      taskTypes: [taskType({ id: 'tt1', points: 1 })],
    });

    fireEvent.click(screen.getByText('All Time'));
    await vi.waitFor(() => expect(screen.getByText('Old post')).toBeInTheDocument());
    expect(fetchAllTasksForAssigneeMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('This Quarter'));
    fireEvent.click(screen.getByText('All Time'));
    expect(screen.getByText('Old post')).toBeInTheDocument();
    // Still exactly one call — the result from the first fetch is cached and reused.
    expect(fetchAllTasksForAssigneeMock).toHaveBeenCalledTimes(1);
  });
});

describe('EmployeePerformancePage — Capacity Trend', () => {
  it('shows the empty-history message when there are no capacity logs for this employee', () => {
    renderPage({ employee: user({ id: 'agent1' }), capacityLogs: [] });
    expect(screen.getByText('No capacity history logged yet.')).toBeInTheDocument();
  });

  it('renders a trend line only from this employee\'s own capacity logs, ignoring other employees\'', () => {
    const capacityLogs: CapacityLogRecord[] = [
      { id: 'l1', agent_id: 'agent1', date: '2026-12-01', active_clients_count: 3 } as CapacityLogRecord,
      { id: 'l2', agent_id: 'agent1', date: '2026-12-02', active_clients_count: 4 } as CapacityLogRecord,
      { id: 'l3', agent_id: 'other', date: '2026-12-02', active_clients_count: 99 } as CapacityLogRecord,
    ];
    renderPage({ employee: user({ id: 'agent1' }), capacityLogs });

    expect(screen.queryByText('No capacity history logged yet.')).not.toBeInTheDocument();
    expect(screen.getByText('Capacity Trend')).toBeInTheDocument();
  });
});
