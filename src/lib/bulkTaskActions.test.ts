import { describe, expect, it } from 'vitest';
import {
  checkBulkStatusChange,
  checkBulkAssigneeEdit,
  checkBulkDuplicate,
  resolveBulkAssigneeIds,
  runBulkTaskAction,
  collectDescendantTaskIds,
  summarizeBulkOutcomes,
  MAX_BULK_TASKS,
} from './bulkTaskActions';
import { TaskAssigneeRecord, TaskRecord, UserRecord } from '../types/database';

// Ported from scripts/checkBulkTaskActions.ts, as part of the project's testing-strategy plan.
// Covers src/lib/bulkTaskActions.ts — the Table view's bulk-action toolbar
// (CrossTeamTaskBoard.tsx) must never grant anything the single-task UI wouldn't, must never stop
// early on one task's skip/failure (no all-or-nothing), and Duplicate's "include subtasks" must
// walk the full subtree, any depth, same as delete_tasks()'s own definition.

const user = (id: string, role: UserRecord['role'], team: string | null = null): Pick<UserRecord, 'id' | 'role' | 'team'> => ({
  id,
  role,
  team,
});

describe('checkBulkStatusChange()', () => {
  const openTask = { id: 't1', created_by: 'creator1', assigned_to: 'primary1', status: 'in_progress' } as Pick<
    TaskRecord,
    'id' | 'created_by' | 'assigned_to' | 'status'
  >;
  const completedTask = { ...openTask, status: 'completed' } as typeof openTask;
  const taskAssignees = [{ task_id: 't1', user_id: 'primary1' }] as Pick<TaskAssigneeRecord, 'task_id' | 'user_id'>[];

  it('is unrestricted for any non-"closed" target, no matter who is asking or the task\'s own status', () => {
    expect(checkBulkStatusChange(openTask, 'edit', user('bystander', 'seo_agent'), taskAssignees)).toEqual({ allowed: true });
  });

  it('allows "closed" for the creator or an admin once the task has reached completed', () => {
    expect(checkBulkStatusChange(completedTask, 'closed', user('creator1', 'seo_agent'), taskAssignees)).toEqual({ allowed: true });
    expect(checkBulkStatusChange(completedTask, 'closed', user('exec1', 'executive'), taskAssignees)).toEqual({ allowed: true });
  });

  it('rejects "closed" for an unrelated employee', () => {
    expect(checkBulkStatusChange(completedTask, 'closed', user('bystander', 'seo_agent'), taskAssignees).allowed).toBe(false);
  });

  it('rejects "closed" for the creator when the task has not reached completed', () => {
    expect(checkBulkStatusChange(openTask, 'closed', user('creator1', 'seo_agent'), taskAssignees).allowed).toBe(false);
  });
});

describe('checkBulkAssigneeEdit()', () => {
  const task = { id: 't1', created_by: 'creator1', client_id: null, assigned_to: 'primary1' } as Pick<
    TaskRecord,
    'id' | 'created_by' | 'client_id' | 'assigned_to'
  >;
  const taskAssignees = [{ task_id: 't1', user_id: 'primary1' }] as Pick<TaskAssigneeRecord, 'task_id' | 'user_id'>[];
  const users: Pick<UserRecord, 'id' | 'team'>[] = [];
  const clients: { id: string; am_agent_id: string | null }[] = [];

  it('allows the creator and the current assignee', () => {
    expect(checkBulkAssigneeEdit(task, user('creator1', 'seo_agent'), taskAssignees, users, clients)).toEqual({ allowed: true });
    expect(checkBulkAssigneeEdit(task, user('primary1', 'seo_agent'), taskAssignees, users, clients)).toEqual({ allowed: true });
  });

  it('rejects an unrelated employee', () => {
    expect(checkBulkAssigneeEdit(task, user('bystander', 'seo_agent'), taskAssignees, users, clients).allowed).toBe(false);
  });

  it('rejects sales, even as the creator — sales may never edit assignees', () => {
    expect(checkBulkAssigneeEdit(task, user('sales1', 'sales'), taskAssignees, users, clients).allowed).toBe(false);
  });
});

describe('checkBulkDuplicate()', () => {
  it('allows a normal role and an admin role to duplicate', () => {
    expect(checkBulkDuplicate({ role: 'seo_agent' })).toEqual({ allowed: true });
    expect(checkBulkDuplicate({ role: 'executive' })).toEqual({ allowed: true });
  });

  it('never allows sales to duplicate (create) a task', () => {
    expect(checkBulkDuplicate({ role: 'sales' }).allowed).toBe(false);
  });
});

describe('resolveBulkAssigneeIds()', () => {
  it('"add" merges and dedupes', () => {
    expect(resolveBulkAssigneeIds('add', ['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('"remove" drops only the picked ids', () => {
    expect(resolveBulkAssigneeIds('remove', ['a', 'b', 'c'], ['b'])).toEqual(['a', 'c']);
  });

  it('"replace" discards the old list and dedupes the new one', () => {
    expect(resolveBulkAssigneeIds('replace', ['a', 'b'], ['c', 'c'])).toEqual(['c']);
  });
});

describe('runBulkTaskAction() / summarizeBulkOutcomes()', () => {
  it('attempts every task exactly once, in order, never stopping early on a skip or a failure (no all-or-nothing)', async () => {
    const attempted: string[] = [];
    const outcomes = await runBulkTaskAction(['t1', 't2', 't3'], {
      canPerform: (taskId) => (taskId === 't2' ? { allowed: false, reason: 'no permission for t2' } : { allowed: true }),
      perform: async (taskId) => {
        attempted.push(taskId);
        if (taskId === 't3') throw new Error('boom');
      },
    });

    expect(attempted).toEqual(['t1', 't3']);
    const summary = summarizeBulkOutcomes(outcomes);
    expect(summary.succeeded).toEqual(['t1']);
    expect(summary.skipped.map((s) => s.taskId)).toEqual(['t2']);
    expect(summary.skipped[0]?.reason).toBe('no permission for t2');
    expect(summary.failed.map((f) => f.taskId)).toEqual(['t3']);
    expect(summary.failed[0]?.reason).toBe('boom');
  });
});

describe('collectDescendantTaskIds()', () => {
  const allTasks = [
    { id: 'parent', parent_task_id: null },
    { id: 'child1', parent_task_id: 'parent' },
    { id: 'child2', parent_task_id: 'parent' },
    { id: 'grandchild1', parent_task_id: 'child1' },
    { id: 'unrelated', parent_task_id: null },
  ] as Pick<TaskRecord, 'id' | 'parent_task_id'>[];

  it('collects every depth of descendant, excluding unrelated tasks', () => {
    expect(collectDescendantTaskIds('parent', allTasks).slice().sort()).toEqual(['child1', 'child2', 'grandchild1']);
  });

  it('returns an empty list for a leaf task', () => {
    expect(collectDescendantTaskIds('grandchild1', allTasks)).toEqual([]);
  });
});

describe('MAX_BULK_TASKS', () => {
  it('is 100', () => {
    expect(MAX_BULK_TASKS).toBe(100);
  });
});
