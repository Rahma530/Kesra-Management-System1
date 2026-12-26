import { describe, expect, it } from 'vitest';
import {
  countDeliveredToday,
  countDeliveredTodayByActor,
  getSortedEmployeeTasks,
  getTaskPriorityWeight,
  getTodayStr,
  isTaskDueToday,
  isTaskOverdue,
  isTaskOverdueForAssignee,
  isTaskWorkloadOpen,
  sortTasksByPriorityThenDueDate,
  sumDeliveredTodayPoints,
  sumDeliveredTodayPointsByActor,
  toCairoDateStr,
} from './employeeWork';
import { buildTaskAssigneeIndex } from './taskLifecycle';
import type { TaskRecord } from '../types/database';

// New tests (Phase 2 of the coverage roadmap, continued): employeeWork.ts was still only lightly
// covered. Every function here is pure date/array logic (no network dependency), so the whole
// file is testable directly with fixed timestamps.

const task = (overrides: Partial<TaskRecord>): TaskRecord => ({
  id: 'task-1',
  assigned_to: null,
  status: 'todo',
  priority: 'medium',
  due_date: null,
  revision_count: 0,
  delivered_at: null,
  task_type: null,
  ...overrides,
}) as TaskRecord;

describe('getTodayStr', () => {
  it('returns today in YYYY-MM-DD shape', () => {
    expect(getTodayStr()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('toCairoDateStr', () => {
  it('converts a UTC timestamp to the Africa/Cairo calendar date (UTC+2 in winter, no DST)', () => {
    // 22:30 UTC on 2026-12-15 is already 00:30 the next day in Cairo (UTC+2).
    expect(toCairoDateStr('2026-12-15T22:30:00Z')).toBe('2026-12-16');
  });

  it('keeps the same calendar date when well within the Cairo day', () => {
    expect(toCairoDateStr('2026-12-16T10:00:00Z')).toBe('2026-12-16');
  });
});

describe('countDeliveredToday', () => {
  it('counts a task delivered today where the user is a current assignee', () => {
    const t = task({ id: 't1', delivered_at: '2026-12-16T10:00:00Z' });
    const assignees = [{ task_id: 't1', user_id: 'me' }];
    expect(countDeliveredToday('me', [t], assignees, '2026-12-16')).toBe(1);
  });

  it('excludes a task delivered on a different day', () => {
    const t = task({ id: 't1', delivered_at: '2026-12-15T10:00:00Z' });
    const assignees = [{ task_id: 't1', user_id: 'me' }];
    expect(countDeliveredToday('me', [t], assignees, '2026-12-16')).toBe(0);
  });

  it('excludes a task with no delivered_at', () => {
    const t = task({ id: 't1', delivered_at: null });
    expect(countDeliveredToday('me', [t], [], '2026-12-16')).toBe(0);
  });

  it('excludes a task delivered today where the user is not a current assignee', () => {
    const t = task({ id: 't1', delivered_at: '2026-12-16T10:00:00Z', assigned_to: 'someone-else' });
    expect(countDeliveredToday('me', [t], [], '2026-12-16')).toBe(0);
  });

  it('falls back to the legacy assigned_to column with no task_assignees rows', () => {
    const t = task({ id: 't1', delivered_at: '2026-12-16T10:00:00Z', assigned_to: 'me' });
    expect(countDeliveredToday('me', [t], [], '2026-12-16')).toBe(1);
  });
});

describe('sumDeliveredTodayPoints', () => {
  it('sums points (via task_type) instead of counting 1 per task', () => {
    const t1 = task({ id: 't1', delivered_at: '2026-12-16T10:00:00Z', assigned_to: 'me', task_type: 'type-a' });
    const t2 = task({ id: 't2', delivered_at: '2026-12-16T11:00:00Z', assigned_to: 'me', task_type: 'type-b' });
    const taskTypes = [{ id: 'type-a', points: 3 }, { id: 'type-b', points: 5 }];
    expect(sumDeliveredTodayPoints('me', [t1, t2], [], '2026-12-16', taskTypes)).toBe(8);
  });

  it('contributes 0 for an untagged/unknown task_type', () => {
    const t1 = task({ id: 't1', delivered_at: '2026-12-16T10:00:00Z', assigned_to: 'me', task_type: null });
    expect(sumDeliveredTodayPoints('me', [t1], [], '2026-12-16', [])).toBe(0);
  });
});

describe('countDeliveredTodayByActor', () => {
  it('counts an event that moved a task into completed from a non-delivered status, today, by this actor', () => {
    const events = [{ task_id: 't1', actor_id: 'me', old_value: 'in_progress', new_value: 'completed', created_at: '2026-12-16T10:00:00Z' }];
    expect(countDeliveredTodayByActor('me', events, [], '2026-12-16')).toBe(1);
  });

  it('ignores a no-op re-save where old_value is already a delivered status', () => {
    const events = [{ task_id: 't1', actor_id: 'me', old_value: 'completed', new_value: 'completed', created_at: '2026-12-16T10:00:00Z' }];
    expect(countDeliveredTodayByActor('me', events, [], '2026-12-16')).toBe(0);
  });

  it('ignores an event on a different day', () => {
    const events = [{ task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-15T10:00:00Z' }];
    expect(countDeliveredTodayByActor('me', events, [], '2026-12-16')).toBe(0);
  });

  it('ignores an event whose new_value is not a delivered status', () => {
    const events = [{ task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'in_progress', created_at: '2026-12-16T10:00:00Z' }];
    expect(countDeliveredTodayByActor('me', events, [], '2026-12-16')).toBe(0);
  });

  it('falls back to current task_assignees membership when the event has no actor_id', () => {
    const events = [{ task_id: 't1', actor_id: null, old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T10:00:00Z' }];
    const assignees = [{ task_id: 't1', user_id: 'me' }];
    expect(countDeliveredTodayByActor('me', events, assignees, '2026-12-16')).toBe(1);
  });

  it('counts a task at most once per day even with multiple matching events', () => {
    const events = [
      { task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T09:00:00Z' },
      { task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T11:00:00Z' },
    ];
    expect(countDeliveredTodayByActor('me', events, [], '2026-12-16')).toBe(1);
  });

  // 2026-12-26 CPU-load fix (DailyOperationsModule.tsx's teamWorkloadSummary, same pattern as the
  // capacity.ts assigneeIndex param from PR #548): passing a precomputed buildTaskAssigneeIndex
  // result must produce byte-identical results to the default (no-index) per-call scan.
  it('passing a precomputed assigneeIndex produces identical results to the default (no-index) path', () => {
    const events = [
      { task_id: 't1', actor_id: null, old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T10:00:00Z' },
      { task_id: 't2', actor_id: null, old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T11:00:00Z' },
    ];
    const assignees = [
      { task_id: 't1', user_id: 'me' },
      { task_id: 't2', user_id: 'someone-else' },
    ];
    const assigneeIndex = buildTaskAssigneeIndex(assignees);
    expect(countDeliveredTodayByActor('me', events, assignees, '2026-12-16', assigneeIndex)).toBe(
      countDeliveredTodayByActor('me', events, assignees, '2026-12-16')
    );
    expect(countDeliveredTodayByActor('me', events, assignees, '2026-12-16', assigneeIndex)).toBe(1);
  });
});

describe('sumDeliveredTodayPointsByActor', () => {
  it('sums points for each distinct task delivered today by this actor', () => {
    const events = [
      { task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T09:00:00Z' },
      { task_id: 't2', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T11:00:00Z' },
    ];
    const tasks = [{ id: 't1', task_type: 'type-a' }, { id: 't2', task_type: 'type-b' }];
    const taskTypes = [{ id: 'type-a', points: 4 }, { id: 'type-b', points: 6 }];
    expect(sumDeliveredTodayPointsByActor('me', events, [], tasks, '2026-12-16', taskTypes)).toBe(10);
  });

  it('does not double count the same task delivered twice in one day', () => {
    const events = [
      { task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T09:00:00Z' },
      { task_id: 't1', actor_id: 'me', old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T11:00:00Z' },
    ];
    const tasks = [{ id: 't1', task_type: 'type-a' }];
    const taskTypes = [{ id: 'type-a', points: 4 }];
    expect(sumDeliveredTodayPointsByActor('me', events, [], tasks, '2026-12-16', taskTypes)).toBe(4);
  });

  it('passing a precomputed assigneeIndex produces identical results to the default (no-index) path', () => {
    const events = [
      { task_id: 't1', actor_id: null, old_value: 'todo', new_value: 'completed', created_at: '2026-12-16T09:00:00Z' },
    ];
    const assignees = [{ task_id: 't1', user_id: 'me' }];
    const tasks = [{ id: 't1', task_type: 'type-a' }];
    const taskTypes = [{ id: 'type-a', points: 4 }];
    const assigneeIndex = buildTaskAssigneeIndex(assignees);
    expect(sumDeliveredTodayPointsByActor('me', events, assignees, tasks, '2026-12-16', taskTypes, assigneeIndex)).toBe(
      sumDeliveredTodayPointsByActor('me', events, assignees, tasks, '2026-12-16', taskTypes)
    );
    expect(sumDeliveredTodayPointsByActor('me', events, assignees, tasks, '2026-12-16', taskTypes, assigneeIndex)).toBe(4);
  });
});

describe('isTaskOverdue', () => {
  it('a past-due, not-done task is overdue', () => {
    expect(isTaskOverdue(task({ due_date: '2026-12-10', status: 'in_progress' }), '2026-12-16')).toBe(true);
  });

  it('a task with no due_date is never overdue', () => {
    expect(isTaskOverdue(task({ due_date: null, status: 'in_progress' }), '2026-12-16')).toBe(false);
  });

  it('a done task is never overdue, whatever its due_date', () => {
    expect(isTaskOverdue(task({ due_date: '2026-12-10', status: 'completed' }), '2026-12-16')).toBe(false);
  });

  it('a task due today or in the future is not overdue', () => {
    expect(isTaskOverdue(task({ due_date: '2026-12-16', status: 'todo' }), '2026-12-16')).toBe(false);
    expect(isTaskOverdue(task({ due_date: '2026-12-20', status: 'todo' }), '2026-12-16')).toBe(false);
  });
});

describe('isTaskDueToday', () => {
  it('matches a task whose due_date is exactly today and is not done', () => {
    expect(isTaskDueToday(task({ due_date: '2026-12-16', status: 'todo' }), '2026-12-16')).toBe(true);
  });

  it('does not match a done task due today', () => {
    expect(isTaskDueToday(task({ due_date: '2026-12-16', status: 'completed' }), '2026-12-16')).toBe(false);
  });

  it('does not match a task with no due_date, or a different due date', () => {
    expect(isTaskDueToday(task({ due_date: null, status: 'todo' }), '2026-12-16')).toBe(false);
    expect(isTaskDueToday(task({ due_date: '2026-12-17', status: 'todo' }), '2026-12-16')).toBe(false);
  });
});

describe('isTaskWorkloadOpen', () => {
  it('todo/in_progress/blocked/edit all count as open workload', () => {
    expect(isTaskWorkloadOpen('todo')).toBe(true);
    expect(isTaskWorkloadOpen('in_progress')).toBe(true);
    expect(isTaskWorkloadOpen('blocked')).toBe(true);
    expect(isTaskWorkloadOpen('edit')).toBe(true);
  });

  it('completed/closed are not open workload', () => {
    expect(isTaskWorkloadOpen('completed')).toBe(false);
    expect(isTaskWorkloadOpen('closed')).toBe(false);
  });
});

describe('isTaskOverdueForAssignee', () => {
  it('a past-due, workload-open, never-revised task is overdue for the assignee', () => {
    expect(isTaskOverdueForAssignee({ status: 'in_progress', due_date: '2026-12-10', revision_count: 0 }, '2026-12-16')).toBe(true);
  });

  it('a revision (revision_count > 0) is never shown as overdue, even past its due_date', () => {
    expect(isTaskOverdueForAssignee({ status: 'in_progress', due_date: '2026-12-10', revision_count: 1 }, '2026-12-16')).toBe(false);
  });

  it('a non-workload-open status (completed) is never overdue for the assignee', () => {
    expect(isTaskOverdueForAssignee({ status: 'completed', due_date: '2026-12-10', revision_count: 0 }, '2026-12-16')).toBe(false);
  });

  it('a task with no due_date is never overdue for the assignee', () => {
    expect(isTaskOverdueForAssignee({ status: 'in_progress', due_date: null, revision_count: 0 }, '2026-12-16')).toBe(false);
  });
});

describe('getTaskPriorityWeight', () => {
  it('orders Urgent > High > Medium > Low', () => {
    expect(getTaskPriorityWeight('urgent')).toBe(4);
    expect(getTaskPriorityWeight('high')).toBe(3);
    expect(getTaskPriorityWeight('medium')).toBe(2);
    expect(getTaskPriorityWeight('low')).toBe(1);
  });

  it('an unrecognized priority weighs 0 (default fallback)', () => {
    expect(getTaskPriorityWeight('not_a_real_priority' as never)).toBe(0);
  });
});

describe('sortTasksByPriorityThenDueDate', () => {
  it('sorts by priority first, Urgent before Low', () => {
    const tasks = [task({ id: 'low', priority: 'low' }), task({ id: 'urgent', priority: 'urgent' })];
    expect(sortTasksByPriorityThenDueDate(tasks).map((t) => t.id)).toEqual(['urgent', 'low']);
  });

  it('within the same priority, sorts by closest due date first', () => {
    const tasks = [
      task({ id: 'later', priority: 'medium', due_date: '2026-12-20' }),
      task({ id: 'sooner', priority: 'medium', due_date: '2026-12-16' }),
    ];
    expect(sortTasksByPriorityThenDueDate(tasks).map((t) => t.id)).toEqual(['sooner', 'later']);
  });

  it('does not mutate the input array', () => {
    const tasks = [task({ id: 'a', priority: 'low' }), task({ id: 'b', priority: 'urgent' })];
    const original = [...tasks];
    sortTasksByPriorityThenDueDate(tasks);
    expect(tasks).toEqual(original);
  });
});

describe('getSortedEmployeeTasks', () => {
  it('filters to only this employee\'s tasks, then applies the priority/due-date sort', () => {
    const tasks = [
      task({ id: 'mine-low', assigned_to: 'me', priority: 'low' }),
      task({ id: 'not-mine', assigned_to: 'someone-else', priority: 'urgent' }),
      task({ id: 'mine-urgent', assigned_to: 'me', priority: 'urgent' }),
    ];
    expect(getSortedEmployeeTasks(tasks, 'me').map((t) => t.id)).toEqual(['mine-urgent', 'mine-low']);
  });
});
