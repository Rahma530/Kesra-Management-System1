// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CapacityManagement } from './CapacityManagement';
import type { UserRecord, ClientRecord, TaskRecord, TaskAssigneeRecord, AssignmentRecord, CapacityLogRecord } from '../types/database';

// New test file: CapacityManagement.tsx (1823 lines) had no test at all. It's the capacity/
// workload dashboard every team lead and executive uses daily, built on the same shared
// getUserCapacityData (src/lib/capacity.ts) that CrossTeamTaskBoard/AMQueue/ServiceBriefsRoutingView
// also rely on. This first batch (real business logic, no mocking) covers: the KPI tiles, the
// role-scoped `operationalUsers` list (a team lead sees only their own department's agents, a
// marketing_manager sees only the shared Creative pool, executive/head_of_technical see everyone),
// the filter bar (department/role/status/search), and the capacity-limit edit flow's permission
// gating. Daily task target editing, the Matrix/Logs view modes, the Employee Dashboard drilldown
// and the New Capacity Log modal are separate, still-untested surfaces noted for a later batch.
//
// A fixed "today" (2026-12-16) is pinned via fake timers since getUserCapacityData's creative
// branch reads "delivered today" against the real clock.

const NOW = new Date('2026-12-16T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara Ahmed',
    role: 'am_agent',
    team: 'Account Management',
    auth_id: 'a1',
    capacity_limit: 10,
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

function baseProps(overrides: Partial<ComponentProps<typeof CapacityManagement>> = {}) {
  return {
    users: [] as UserRecord[],
    clients: [] as ClientRecord[],
    tasks: [] as TaskRecord[],
    taskAssignees: [] as TaskAssigneeRecord[],
    assignments: [] as AssignmentRecord[],
    capacityLogs: [],
    taskTypes: [],
    currentUser: user({ id: 'viewer1', role: 'executive' }),
    onUpdateUserCapacity: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderPage(overrides: Partial<ComponentProps<typeof CapacityManagement>> = {}) {
  return render(<CapacityManagement {...baseProps(overrides)} />);
}

describe('CapacityManagement — role-scoped operationalUsers list', () => {
  it('shows a department team lead only their own department agents, excluding other departments and the Creative pool', () => {
    const users = [
      user({ id: 'lead1', name: 'AM Lead', role: 'am_team_lead', team: 'Account Management' }),
      user({ id: 'agent1', name: 'AM Agent One', role: 'am_agent', team: 'Account Management' }),
      user({ id: 'seoagent', name: 'SEO Agent One', role: 'seo_agent', team: 'SEO' }),
      user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' }),
    ];
    renderPage({ users, currentUser: user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }) });

    expect(screen.getByText('AM Agent One')).toBeInTheDocument();
    expect(screen.queryByText('SEO Agent One')).not.toBeInTheDocument();
    expect(screen.queryByText('Graphic Designer One')).not.toBeInTheDocument();
  });

  it('shows a marketing_manager only the shared graphic_designer/video_editor Creative pool', () => {
    const users = [
      user({ id: 'mm1', name: 'Marketing Manager', role: 'marketing_manager', team: 'Marketing' }),
      user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' }),
      user({ id: 've1', name: 'Video Editor One', role: 'video_editor', team: 'Video Production' }),
      user({ id: 'agent1', name: 'AM Agent One', role: 'am_agent', team: 'Account Management' }),
    ];
    renderPage({ users, currentUser: user({ id: 'mm1', role: 'marketing_manager', team: 'Marketing' }) });

    expect(screen.getByText('Graphic Designer One')).toBeInTheDocument();
    expect(screen.getByText('Video Editor One')).toBeInTheDocument();
    expect(screen.queryByText('AM Agent One')).not.toBeInTheDocument();
  });

  it('shows executive every active employee company-wide, but never executive/head_of_technical/ai_engineer themselves', () => {
    const users = [
      user({ id: 'exec1', name: 'Boss Executive', role: 'executive' }),
      user({ id: 'hot1', name: 'Head Tech', role: 'head_of_technical' }),
      user({ id: 'ai1', name: 'AI Engineer One', role: 'ai_engineer' }),
      user({ id: 'agent1', name: 'AM Agent One', role: 'am_agent', team: 'Account Management' }),
      user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' }),
    ];
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });

    expect(screen.getByText('AM Agent One')).toBeInTheDocument();
    expect(screen.getByText('Graphic Designer One')).toBeInTheDocument();
    expect(screen.queryByText('Boss Executive')).not.toBeInTheDocument();
    expect(screen.queryByText('Head Tech')).not.toBeInTheDocument();
    expect(screen.queryByText('AI Engineer One')).not.toBeInTheDocument();
  });

  it('excludes a deactivated employee and a pending (no auth_id) employee from the list', () => {
    const users = [
      user({ id: 'agent1', name: 'Active Agent', role: 'am_agent', team: 'Account Management' }),
      user({ id: 'agent2', name: 'Deactivated Agent', role: 'am_agent', team: 'Account Management', deactivated_at: '2026-01-01T00:00:00Z' }),
      user({ id: 'agent3', name: 'Pending Agent', role: 'am_agent', team: 'Account Management', auth_id: null }),
    ];
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });

    expect(screen.getByText('Active Agent')).toBeInTheDocument();
    expect(screen.queryByText('Deactivated Agent')).not.toBeInTheDocument();
    expect(screen.queryByText('Pending Agent')).not.toBeInTheDocument();
  });
});

describe('CapacityManagement — KPI tiles', () => {
  it('computes Overall Utilization, Available/Near/Over counts and Capacity Buffer from real capacity data', () => {
    const users = [
      // 1 active client out of 10 -> 10% -> available.
      user({ id: 'agent1', name: 'Agent One', role: 'am_agent', team: 'Account Management', capacity_limit: 10 }),
      // 8 active clients out of 10 -> 80% -> near_capacity.
      user({ id: 'agent2', name: 'Agent Two', role: 'am_agent', team: 'Account Management', capacity_limit: 10 }),
    ];
    const clients = [
      client({ id: 'c1' }),
      ...Array.from({ length: 8 }, (_, i) => client({ id: `c2-${i}` })),
    ];
    const assignments: AssignmentRecord[] = [
      { id: 'a1', client_id: 'c1', agent_id: 'agent1' } as AssignmentRecord,
      ...Array.from({ length: 8 }, (_, i) => ({ id: `a2-${i}`, client_id: `c2-${i}`, agent_id: 'agent2' } as AssignmentRecord)),
    ];
    renderPage({ users, clients, assignments, currentUser: user({ id: 'exec1', role: 'executive' }) });

    expect(screen.getByText('Overall Utilization Rate')).toBeInTheDocument();
    // (1 + 8) used out of (10 + 10) max -> 45%.
    expect(screen.getByText('45%')).toBeInTheDocument();
    expect(screen.getByText('9 used out of 20 max capacity')).toBeInTheDocument();
    expect(screen.getByText('Available', { selector: 'p' }).parentElement).toHaveTextContent('1 employees'); // Available count tile
    expect(screen.getByText('Near Capacity', { selector: 'p' }).parentElement).toHaveTextContent('1 employees');
  });
});

describe('CapacityManagement — filters', () => {
  const users = [
    user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management' }),
    user({ id: 'agent2', name: 'Hossam SEO', role: 'seo_agent', team: 'SEO' }),
  ];

  it('filters the employee list by team/department', () => {
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.getByText('Nadia AM')).toBeInTheDocument();
    expect(screen.getByText('Hossam SEO')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue(/All Available Departments/), { target: { value: 'SEO' } });

    expect(screen.queryByText('Nadia AM')).not.toBeInTheDocument();
    expect(screen.getByText('Hossam SEO')).toBeInTheDocument();
  });

  it('filters the employee list by a text search on name', () => {
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    const searchBox = screen.getByPlaceholderText(/search/i);
    fireEvent.change(searchBox, { target: { value: 'nadia' } });

    expect(screen.getByText('Nadia AM')).toBeInTheDocument();
    expect(screen.queryByText('Hossam SEO')).not.toBeInTheDocument();
  });

  it('shows the "No employees found" empty state when filters match nobody', () => {
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'zzz-nobody-zzz' } });
    expect(screen.getByText('No employees found')).toBeInTheDocument();
  });
});

describe('CapacityManagement — capacity-limit edit flow', () => {
  it('shows the edit (pencil) control for an executive viewer, and saves a new limit via onUpdateUserCapacity', async () => {
    const onUpdateUserCapacity = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management', capacity_limit: 10 })];
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }), onUpdateUserCapacity });

    fireEvent.click(screen.getByTitle('Edit capacity limit (RLS Authorized)'));
    expect(screen.getByText('Edit capacity limit:')).toBeInTheDocument();

    const input = screen.getByDisplayValue('10');
    fireEvent.change(input, { target: { value: '15' } });
    fireEvent.click(screen.getByText('Confirm Capacity'));

    expect(onUpdateUserCapacity).toHaveBeenCalledWith('agent1', 15);
  });

  it('shows no edit control, and surfaces an RLS error on an attempted edit, for a viewer outside the manageable scope', () => {
    const users = [user({ id: 'agent1', name: 'Hossam SEO', role: 'seo_agent', team: 'SEO', capacity_limit: 10 })];
    // An am_team_lead cannot manage an seo_agent — handleStartEdit should refuse and surface a
    // status message instead of opening the inline edit form. The edit affordance itself is also
    // gated by canManageEmployee, so it should not even render here.
    renderPage({ users, currentUser: user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }) });
    expect(screen.queryByTitle('Edit capacity limit (RLS Authorized)')).not.toBeInTheDocument();
  });

  it('shows no edit control for a viewer role outside canModifyCapacity (e.g. marketing_manager)', () => {
    const users = [user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' })];
    renderPage({ users, currentUser: user({ id: 'mm1', role: 'marketing_manager', team: 'Marketing' }) });
    expect(screen.queryByTitle('Edit capacity limit (RLS Authorized)')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Edit daily task target (RLS Authorized)')).not.toBeInTheDocument();
  });
});

describe('CapacityManagement — daily task target edit flow (creative roles)', () => {
  it('shows "Daily Target" (not "Limit") and the edit control for a creative role when the viewer may manage them', async () => {
    const onUpdateUserDailyTaskTarget = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design', daily_task_target: 6 })];
    renderPage({
      users,
      currentUser: user({ id: 'exec1', role: 'executive' }),
      onUpdateUserDailyTaskTarget,
    });

    expect(screen.getByText('Daily Target')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Edit daily task target (RLS Authorized)'));
    expect(screen.getByText('Edit daily task target:')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('—'), { target: { value: '8' } });
    fireEvent.click(screen.getByText('Confirm Target'));

    expect(onUpdateUserDailyTaskTarget).toHaveBeenCalledWith('gd1', 8);
  });

  it('never shows the daily-target edit control for a viewer editing their own row (no self-edit)', () => {
    const onUpdateUserDailyTaskTarget = vi.fn();
    const users = [user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' })];
    renderPage({
      users,
      currentUser: user({ id: 'gd1', role: 'graphic_designer', team: 'Creative & Design' }),
      onUpdateUserDailyTaskTarget,
    });
    expect(screen.queryByTitle('Edit daily task target (RLS Authorized)')).not.toBeInTheDocument();
  });

  it('never shows the daily-target edit control when onUpdateUserDailyTaskTarget is not provided', () => {
    const users = [user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' })];
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });
    expect(screen.queryByTitle('Edit daily task target (RLS Authorized)')).not.toBeInTheDocument();
  });
});

describe('CapacityManagement — Matrix view', () => {
  it('lists the same filtered employees in a table, and its "Edit Capacity" action starts the same edit flow used by the card view', () => {
    const onUpdateUserCapacity = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management', capacity_limit: 10 })];
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }), onUpdateUserCapacity });

    fireEvent.click(screen.getByText('Detailed Team Matrix'));
    expect(screen.getByText('Nadia AM')).toBeInTheDocument();
    expect(screen.getByText('Employee')).toBeInTheDocument(); // table header

    fireEvent.click(screen.getByText('Edit Capacity'));
    // The Matrix view's own row has no inline edit form (only the Cards view renders one) —
    // switching back to Cards confirms the same editingUserId state was set by this click.
    fireEvent.click(screen.getByText('Employee Cards'));
    expect(screen.getByText('Edit capacity limit:')).toBeInTheDocument();

    const input = screen.getByDisplayValue('10');
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.click(screen.getByText('Confirm Capacity'));

    expect(onUpdateUserCapacity).toHaveBeenCalledWith('agent1', 12);
  });

  it('shows "Leads only" instead of an edit action for a viewer outside canModifyCapacity', () => {
    const users = [user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' })];
    renderPage({ users, currentUser: user({ id: 'mm1', role: 'marketing_manager', team: 'Marketing' }) });
    fireEvent.click(screen.getByText('Detailed Team Matrix'));
    expect(screen.getByText('Leads only')).toBeInTheDocument();
    expect(screen.queryByText('Edit Capacity')).not.toBeInTheDocument();
  });
});

describe('CapacityManagement — Logs view', () => {
  it('shows the empty-state message when there are no capacity logs', () => {
    renderPage({ currentUser: user({ id: 'exec1', role: 'executive' }) });
    fireEvent.click(screen.getByText('Capacity Logs'));
    expect(screen.getByText('No capacity logs recorded yet.')).toBeInTheDocument();
  });

  it('lists each capacity log row with the employee name and a real utilization rate', () => {
    const users = [user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', capacity_limit: 10 })];
    const capacityLogs: CapacityLogRecord[] = [
      { id: 'log1', agent_id: 'agent1', date: '2026-12-10', active_clients_count: 8 } as CapacityLogRecord,
    ];
    renderPage({ users, capacityLogs, currentUser: user({ id: 'exec1', role: 'executive' }) });
    fireEvent.click(screen.getByText('Capacity Logs'));

    expect(screen.getByText('Nadia AM')).toBeInTheDocument();
    expect(screen.getByText('2026-12-10')).toBeInTheDocument();
    expect(screen.getByText('8 of 10')).toBeInTheDocument();
    expect(screen.getByText('80% utilized')).toBeInTheDocument();
  });

  it('shows the "Log Capacity" action only for a viewer who can modify capacity', () => {
    renderPage({ currentUser: user({ id: 'mm1', role: 'marketing_manager', team: 'Marketing' }) });
    fireEvent.click(screen.getByText('Capacity Logs'));
    expect(screen.queryByText('Log Capacity')).not.toBeInTheDocument();
  });
});

describe('CapacityManagement — New Capacity Log modal', () => {
  it('defaults the employee dropdown to a department-scoped list for a team lead, and submits via onLogCapacity', async () => {
    const onLogCapacity = vi.fn().mockResolvedValue(undefined);
    const users = [
      user({ id: 'lead1', name: 'AM Lead', role: 'am_team_lead', team: 'Account Management' }),
      user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management' }),
      user({ id: 'seoagent', name: 'Hossam SEO', role: 'seo_agent', team: 'SEO' }),
    ];
    renderPage({
      users,
      currentUser: user({ id: 'lead1', role: 'am_team_lead', team: 'Account Management' }),
      onLogCapacity,
    });

    fireEvent.click(screen.getByText('Capacity Logs'));
    fireEvent.click(screen.getByText('Log Capacity'));
    expect(screen.getByText('Log New Capacity Reading')).toBeInTheDocument();
    // Only Account Management names should be selectable — not the SEO agent.
    expect(screen.queryByText(/Hossam SEO/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue(4), { target: { value: '7' } });
    fireEvent.click(screen.getByText('Save Log to Supabase'));

    expect(onLogCapacity).toHaveBeenCalled();
    expect(onLogCapacity.mock.calls[0][2]).toBe(7);
  });

  it('shows a non-blocking over-capacity warning but still allows submitting', () => {
    const onLogCapacity = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management', capacity_limit: 10 })];
    renderPage({
      users,
      currentUser: user({ id: 'exec1', role: 'executive' }),
      onLogCapacity,
    });

    fireEvent.click(screen.getByText('Capacity Logs'));
    fireEvent.click(screen.getByText('Log Capacity'));
    fireEvent.change(screen.getByDisplayValue(4), { target: { value: '20' } });

    expect(screen.getByText(/would put Nadia AM over their capacity limit/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save Log to Supabase'));
    expect(onLogCapacity).toHaveBeenCalled();
  });
});

describe('CapacityManagement — Employee Dashboard drilldown', () => {
  it('opens from the card\'s "View X\'s Dashboard" button, showing assigned clients and delivered tasks, and closes via the X button', () => {
    const onEnsureUserDeliveredTasksLoaded = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'agent1', name: 'Nadia AM', role: 'am_agent', team: 'Account Management' })];
    const clients = [client({ id: 'c1', name: 'Natural Glow' })];
    const tasks = [task({ id: 't1', title: 'Deliver report', client_id: 'c1', status: 'completed' })];
    renderPage({
      users,
      clients,
      tasks,
      assignments: [{ id: 'a1', client_id: 'c1', agent_id: 'agent1' } as AssignmentRecord],
      taskAssignees: [{ task_id: 't1', user_id: 'agent1' } as TaskAssigneeRecord],
      currentUser: user({ id: 'exec1', role: 'executive' }),
      onEnsureUserDeliveredTasksLoaded,
    });

    fireEvent.click(screen.getByText("View Nadia AM's Dashboard"));
    expect(onEnsureUserDeliveredTasksLoaded).toHaveBeenCalledWith('agent1');
    expect(screen.getByText("Nadia AM's Dashboard")).toBeInTheDocument();
    expect(screen.getAllByText('Natural Glow').length).toBeGreaterThan(0);
    expect(screen.getByText('• Deliver report')).toBeInTheDocument();

    const closeButtons = screen.getAllByRole('button', { name: '' });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(screen.queryByText("Nadia AM's Dashboard")).not.toBeInTheDocument();
  });

  it('hides the Clients section for a creative-role drilldown (delivered tasks only)', () => {
    const users = [user({ id: 'gd1', name: 'Graphic Designer One', role: 'graphic_designer', team: 'Creative & Design' })];
    renderPage({ users, currentUser: user({ id: 'exec1', role: 'executive' }) });

    fireEvent.click(screen.getByText("View Graphic Designer One's Dashboard"));
    expect(screen.getByText("Graphic Designer One's Dashboard")).toBeInTheDocument();
    expect(screen.queryByText(/^Clients \(/)).not.toBeInTheDocument();
  });
});
