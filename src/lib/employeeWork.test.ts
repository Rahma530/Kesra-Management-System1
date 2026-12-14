import { describe, expect, it } from 'vitest';
import { countDeliveredToday, countDeliveredTodayByActor, DeliveryEventRow } from './employeeWork';
import { TaskAssigneeRecord, TaskRecord } from '../types/database';

// Ported from scripts/checkDeliveredToday.ts and scripts/checkDeliveredTodayByActor.ts, as part of
// the project's testing-strategy plan. Both functions live in src/lib/employeeWork.ts and back the
// Daily Operations Module's "Delivered today: N / target" card, so they're kept together here.

const task = (id: string, deliveredAt: string | null, assignedTo: string | null = null): Pick<TaskRecord, 'id' | 'delivered_at' | 'assigned_to'> => ({
  id,
  delivered_at: deliveredAt,
  assigned_to: assignedTo,
});

const assignee = (taskId: string, userId: string): Pick<TaskAssigneeRecord, 'task_id' | 'user_id'> => ({ task_id: taskId, user_id: userId });

describe('countDeliveredToday()', () => {
  it('counts multiple deliveries on the same day individually, not deduped or collapsed to 1', () => {
    const tasks = [
      task('t1', '2026-03-10T09:00:00Z', 'u1'),
      task('t2', '2026-03-10T14:30:00Z', 'u1'),
      task('t3', '2026-03-10T17:00:00Z', 'u1'),
    ];
    const taskAssignees = [assignee('t1', 'u1'), assignee('t2', 'u1'), assignee('t3', 'u1')];
    expect(countDeliveredToday('u1', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(3);
  });

  it('honors the Africa/Cairo midnight boundary (UTC+2, no DST), not UTC\'s or the browser\'s own local day', () => {
    // Cairo is UTC+2: 22:30 UTC on 2026-03-10 is already 2026-03-11 00:30 in Cairo — must count
    // toward 2026-03-11, NOT 2026-03-10 (what a naive UTC-date or raw ISO-prefix comparison would
    // wrongly do).
    const tasks = [task('t4', '2026-03-10T22:30:00Z', 'u2')];
    const taskAssignees = [assignee('t4', 'u2')];
    expect(countDeliveredToday('u2', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-11')).toBe(1);
    expect(countDeliveredToday('u2', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(0);
  });

  it('counts for a co-assignee (task_assignees row), not just the legacy single assigned_to column', () => {
    const tasks = [task('t5', '2026-03-10T10:00:00Z', 'primary')];
    const taskAssignees = [assignee('t5', 'primary'), assignee('t5', 'co_assignee')];
    expect(countDeliveredToday('primary', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(1);
    expect(countDeliveredToday('co_assignee', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(1);
    expect(countDeliveredToday('bystander', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(0);
  });

  it('never caps the count, even well past any plausible daily target', () => {
    const tasks = Array.from({ length: 9 }, (_, i) => task(`t${i + 10}`, '2026-03-10T08:00:00Z', 'u4'));
    const taskAssignees = tasks.map((t) => assignee(t.id, 'u4'));
    expect(countDeliveredToday('u4', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(9);
  });

  it('never counts a task with no delivered_at, regardless of assignee or date', () => {
    const tasks = [task('t20', null, 'u5')];
    const taskAssignees = [assignee('t20', 'u5')];
    expect(countDeliveredToday('u5', tasks as TaskRecord[], taskAssignees as TaskAssigneeRecord[], '2026-03-10')).toBe(0);
  });
});

describe('countDeliveredTodayByActor()', () => {
  // Counts task_events transitions INTO completed ('in_review' was retired 2026-11-08 — see
  // 20270103000000_retire_in_review_add_edit_status.sql), dated today in Africa/Cairo, performed
  // by the given user — unlike countDeliveredToday(), which reads tasks.delivered_at directly.

  const event = (
    taskId: string,
    createdAt: string,
    oldValue: string | null,
    newValue: string | null,
    actorId: string | null
  ): DeliveryEventRow => ({ task_id: taskId, actor_id: actorId, old_value: oldValue, new_value: newValue, created_at: createdAt });

  it('counts a re-delivery on a later day for the actor on that day, and the first delivery still counts on its own day', () => {
    const events = [
      event('t1', '2026-10-24T13:37:00Z', 'in_progress', 'completed', 'u1'),
      event('t1', '2026-10-29T08:00:00Z', 'todo', 'in_progress', 'u1'),
      event('t1', '2026-10-29T09:00:00Z', 'in_progress', 'completed', 'u1'),
    ];
    expect(countDeliveredTodayByActor('u1', events, [assignee('t1', 'u1')], '2026-10-29')).toBe(1);
    expect(countDeliveredTodayByActor('u1', events, [assignee('t1', 'u1')], '2026-10-24')).toBe(1);
  });

  it('a handoff counts for whoever performed today\'s delivery transition, not an earlier deliverer', () => {
    const events = [
      event('t2', '2026-10-24T13:37:00Z', 'in_progress', 'completed', 'designer_a'),
      event('t2', '2026-10-29T08:11:00Z', 'in_progress', 'completed', 'designer_b'),
    ];
    const assignees = [assignee('t2', 'designer_b')];
    expect(countDeliveredTodayByActor('designer_b', events, assignees, '2026-10-29')).toBe(1);
    expect(countDeliveredTodayByActor('designer_a', events, assignees, '2026-10-29')).toBe(0);
  });

  it('a redundant completed->completed resave is not counted as a second delivery', () => {
    const events = [
      event('t3', '2026-10-29T07:00:00Z', 'in_progress', 'completed', 'u3'),
      event('t3', '2026-10-29T09:00:00Z', 'completed', 'completed', 'u3'),
    ];
    expect(countDeliveredTodayByActor('u3', events, [assignee('t3', 'u3')], '2026-10-29')).toBe(1);
  });

  it('a bulk status change performed by someone else is not counted for the assignee', () => {
    const events = [event('t4', '2026-10-29T06:00:00Z', 'in_progress', 'completed', 'manager')];
    expect(countDeliveredTodayByActor('assignee', events, [assignee('t4', 'assignee')], '2026-10-29')).toBe(0);
  });

  it('honors the Africa/Cairo midnight boundary', () => {
    const events = [event('t5', '2026-10-28T22:30:00Z', 'in_progress', 'completed', 'u5')];
    expect(countDeliveredTodayByActor('u5', events, [assignee('t5', 'u5')], '2026-10-29')).toBe(1);
    expect(countDeliveredTodayByActor('u5', events, [assignee('t5', 'u5')], '2026-10-28')).toBe(0);
  });

  it('a null actor_id falls back to the task\'s current assignees', () => {
    const events = [event('t6', '2026-10-29T10:00:00Z', 'in_progress', 'completed', null)];
    expect(countDeliveredTodayByActor('u6', events, [assignee('t6', 'u6')], '2026-10-29')).toBe(1);
    expect(countDeliveredTodayByActor('stranger', events, [assignee('t6', 'u6')], '2026-10-29')).toBe(0);
  });

  it('counts per distinct task on the same day; a task delivered twice in one day still counts once', () => {
    const events = [
      event('t7a', '2026-10-29T08:00:00Z', 'in_progress', 'completed', 'u7'),
      event('t7b', '2026-10-29T09:00:00Z', 'in_progress', 'completed', 'u7'),
      event('t7b', '2026-10-29T11:00:00Z', 'todo', 'completed', 'u7'),
    ];
    expect(countDeliveredTodayByActor('u7', events, [], '2026-10-29')).toBe(2);
  });
});
