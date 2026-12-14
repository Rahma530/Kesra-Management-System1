import { describe, expect, it } from 'vitest';
import { isTaskWorkloadOpen, isTaskOverdueForAssignee } from './employeeWork';
import { resolveDailyWorkCapacityLimit, resolveCapacityLimit } from './capacity';
import { MAX_TASKS_PER_DAY } from '../config/designerScheduling';
import { UserRecord } from '../types/database';

// Ported from scripts/checkInReviewNotWorkload.ts, as part of the project's testing-strategy
// plan. Covers the pure-JS mirrors of the "in_review is not workload" owner decisions — see
// supabase/migrations/20261112000000_in_review_not_workload.sql's own header comment for the full
// list, and supabase/migrations/20270103000000_retire_in_review_add_edit_status.sql for how
// 'in_review' was later retired and 'edit' added (isTaskWorkloadOpen now also covers 'edit' — a
// duplicated task is new, open workload, the opposite of "delivered, waiting on the client").
// isTaskWorkloadOpen/isTaskOverdueForAssignee live in src/lib/employeeWork.ts,
// resolveDailyWorkCapacityLimit in src/lib/capacity.ts. The DB trigger/function side
// (delivered_at/revision_count tracking, get_user_schedule_load's status filters) is covered
// separately by supabase/verification/20261112000000_in_review_not_workload_tests.sql — nothing
// here touches a database.

function makeUser(overrides: Partial<UserRecord>): UserRecord {
  return {
    id: 'u1',
    name: 'Test User',
    email: 'test@example.com',
    role: 'graphic_designer',
    team: 'Creative & Design',
    auth_id: 'auth-1',
    deactivated_at: null,
    capacity_limit: null,
    ...overrides,
  } as UserRecord;
}

describe('isTaskWorkloadOpen()', () => {
  it('is true for todo/in_progress/blocked/edit', () => {
    expect(isTaskWorkloadOpen('todo')).toBe(true);
    expect(isTaskWorkloadOpen('in_progress')).toBe(true);
    expect(isTaskWorkloadOpen('blocked')).toBe(true);
    // 'edit' is workload-open — a duplicated task is new, open work.
    expect(isTaskWorkloadOpen('edit')).toBe(true);
  });

  it('is false for completed/closed', () => {
    expect(isTaskWorkloadOpen('completed')).toBe(false);
    expect(isTaskWorkloadOpen('closed')).toBe(false);
  });
});

describe('isTaskOverdueForAssignee()', () => {
  // Overdue = workload-open AND past due AND never revised.
  const today = '2026-10-16';

  it('is true for a plain overdue todo task with no revisions', () => {
    expect(isTaskOverdueForAssignee({ status: 'todo', due_date: '2026-10-10', revision_count: 0 }, today)).toBe(true);
  });

  it('is true for an overdue edit-column task, same as any other open task (not "waiting on the client")', () => {
    expect(isTaskOverdueForAssignee({ status: 'edit', due_date: '2026-10-10', revision_count: 0 }, today)).toBe(true);
  });

  it('is false for a revision (revision_count > 0), even past its due_date, whether todo or in_progress', () => {
    expect(isTaskOverdueForAssignee({ status: 'todo', due_date: '2026-10-10', revision_count: 1 }, today)).toBe(false);
    expect(isTaskOverdueForAssignee({ status: 'in_progress', due_date: '2026-10-10', revision_count: 2 }, today)).toBe(false);
  });

  it('is false for a completed task, regardless of revision_count or due_date', () => {
    expect(isTaskOverdueForAssignee({ status: 'completed', due_date: '2026-10-10', revision_count: 0 }, today)).toBe(false);
  });

  it('is false when not yet due, or when there is no due_date at all', () => {
    expect(isTaskOverdueForAssignee({ status: 'todo', due_date: '2026-10-20', revision_count: 0 }, today)).toBe(false);
    expect(isTaskOverdueForAssignee({ status: 'todo', due_date: null, revision_count: 0 }, today)).toBe(false);
  });

  it('treats a missing revision_count as 0, not a thrown error or a suppressed Overdue', () => {
    // Real rows written before this migration have no such guarantee from the type system alone.
    expect(isTaskOverdueForAssignee({ status: 'todo', due_date: '2026-10-10' } as any, today)).toBe(true);
  });
});

describe('resolveDailyWorkCapacityLimit()', () => {
  it('defaults to MAX_TASKS_PER_DAY (6) for the three creative roles when capacity_limit is unset', () => {
    expect(resolveDailyWorkCapacityLimit(makeUser({ role: 'graphic_designer', capacity_limit: null }))).toBe(MAX_TASKS_PER_DAY);
    expect(resolveDailyWorkCapacityLimit(makeUser({ role: 'video_editor', capacity_limit: null }))).toBe(MAX_TASKS_PER_DAY);
    expect(resolveDailyWorkCapacityLimit(makeUser({ role: 'ui_ux_designer', capacity_limit: null }))).toBe(MAX_TASKS_PER_DAY);
  });

  it('is unchanged for a non-creative role — still resolveCapacityLimit()\'s own default', () => {
    expect(resolveDailyWorkCapacityLimit(makeUser({ role: 'seo_agent', capacity_limit: null }))).toBe(
      resolveCapacityLimit(makeUser({ role: 'seo_agent', capacity_limit: null }))
    );
  });

  it('lets an explicitly admin-set capacity_limit win over the creative-role default of 6', () => {
    expect(resolveDailyWorkCapacityLimit(makeUser({ role: 'graphic_designer', capacity_limit: 10 }))).toBe(10);
  });
});
