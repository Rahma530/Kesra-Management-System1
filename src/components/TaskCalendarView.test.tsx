// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskCalendarView } from './TaskCalendarView';
import type { ClientRecord, TaskRecord, UserRecord } from '../types/database';

// New test file: TaskCalendarView.tsx (261 lines) — next-largest untested file after
// InhouseClientsPanel.tsx finished. Confirmed standalone (mocked as a no-op child in
// CrossTeamTaskBoard.test.tsx). Pure props-driven (tasks/clients/users + onSelectTask), no
// supabase calls. Clock pinned to 2026-06-15 (a Monday) so "today"/month-grid/overdue logic is
// deterministic.

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    title: 'Write brief',
    due_date: '2026-06-15',
    priority: 'medium',
    status: 'todo' as const,
    client_id: 'c1',
    assigned_to: 'u1',
    ...overrides,
  } as TaskRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Kesraa HQ', ...overrides } as ClientRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof TaskCalendarView>[0]> = {}) {
  return {
    tasks: [],
    clients: [client()],
    users: [user()],
    onSelectTask: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T12:00:00'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('TaskCalendarView — month navigation', () => {
  it('starts on the current month and highlights today\'s cell', () => {
    render(<TaskCalendarView {...baseProps()} />);
    expect(screen.getByText('June 2026')).toBeInTheDocument();
    expect(screen.getByText('15')).toHaveClass('bg-purple-600');
  });

  it('navigates to the previous and next month', () => {
    render(<TaskCalendarView {...baseProps()} />);
    fireEvent.click(screen.getByText('June 2026').parentElement!.querySelector('button:nth-of-type(2)')!);
    expect(screen.getByText('May 2026')).toBeInTheDocument();
  });

  it('"Today" button returns to the current month after navigating away', () => {
    render(<TaskCalendarView {...baseProps()} />);
    const nextButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-chevron-right'));
    fireEvent.click(nextButtons[0]);
    fireEvent.click(nextButtons[0]);
    expect(screen.getByText('August 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Today'));
    expect(screen.getByText('June 2026')).toBeInTheDocument();
  });
});

describe('TaskCalendarView — month grid + task chips', () => {
  it('renders a task chip on its due date\'s cell and opens the task on click', () => {
    const onSelectTask = vi.fn();
    const t = task({ id: 't1', title: 'Write brief', due_date: '2026-06-20' });
    render(<TaskCalendarView {...baseProps({ tasks: [t], onSelectTask })} />);
    fireEvent.click(screen.getByText('Write brief'));
    expect(onSelectTask).toHaveBeenCalledWith(t);
  });

  it('shows an overdue warning icon only for an incomplete task past its due date', () => {
    const overdueTask = task({ id: 't1', title: 'Late Task', due_date: '2026-06-10', status: 'todo' });
    const { container } = render(<TaskCalendarView {...baseProps({ tasks: [overdueTask] })} />);
    const chip = screen.getByText('Late Task').closest('button')!;
    expect(chip.querySelector('svg.lucide-triangle-alert, svg.lucide-alert-triangle')).toBeTruthy();
  });

  it('does not show the overdue icon for a completed task past its due date', () => {
    const doneTask = task({ id: 't1', title: 'Done Task', due_date: '2026-06-10', status: 'completed' });
    render(<TaskCalendarView {...baseProps({ tasks: [doneTask] })} />);
    const chip = screen.getByText('Done Task').closest('button')!;
    expect(chip.querySelector('svg.lucide-triangle-alert, svg.lucide-alert-triangle')).toBeNull();
  });

  it('shows only the first 3 tasks on a day plus a "+N more" button for the rest', () => {
    const tasks = Array.from({ length: 5 }, (_, i) => task({ id: `t${i}`, title: `Task ${i}`, due_date: '2026-06-22' }));
    render(<TaskCalendarView {...baseProps({ tasks })} />);
    expect(screen.getByText('Task 0')).toBeInTheDocument();
    expect(screen.getByText('Task 1')).toBeInTheDocument();
    expect(screen.getByText('Task 2')).toBeInTheDocument();
    expect(screen.queryByText('Task 3')).not.toBeInTheDocument();
    expect(screen.getByText('+2 more')).toBeInTheDocument();
  });
});

describe('TaskCalendarView — day-detail expansion', () => {
  it('opens the day-detail view when a day number with tasks is clicked', () => {
    const t = task({ id: 't1', title: 'Write brief', due_date: '2026-06-20' });
    render(<TaskCalendarView {...baseProps({ tasks: [t] })} />);
    fireEvent.click(screen.getByText('20'));
    expect(screen.getByText(/Tasks due/)).toHaveTextContent('Jun 20, 2026');
  });

  it('clicking a day number with no tasks does not open the day-detail view', () => {
    render(<TaskCalendarView {...baseProps({ tasks: [] })} />);
    fireEvent.click(screen.getByText('20'));
    expect(screen.queryByText(/Tasks due/)).not.toBeInTheDocument();
  });

  it('opens the day-detail view via "+N more" and shows client/assignee/priority for each task', () => {
    const tasks = [
      task({ id: 't1', title: 'Task A', due_date: '2026-06-22', client_id: 'c1', assigned_to: 'u1', priority: 'high' }),
      task({ id: 't2', title: 'Task B', due_date: '2026-06-22', client_id: null, assigned_to: null, priority: 'low' }),
      task({ id: 't3', title: 'Task C', due_date: '2026-06-22' }),
      task({ id: 't4', title: 'Task D', due_date: '2026-06-22' }),
    ];
    render(<TaskCalendarView {...baseProps({ tasks })} />);
    fireEvent.click(screen.getByText('+1 more'));
    expect(screen.getAllByText('Task A').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Kesraa HQ').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sara Agent').length).toBeGreaterThan(0);
    expect(screen.getByText('high')).toBeInTheDocument();
    expect(screen.getByText('Unassigned Client')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
  });

  it('shows "Unknown employee" when assigned_to points to a user not in the users list', () => {
    const t = task({ id: 't1', title: 'Task A', due_date: '2026-06-22', assigned_to: 'ghost' });
    render(<TaskCalendarView {...baseProps({ tasks: [t], users: [] })} />);
    fireEvent.click(screen.getByText('22'));
    expect(screen.getByText('Unknown employee')).toBeInTheDocument();
  });

  it('closes the day-detail view via its X button', () => {
    const t = task({ id: 't1', title: 'Task A', due_date: '2026-06-22' });
    render(<TaskCalendarView {...baseProps({ tasks: [t] })} />);
    fireEvent.click(screen.getByText('22'));
    expect(screen.getByText(/Tasks due/)).toBeInTheDocument();
    const closeButton = screen.getByText(/Tasks due/).parentElement!.querySelector('button')!;
    fireEvent.click(closeButton);
    expect(screen.queryByText(/Tasks due/)).not.toBeInTheDocument();
  });

  it('selecting a task from the day-detail view closes it and calls onSelectTask', () => {
    const onSelectTask = vi.fn();
    const t = task({ id: 't1', title: 'Task A', due_date: '2026-06-22' });
    render(<TaskCalendarView {...baseProps({ tasks: [t], onSelectTask })} />);
    fireEvent.click(screen.getByText('22'));
    const matches = screen.getAllByText('Task A');
    fireEvent.click(matches[matches.length - 1]); // the day-detail view's own row (rendered last in the DOM)
    expect(onSelectTask).toHaveBeenCalledWith(t);
    expect(screen.queryByText(/Tasks due/)).not.toBeInTheDocument();
  });
});
