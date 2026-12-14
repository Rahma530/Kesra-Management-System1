import { describe, expect, it } from 'vitest';
import { buildScheduleLoadByDate, isCreativeAssignee, suggestDueDateAndHours } from './designerScheduling';
import { ESTIMATED_HOURS_PER_TASK, MAX_TASKS_PER_DAY } from '../config/designerScheduling';

// Ported from scripts/checkDesignerScheduling.ts, as part of the project's testing-strategy plan.
// Covers src/lib/designerScheduling.ts — the designer-scheduling suggestion algorithm (6
// tasks/day cap, Saturday-Thursday work week, today/past-vs-future counting rule) — directly
// related to the Capacity model (src/lib/capacity.ts, already ported in capacity.test.ts), since
// both share MAX_TASKS_PER_DAY and the same creative-role concept.
//
// Reference dates are fixed (never computed from `new Date()`, so the suite's result never
// depends on when it runs): 2026-10-15 is a Thursday, 2026-10-16 a Friday, 2026-10-17 a Saturday,
// 2026-10-13 a Tuesday, 2026-10-14 a Wednesday.

describe('suggestDueDateAndHours', () => {
  it('suggests an empty day immediately, with no warning', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: {} });
    expect(result.dueDate).toBe('2026-10-15');
    expect(result.taskCountOnDate).toBe(0);
    expect(result.warning).toBe(false);
    expect(result.estimatedHours).toBe(ESTIMATED_HOURS_PER_TASK);
  });

  it('picks a day with 5 tasks already booked, but warns since this would reach the cap', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: { '2026-10-15': 5 } });
    expect(result.dueDate).toBe('2026-10-15');
    expect(result.taskCountOnDate).toBe(5);
    expect(result.warning).toBe(true);
  });

  it('never suggests a day already exactly at the cap', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: { '2026-10-15': MAX_TASKS_PER_DAY } });
    expect(result.dueDate).not.toBe('2026-10-15');
  });

  it('moves a 7th task to the very next working day (ordinary weekday, no skip needed)', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-13', loadByDate: { '2026-10-13': MAX_TASKS_PER_DAY } });
    expect(result.dueDate).toBe('2026-10-14');
    expect(result.taskCountOnDate).toBe(0);
  });

  it('skips both a full Thursday and the following Friday, landing on Saturday', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: { '2026-10-15': MAX_TASKS_PER_DAY } });
    expect(result.dueDate).toBe('2026-10-17');
    expect(result.daysSkipped).toBe(2);
  });

  it('skips Friday entirely, even when it is empty — the work week excludes it outright', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-16', loadByDate: {} });
    expect(result.dueDate).toBe('2026-10-17');
    expect(result.daysSkipped).toBe(1);
  });

  it('moves forward when today itself is already at the cap, same as any other day', () => {
    const todayStr = '2026-10-15';
    const result = suggestDueDateAndHours({ anchorDate: todayStr, loadByDate: { [todayStr]: MAX_TASKS_PER_DAY } });
    expect(result.dueDate).not.toBe(todayStr);
  });

  it('a multi-client batch (taskCount) warns once existing load + the batch reaches the cap, while the day is still picked', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: { '2026-10-15': 4 }, taskCount: 2 });
    expect(result.dueDate).toBe('2026-10-15');
    expect(result.warning).toBe(true);
  });

  it('the same existing load with a single task (default taskCount) does not warn', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: { '2026-10-15': 4 } });
    expect(result.warning).toBe(false);
  });

  it('never blocks: a fully-booked 90-day lookahead window still returns a flagged suggestion instead of throwing', () => {
    const loadByDate: Record<string, number> = {};
    let d = '2026-10-15';
    for (let i = 0; i < 90; i++) {
      loadByDate[d] = MAX_TASKS_PER_DAY + 3;
      const [y, m, day] = d.split('-').map(Number);
      d = new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10);
    }
    expect(() => suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate })).not.toThrow();
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate });
    expect(result.warning).toBe(true);
  });
});

describe('suggestDueDateAndHours — carriedOverCount', () => {
  // carried_over_count comes from get_user_schedule_load() (see
  // supabase/migrations/20261111000000_user_schedule_load_carry_over.sql): added into the FIRST
  // working day's load exactly once, never folded into loadByDate by the caller, never mutates
  // anything — the function stays pure.

  it('0/omitted carriedOverCount behaves identically to a call with none at all', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: { '2026-10-15': 4 } });
    expect(result.dueDate).toBe('2026-10-15');
    expect(result.taskCountOnDate).toBe(4);
    expect(result.warning).toBe(false);
  });

  it('2 carried over + an empty day: still picked, taskCountOnDate reflects the carry-over alone, no warning', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate: {}, carriedOverCount: 2 });
    expect(result.dueDate).toBe('2026-10-15');
    expect(result.taskCountOnDate).toBe(2);
    expect(result.warning).toBe(false);
  });

  it('2 carried over + 4 due today (= 6, full) moves to the next working day, applying the carry-over only once', () => {
    const result = suggestDueDateAndHours({
      anchorDate: '2026-10-13',
      loadByDate: { '2026-10-13': 4 },
      carriedOverCount: 2,
    });
    expect(result.dueDate).toBe('2026-10-14');
    expect(result.taskCountOnDate).toBe(0);
  });

  it('6 carried over alone (already full on its own) moves to the next working day', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-13', loadByDate: {}, carriedOverCount: 6 });
    expect(result.dueDate).toBe('2026-10-14');
    expect(result.taskCountOnDate).toBe(0);
    expect(result.daysSkipped).toBe(1);
  });

  it('a carry-over on a Friday anchor lands on the following Saturday, not the skipped Friday', () => {
    const result = suggestDueDateAndHours({ anchorDate: '2026-10-16', loadByDate: {}, carriedOverCount: 2 });
    expect(result.dueDate).toBe('2026-10-17');
    expect(result.taskCountOnDate).toBe(2);
  });

  it('is pure: never mutates loadByDate, and repeated calls with the same input return the same result', () => {
    const loadByDate = { '2026-10-15': 4 };
    const snapshotBefore = JSON.stringify(loadByDate);
    const first = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate, carriedOverCount: 2 });
    expect(JSON.stringify(loadByDate)).toBe(snapshotBefore);
    const second = suggestDueDateAndHours({ anchorDate: '2026-10-15', loadByDate, carriedOverCount: 2 });
    expect(second).toEqual(first);
  });
});

describe('buildScheduleLoadByDate', () => {
  it('counts done tasks on a past day (so a 7th task is never defaulted onto a quietly-finished day)', () => {
    const counts = buildScheduleLoadByDate(
      [
        { due_date: '2026-10-10', status: 'completed' },
        { due_date: '2026-10-10', status: 'todo' },
      ],
      '2026-10-15'
    );
    expect(counts['2026-10-10']).toBe(2);
  });

  it('counts all tasks on today, the same rule as a past day (not a future one)', () => {
    const counts = buildScheduleLoadByDate([{ due_date: '2026-10-15', status: 'closed' }], '2026-10-15');
    expect(counts['2026-10-15']).toBe(1);
  });

  it('counts only Workload-open tasks (todo/in_progress/blocked) on a future day, excluding completed/closed', () => {
    const counts = buildScheduleLoadByDate(
      [
        { due_date: '2026-10-20', status: 'completed' },
        { due_date: '2026-10-20', status: 'closed' },
        { due_date: '2026-10-20', status: 'todo' },
      ],
      '2026-10-15'
    );
    expect(counts['2026-10-20']).toBe(1);
  });

  it('counts an "edit"-column task on a future day as open workload, like any other open status', () => {
    const counts = buildScheduleLoadByDate(
      [
        { due_date: '2026-10-20', status: 'edit' },
        { due_date: '2026-10-20', status: 'completed' },
      ],
      '2026-10-15'
    );
    expect(counts['2026-10-20']).toBe(1);
  });

  it('counts a "blocked" task on a future day as open workload too', () => {
    const counts = buildScheduleLoadByDate([{ due_date: '2026-10-20', status: 'blocked' }], '2026-10-15');
    expect(counts['2026-10-20']).toBe(1);
  });

  it('excludes an archived task, defensively, even though public.tasks has no archived_at column today', () => {
    const counts = buildScheduleLoadByDate(
      [{ due_date: '2026-10-10', status: 'todo', archived_at: '2026-10-11T00:00:00Z' }],
      '2026-10-15'
    );
    expect(counts['2026-10-10']).toBeUndefined();
  });
});

describe('isCreativeAssignee', () => {
  const creativeTeams = ['Creative & Design', 'Video Production'];

  it('is true for a creative role on its matching creative team', () => {
    expect(isCreativeAssignee({ role: 'graphic_designer', team: 'Creative & Design' }, creativeTeams)).toBe(true);
    expect(isCreativeAssignee({ role: 'video_editor', team: 'Video Production' }, creativeTeams)).toBe(true);
  });

  it('excludes marketing_manager by role, even on an otherwise-matching creative team', () => {
    expect(isCreativeAssignee({ role: 'marketing_manager', team: 'Creative & Design' }, creativeTeams)).toBe(false);
  });

  it('is false for an unrelated department', () => {
    expect(isCreativeAssignee({ role: 'seo_agent', team: 'SEO' }, creativeTeams)).toBe(false);
  });
});
