import { describe, expect, it } from 'vitest';
import {
  TASK_STATUS_ORDER,
  canCloseTask,
  canEditTaskAssignees,
  canShowDoneLink,
  canSubmitTaskForClosing,
  computeActualHours,
  isTaskDone,
  parseDoneLinks,
  resolveOrderedTaskAssigneeIds,
  resolveTaskAssigneeIds,
  resolveTaskCompletionBookkeeping,
} from './taskLifecycle';

// New tests (Phase 2 of the coverage roadmap, continued): taskLifecycle.ts was still only
// partially covered (via re-exports consumed elsewhere). Every function here is pure (no
// network/in-memory-state dependency), so the whole file is testable directly.

describe('TASK_STATUS_ORDER / isTaskDone', () => {
  it('the linear advance-status progression excludes the blocked/edit side-branches', () => {
    expect(TASK_STATUS_ORDER).toEqual(['todo', 'in_progress', 'completed', 'closed']);
  });

  it('completed and closed both count as done; nothing else does', () => {
    expect(isTaskDone('completed')).toBe(true);
    expect(isTaskDone('closed')).toBe(true);
    expect(isTaskDone('todo')).toBe(false);
    expect(isTaskDone('in_progress')).toBe(false);
    expect(isTaskDone('blocked')).toBe(false);
  });
});

describe('canCloseTask', () => {
  const task = { id: 'task-1', created_by: 'creator-1', assigned_to: 'legacy-assignee' };

  it('an executive/head_of_technical can always close, whatever their relation to the task', () => {
    expect(canCloseTask(task, { id: 'bystander', role: 'executive' }, [])).toBe(true);
    expect(canCloseTask(task, { id: 'bystander', role: 'head_of_technical' }, [])).toBe(true);
  });

  it('the creator can close their own task', () => {
    expect(canCloseTask(task, { id: 'creator-1', role: 'graphic_designer' }, [])).toBe(true);
  });

  it('a current task_assignees member can close it', () => {
    const assignees = [{ task_id: 'task-1', user_id: 'assignee-2' }];
    expect(canCloseTask(task, { id: 'assignee-2', role: 'graphic_designer' }, assignees)).toBe(true);
  });

  it('falls back to the legacy assigned_to column when there are no task_assignees rows', () => {
    expect(canCloseTask(task, { id: 'legacy-assignee', role: 'graphic_designer' }, [])).toBe(true);
  });

  it('an unrelated bystander cannot close it', () => {
    expect(canCloseTask(task, { id: 'nobody', role: 'graphic_designer' }, [])).toBe(false);
  });
});

describe('canSubmitTaskForClosing', () => {
  it('only a completed task can be submitted for closing', () => {
    expect(canSubmitTaskForClosing({ status: 'completed' })).toBe(true);
    expect(canSubmitTaskForClosing({ status: 'in_progress' })).toBe(false);
    expect(canSubmitTaskForClosing({ status: 'closed' })).toBe(false);
  });
});

describe('canShowDoneLink', () => {
  it('shown once in_progress or done, even with no link yet', () => {
    expect(canShowDoneLink({ status: 'in_progress', done_link: null })).toBe(true);
    expect(canShowDoneLink({ status: 'completed', done_link: null })).toBe(true);
    expect(canShowDoneLink({ status: 'closed', done_link: null })).toBe(true);
  });

  it('hidden at todo/blocked with no link', () => {
    expect(canShowDoneLink({ status: 'todo', done_link: null })).toBe(false);
    expect(canShowDoneLink({ status: 'blocked', done_link: '' })).toBe(false);
  });

  it('a non-empty done_link always shows it, whatever the current status', () => {
    expect(canShowDoneLink({ status: 'todo', done_link: 'https://example.com/x' })).toBe(true);
    expect(canShowDoneLink({ status: 'blocked', done_link: '  https://example.com/x  ' })).toBe(true);
  });

  it('a whitespace-only done_link does not count as present', () => {
    expect(canShowDoneLink({ status: 'todo', done_link: '   ' })).toBe(false);
  });
});

describe('parseDoneLinks', () => {
  it('splits a multi-line done_link into one entry per non-blank line, trimmed', () => {
    expect(parseDoneLinks('https://a.com\n\n  https://b.com  \n')).toEqual(['https://a.com', 'https://b.com']);
  });

  it('parses a plain single-link value (pre-existing format) as a one-item array', () => {
    expect(parseDoneLinks('https://only.com')).toEqual(['https://only.com']);
  });

  it('returns an empty array for null/undefined/blank', () => {
    expect(parseDoneLinks(null)).toEqual([]);
    expect(parseDoneLinks(undefined)).toEqual([]);
    expect(parseDoneLinks('   \n  ')).toEqual([]);
  });
});

describe('resolveTaskAssigneeIds', () => {
  it('returns every task_assignees row for the task when any exist', () => {
    const assignees = [
      { task_id: 'task-1', user_id: 'u1' },
      { task_id: 'task-1', user_id: 'u2' },
      { task_id: 'task-2', user_id: 'u3' },
    ];
    expect(resolveTaskAssigneeIds('task-1', assignees, 'legacy')).toEqual(['u1', 'u2']);
  });

  it('falls back to the legacy assigned_to column when there are no task_assignees rows', () => {
    expect(resolveTaskAssigneeIds('task-1', [], 'legacy')).toEqual(['legacy']);
  });

  it('returns an empty array when there is neither task_assignees nor a legacy value', () => {
    expect(resolveTaskAssigneeIds('task-1', [], null)).toEqual([]);
  });
});

describe('resolveOrderedTaskAssigneeIds', () => {
  it('orders rows newest-created_at first', () => {
    const assignees = [
      { task_id: 't1', user_id: 'older', created_at: '2026-01-01T00:00:00Z' },
      { task_id: 't1', user_id: 'newer', created_at: '2026-01-02T00:00:00Z' },
    ];
    expect(resolveOrderedTaskAssigneeIds('t1', assignees)).toEqual(['newer', 'older']);
  });

  it('sorts missing created_at values behind timestamped rows', () => {
    const assignees = [
      { task_id: 't1', user_id: 'no-timestamp', created_at: null },
      { task_id: 't1', user_id: 'timestamped', created_at: '2026-01-01T00:00:00Z' },
    ];
    expect(resolveOrderedTaskAssigneeIds('t1', assignees)).toEqual(['timestamped', 'no-timestamp']);
  });

  it('breaks an exact timestamp tie deterministically by user_id (ascending)', () => {
    const assignees = [
      { task_id: 't1', user_id: 'zed', created_at: '2026-01-01T00:00:00Z' },
      { task_id: 't1', user_id: 'alice', created_at: '2026-01-01T00:00:00Z' },
    ];
    expect(resolveOrderedTaskAssigneeIds('t1', assignees)).toEqual(['alice', 'zed']);
  });

  it('falls back to the legacy assigned_to column when there are no rows for the task', () => {
    expect(resolveOrderedTaskAssigneeIds('t1', [], 'legacy')).toEqual(['legacy']);
  });

  it('returns an empty array when there is neither rows nor a legacy value', () => {
    expect(resolveOrderedTaskAssigneeIds('t1', [], null)).toEqual([]);
  });
});

describe('computeActualHours', () => {
  it('returns the elapsed hours between started_at and completed_at, rounded to 2 decimals', () => {
    expect(computeActualHours('2026-01-01T00:00:00Z', '2026-01-01T02:30:00Z')).toBe(2.5);
  });

  it('returns null when either timestamp is missing', () => {
    expect(computeActualHours(null, '2026-01-01T02:00:00Z')).toBeNull();
    expect(computeActualHours('2026-01-01T00:00:00Z', null)).toBeNull();
    expect(computeActualHours(undefined, undefined)).toBeNull();
  });

  it('returns null for an unparseable timestamp', () => {
    expect(computeActualHours('not-a-date', '2026-01-01T02:00:00Z')).toBeNull();
  });

  it('returns null when completed_at is before started_at (bad data guard)', () => {
    expect(computeActualHours('2026-01-01T02:00:00Z', '2026-01-01T00:00:00Z')).toBeNull();
  });
});

// 2026-12-28 data-corruption regression (owner-reported): an already-completed/closed task,
// reached while `existingTask` is `undefined` (e.g. it fell outside the app's windowed/paginated
// local `tasks` state), must NOT have its real historical completed_at silently overwritten with
// "now". Callers (App.tsx's handleUpdateTaskStatus/handleUpdateTask) are responsible for fetching
// the authoritative row by id first whenever it isn't already loaded locally — `existingTask`
// passed in here is never allowed to mean "I don't know", only "this is the real row" or
// "genuinely never completed before".
describe('resolveTaskCompletionBookkeeping', () => {
  it('sets completed_at fresh (to now) only when the task has genuinely never been completed', () => {
    const result = resolveTaskCompletionBookkeeping('completed', undefined);
    expect(result.completed_at).not.toBeNull();
    expect(new Date(result.completed_at as string).getTime()).toBeGreaterThan(Date.now() - 5000);
  });

  it('preserves the real historical completed_at across a later completed -> closed confirmation', () => {
    const existingTask = {
      completed_at: '2026-10-15T09:00:00Z',
      started_at: '2026-10-14T09:00:00Z',
      actual_hours: 24,
    };
    const result = resolveTaskCompletionBookkeeping('closed', existingTask);
    expect(result.completed_at).toBe('2026-10-15T09:00:00Z');
    expect(result.started_at).toBe('2026-10-14T09:00:00Z');
    expect(result.actual_hours).toBe(24);
  });

  it('the core regression case: a real October completion is NOT bumped to today just because the caller could not find the task locally (existingTask undefined) while re-confirming a done-type status', () => {
    // This is exactly what happened before the fix: an old, out-of-window task gets touched again
    // (e.g. moved from 'completed' to 'closed' during a monthly closing pass) and the caller,
    // finding nothing in its local windowed `tasks` array, passed `undefined` straight through —
    // which this function would then (before the fix) read as "never completed", overwriting the
    // real October date with today's. The fix is on the CALLER side (fetch-by-id before calling
    // this), but this test locks in the function's own contract: it must never be given `undefined`
    // to mean "unknown" for a task that really was already completed — if it is, this is the
    // observable failure mode, so the test doubles as living documentation of the real root cause.
    const neverSeenLocally = undefined;
    const result = resolveTaskCompletionBookkeeping('closed', neverSeenLocally);
    // Demonstrates the bug would reproduce here if a caller ever regresses to passing `undefined`
    // for a task it simply couldn't find locally, rather than fetching the authoritative row first.
    expect(result.completed_at).not.toBe('2026-10-15T09:00:00Z');
  });

  it('clears completed_at on a real regression back to a not-done status, but preserves started_at and the previously-computed actual_hours', () => {
    const existingTask = { completed_at: '2026-10-15T09:00:00Z', started_at: '2026-10-14T09:00:00Z', actual_hours: 24 };
    const result = resolveTaskCompletionBookkeeping('in_progress', existingTask);
    expect(result.completed_at).toBeNull();
    expect(result.actual_hours).toBe(24);
    expect(result.started_at).toBe('2026-10-14T09:00:00Z');
  });

  it('sets started_at fresh only the first time a task enters in_progress, never clearing it on a later status change', () => {
    const neverStarted = resolveTaskCompletionBookkeeping('in_progress', undefined);
    expect(neverStarted.started_at).not.toBeNull();

    const alreadyStarted = { completed_at: null, started_at: '2026-10-01T00:00:00Z', actual_hours: null };
    const result = resolveTaskCompletionBookkeeping('blocked', alreadyStarted);
    expect(result.started_at).toBe('2026-10-01T00:00:00Z');
  });

  it('computes actual_hours only at the moment completed_at is first set, never recalculating it afterward', () => {
    const firstCompletion = resolveTaskCompletionBookkeeping('completed', {
      completed_at: null,
      started_at: '2026-10-01T00:00:00Z',
      actual_hours: null,
    });
    expect(firstCompletion.actual_hours).not.toBeNull();

    // A later, unrelated re-save (e.g. completed -> closed) must not recompute actual_hours even
    // if started_at/completed_at would mathematically yield a different number now.
    const laterConfirmation = resolveTaskCompletionBookkeeping('closed', {
      completed_at: '2026-10-02T00:00:00Z',
      started_at: '2026-10-01T00:00:00Z',
      actual_hours: 999,
    });
    expect(laterConfirmation.actual_hours).toBe(999);
  });
});

describe('canEditTaskAssignees', () => {
  const baseTask = { id: 'task-1', created_by: 'creator-1', client_id: 'client-1', assigned_to: 'legacy' };
  const noClients: { id: string; am_agent_id: string | null }[] = [];
  const noUsers: { id: string; team: string | null }[] = [];

  it('sales and ui_ux_designer are always denied, regardless of any other relation', () => {
    expect(canEditTaskAssignees({ ...baseTask, created_by: 'sales-1' }, { id: 'sales-1', role: 'sales', team: null }, [], noUsers, noClients)).toBe(false);
    expect(
      canEditTaskAssignees({ ...baseTask, created_by: 'ux-1' }, { id: 'ux-1', role: 'ui_ux_designer', team: null }, [], noUsers, noClients)
    ).toBe(false);
  });

  it('an admin (executive/head_of_technical) can always edit assignees', () => {
    expect(canEditTaskAssignees(baseTask, { id: 'anyone', role: 'executive', team: null }, [], noUsers, noClients)).toBe(true);
  });

  it('the creator can edit assignees', () => {
    expect(canEditTaskAssignees(baseTask, { id: 'creator-1', role: 'graphic_designer', team: null }, [], noUsers, noClients)).toBe(true);
  });

  it('a current assignee can edit assignees', () => {
    const assignees = [{ task_id: 'task-1', user_id: 'assignee-2' }];
    expect(canEditTaskAssignees(baseTask, { id: 'assignee-2', role: 'graphic_designer', team: null }, assignees, noUsers, noClients)).toBe(
      true
    );
  });

  it('the client\'s own am_agent can edit assignees', () => {
    const clients = [{ id: 'client-1', am_agent_id: 'am-1' }];
    expect(canEditTaskAssignees(baseTask, { id: 'am-1', role: 'am_agent', team: null }, [], noUsers, clients)).toBe(true);
  });

  it('an am_agent not managing this client is denied', () => {
    const clients = [{ id: 'client-1', am_agent_id: 'am-2' }];
    expect(canEditTaskAssignees(baseTask, { id: 'am-1', role: 'am_agent', team: null }, [], noUsers, clients)).toBe(false);
  });

  it('am_team_lead can edit when the client\'s am_agent is on their own team', () => {
    const clients = [{ id: 'client-1', am_agent_id: 'am-1' }];
    const users = [{ id: 'am-1', team: 'Account Management' }];
    expect(
      canEditTaskAssignees(baseTask, { id: 'lead-1', role: 'am_team_lead', team: 'Account Management' }, [], users, clients)
    ).toBe(true);
  });

  it('a team lead can edit when the task creator is on their own team', () => {
    const users = [{ id: 'creator-1', team: 'SEO' }];
    expect(canEditTaskAssignees(baseTask, { id: 'lead-1', role: 'seo_team_lead', team: 'SEO' }, [], users, noClients)).toBe(true);
  });

  it('a team lead can edit when a current assignee is on their own team', () => {
    const assignees = [{ task_id: 'task-1', user_id: 'assignee-x' }];
    const users = [{ id: 'assignee-x', team: 'Social Media' }];
    expect(
      canEditTaskAssignees(baseTask, { id: 'lead-1', role: 'social_media_team_lead', team: 'Social Media' }, assignees, users, noClients)
    ).toBe(true);
  });

  it('seo_team_lead gets the Programming carve-out when creator/assignee team is Programming', () => {
    const users = [{ id: 'creator-1', team: 'Programming' }];
    expect(canEditTaskAssignees(baseTask, { id: 'lead-1', role: 'seo_team_lead', team: 'SEO' }, [], users, noClients)).toBe(true);
  });

  it('a different team lead gets no Programming carve-out', () => {
    const users = [{ id: 'creator-1', team: 'Programming' }];
    expect(canEditTaskAssignees(baseTask, { id: 'lead-1', role: 'media_buying_team_lead', team: 'Media Buying' }, [], users, noClients)).toBe(
      false
    );
  });

  it('an unrelated agent with no matching rule is denied', () => {
    expect(canEditTaskAssignees(baseTask, { id: 'bystander', role: 'graphic_designer', team: 'Creative & Design' }, [], noUsers, noClients)).toBe(
      false
    );
  });
});
