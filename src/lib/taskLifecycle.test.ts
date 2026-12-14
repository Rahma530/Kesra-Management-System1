import { describe, expect, it } from 'vitest';
import { canCloseTask } from './taskLifecycle';
import { TaskAssigneeRecord, TaskRecord, UserRecord } from '../types/database';

// Ported from scripts/checkCanCloseTask.ts, as part of the project's testing-strategy plan.
// Covers canCloseTask() (src/lib/taskLifecycle.ts) — the Close Task UI gate, which must match
// task_closable() (supabase/migrations/20261104000000_task_visibility_functions.sql), the
// function tasks_update_rls's own server-side closing check calls
// (20261104100000_task_visibility_cutover.sql): the creator, ANY current assignee (every row in
// task_assignees, not only the legacy single assigned_to column), or an admin role
// (executive/head_of_technical) may close a task. Everyone else — including a role that can see
// or even edit a task through some other door (sales, marketing_manager, and ai_engineer,
// de-privileged to an ordinary agent role at the owner's explicit request) — may not unless
// they're the creator or a current assignee like anyone else.

// One task: created by 'creator1', legacy assigned_to = 'primary1' (the oldest/first assignee —
// set_task_assignees' reverse trigger keeps this in sync with task_assignees going forward), with
// task_assignees carrying BOTH 'primary1' and a later, non-primary co-assignee 'co1'. 'removed1'
// is deliberately NOT a row here, simulating someone set_task_assignees has since dropped from the
// list — canCloseTask must judge CURRENT membership only, never anyone's past presence.
const task = {
  id: 'task-1',
  created_by: 'creator1',
  assigned_to: 'primary1',
} as Pick<TaskRecord, 'id' | 'created_by' | 'assigned_to'>;

const taskAssignees = [
  { task_id: 'task-1', user_id: 'primary1' },
  { task_id: 'task-1', user_id: 'co1' },
] as Pick<TaskAssigneeRecord, 'task_id' | 'user_id'>[];

const user = (id: string, role: UserRecord['role']): Pick<UserRecord, 'id' | 'role'> => ({ id, role });

describe('canCloseTask()', () => {
  it('allows the primary assignee (legacy assigned_to + a task_assignees row)', () => {
    expect(canCloseTask(task, user('primary1', 'seo_agent'), taskAssignees)).toBe(true);
  });

  it('allows a non-primary co-assignee (task_assignees row only)', () => {
    expect(canCloseTask(task, user('co1', 'graphic_designer'), taskAssignees)).toBe(true);
  });

  it('allows the creator', () => {
    expect(canCloseTask(task, user('creator1', 'seo_agent'), taskAssignees)).toBe(true);
  });

  it('allows an admin role (executive/head_of_technical) even when unrelated to the task', () => {
    expect(canCloseTask(task, user('exec1', 'executive'), taskAssignees)).toBe(true);
    expect(canCloseTask(task, user('hot1', 'head_of_technical'), taskAssignees)).toBe(true);
  });

  it('rejects an unrelated employee', () => {
    expect(canCloseTask(task, user('bystander1', 'seo_agent'), taskAssignees)).toBe(false);
  });

  it('rejects sales and marketing_manager, even though they can see/edit the task through other doors', () => {
    expect(canCloseTask(task, user('sales1', 'sales'), taskAssignees)).toBe(false);
    expect(canCloseTask(task, user('mm1', 'marketing_manager'), taskAssignees)).toBe(false);
  });

  it('rejects ai_engineer, unrelated to the task (de-privileged to an ordinary agent role)', () => {
    expect(canCloseTask(task, user('ai1', 'ai_engineer'), taskAssignees)).toBe(false);
  });

  it('rejects a removed assignee who no longer has a current task_assignees row — judges current membership only', () => {
    expect(canCloseTask(task, user('removed1', 'seo_agent'), taskAssignees)).toBe(false);
  });
});
