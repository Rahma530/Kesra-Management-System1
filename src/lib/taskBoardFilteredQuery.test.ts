// Unit tests for fetchTasksFilteredPage (src/lib/supabase.ts), the first foundational piece of the
// Task Board pagination work (2026-12-18). This function is not wired into any UI yet — these tests
// exercise the query-building logic in isolation, using a minimal fake Supabase client that records
// which filter calls were made instead of hitting a real database (no live DB access from this
// sandbox). Goal of every test below: confirm the correct PostgREST filter chain is built for a
// given filters object, matching the same semantics as CrossTeamTaskBoard's client-side
// `filteredTasks` for the filter dimensions this first pass covers.

import { describe, it, expect, vi } from 'vitest';
import { fetchTasksFilteredPage } from './supabase';
import type { SupabaseClient } from '@supabase/supabase-js';

// A tiny chainable stub matching just the methods fetchTasksFilteredPage calls. Each call records
// itself on `calls` and returns `this` so the real chaining code under test runs unmodified; the
// terminal awaited value is injected per-table via `tableResults`.
function makeFakeClient(tableResults: Record<string, { data: unknown[]; error: null } | { data: null; error: { message: string } }>) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];

  function makeQuery(table: string) {
    const result = tableResults[table] ?? { data: [], error: null };
    const query: Record<string, unknown> = {};
    const record = (op: string) => (...args: unknown[]) => {
      calls.push({ table, op, args });
      return query;
    };
    query.select = record('select');
    query.eq = record('eq');
    query.in = record('in');
    query.or = record('or');
    query.not = record('not');
    query.gt = record('gt');
    query.lt = record('lt');
    query.order = record('order');
    // .limit() is the terminal call in every real chain here (both the sub-queries and the main
    // query end with .limit(n)) — it resolves the "query" to its injected result, like a real
    // PostgREST builder awaited after .limit().
    query.limit = (...args: unknown[]) => {
      calls.push({ table, op: 'limit', args });
      return Promise.resolve(result);
    };
    return query;
  }

  const client = {
    from: (table: string) => makeQuery(table),
  } as unknown as SupabaseClient;

  return { client, calls };
}

describe('fetchTasksFilteredPage', () => {
  it('applies plain equality filters (status/client/priority/team) directly on tasks, no extra lookups', async () => {
    const { client, calls } = makeFakeClient({
      tasks: { data: [{ id: 't1' }], error: null },
    });

    const { data, error } = await fetchTasksFilteredPage(
      client,
      { status: 'in_progress', clientId: 'client-1', priority: 'high', team: 'SEO' },
      null,
      50
    );

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 't1' }]);

    const tasksCalls = calls.filter((c) => c.table === 'tasks');
    expect(tasksCalls.some((c) => c.op === 'eq' && c.args[0] === 'status' && c.args[1] === 'in_progress')).toBe(true);
    expect(tasksCalls.some((c) => c.op === 'eq' && c.args[0] === 'client_id' && c.args[1] === 'client-1')).toBe(true);
    expect(tasksCalls.some((c) => c.op === 'eq' && c.args[0] === 'priority' && c.args[1] === 'high')).toBe(true);
    expect(tasksCalls.some((c) => c.op === 'eq' && c.args[0] === 'team' && c.args[1] === 'SEO')).toBe(true);
    // No task_assignees/task_platform_links lookups should happen when no assignee/platform filter is set.
    expect(calls.some((c) => c.table === 'task_assignees')).toBe(false);
    expect(calls.some((c) => c.table === 'task_platform_links')).toBe(false);
  });

  it('dateRange filter matches on created_at OR completed_at, never due_date (2026-12-27 owner-requested fix)', async () => {
    // Goal: this server-side filter is shared by fetchTaskBoardColumnsPage — the function behind the
    // paginated Kanban board, the default view for most users — so it must stay in lockstep with the
    // client-side filteredTasks fix (CrossTeamTaskBoard.tsx) that dropped due_date from this same
    // condition. Without this, the Kanban board would have kept silently excluding still-open tasks
    // with no due_date one layer below the already-fixed client-side filter/Table view.
    const { client, calls } = makeFakeClient({
      tasks: { data: [{ id: 't1' }], error: null },
    });

    await fetchTasksFilteredPage(
      client,
      { dateRange: { start: '2026-12-01', end: '2026-12-15' } },
      null,
      50
    );

    const orCall = calls.find((c) => c.table === 'tasks' && c.op === 'or');
    expect(orCall?.args[0]).toBe(
      'and(created_at.gte.2026-12-01T00:00:00,created_at.lte.2026-12-15T23:59:59.999),and(completed_at.gte.2026-12-01T00:00:00,completed_at.lte.2026-12-15T23:59:59.999)'
    );
    expect(String(orCall?.args[0])).not.toContain('due_date');
  });

  it("resolves an assignee ANY-match via task_assignees first, then filters tasks by the resulting id list", async () => {
    const { client, calls } = makeFakeClient({
      task_assignees: { data: [{ task_id: 't1' }, { task_id: 't2' }], error: null },
      tasks: { data: [{ id: 't1' }, { id: 't2' }], error: null },
    });

    const { error } = await fetchTasksFilteredPage(client, { assigneeIds: ['user-a', 'user-b'] }, null, 50);

    expect(error).toBeNull();
    const assigneeLookup = calls.find((c) => c.table === 'task_assignees' && c.op === 'in');
    expect(assigneeLookup?.args).toEqual(['user_id', ['user-a', 'user-b']]);
    const tasksIdFilter = calls.find((c) => c.table === 'tasks' && c.op === 'in' && c.args[0] === 'id');
    expect(tasksIdFilter?.args[1]).toEqual(['t1', 't2']);
  });

  it('short-circuits to an empty page (no tasks query) when an assignee filter matches nothing', async () => {
    const { client, calls } = makeFakeClient({
      task_assignees: { data: [], error: null },
    });

    const { data, error } = await fetchTasksFilteredPage(client, { assigneeIds: ['nobody'] }, null, 50);

    expect(error).toBeNull();
    expect(data).toEqual([]);
    // Must not fall through to querying tasks at all once we know no task can match.
    expect(calls.some((c) => c.table === 'tasks')).toBe(false);
  });

  it("builds 'unassigned' as a real NOT IN exclusion, not an inclusion list", async () => {
    const { client, calls } = makeFakeClient({
      task_assignees: { data: [{ task_id: 'assigned-1' }, { task_id: 'assigned-2' }], error: null },
      tasks: { data: [{ id: 't3' }], error: null },
    });

    const { data, error } = await fetchTasksFilteredPage(client, { quickFilter: 'unassigned' }, null, 50);

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 't3' }]);
    const exclusion = calls.find((c) => c.table === 'tasks' && c.op === 'not');
    expect(exclusion?.args[0]).toBe('id');
    expect(exclusion?.args[1]).toBe('in');
    expect(exclusion?.args[2]).toBe('(assigned-1,assigned-2)');
  });

  it("mirrors isTaskOverdueForAssignee exactly for quickFilter 'overdue'", async () => {
    const { client, calls } = makeFakeClient({
      tasks: { data: [{ id: 't4' }], error: null },
    });

    await fetchTasksFilteredPage(client, { quickFilter: 'overdue', todayStr: '2026-12-18' }, null, 50);

    const tasksCalls = calls.filter((c) => c.table === 'tasks');
    // Workload-open statuses only (todo/in_progress/blocked/edit) — never completed/closed.
    expect(
      tasksCalls.some((c) => c.op === 'in' && c.args[0] === 'status' && Array.isArray(c.args[1]) && (c.args[1] as string[]).includes('todo'))
    ).toBe(true);
    // Never revised.
    expect(tasksCalls.some((c) => c.op === 'or' && c.args[0] === 'revision_count.is.null,revision_count.eq.0')).toBe(true);
    // Strictly before today.
    expect(tasksCalls.some((c) => c.op === 'lt' && c.args[0] === 'due_date' && c.args[1] === '2026-12-18')).toBe(true);
  });

  it('paginates by task_number descending (newest first), applying the cursor as a strict `lt` on task_number for subsequent pages', async () => {
    const { client, calls } = makeFakeClient({ tasks: { data: [], error: null } });

    await fetchTasksFilteredPage(client, {}, 42, 25);

    const tasksCalls = calls.filter((c) => c.table === 'tasks');
    expect(
      tasksCalls.some(
        (c) => c.op === 'order' && c.args[0] === 'task_number' && (c.args[1] as { ascending: boolean }).ascending === false
      )
    ).toBe(true);
    expect(tasksCalls.some((c) => c.op === 'lt' && c.args[0] === 'task_number' && c.args[1] === 42)).toBe(true);
    expect(tasksCalls.some((c) => c.op === 'limit' && c.args[0] === 25)).toBe(true);
  });

  it('omits the task_number cursor filter entirely on the first page (cursor = null)', async () => {
    const { client, calls } = makeFakeClient({ tasks: { data: [], error: null } });

    await fetchTasksFilteredPage(client, {}, null, 25);

    const tasksCalls = calls.filter((c) => c.table === 'tasks');
    expect(tasksCalls.some((c) => c.op === 'lt')).toBe(false);
  });

  it('propagates a database error from the tasks query without masking it', async () => {
    const { client } = makeFakeClient({
      tasks: { data: null, error: { message: 'relation "tasks" is inaccessible' } },
    });

    const { data, error } = await fetchTasksFilteredPage(client, {}, null, 50);

    expect(data).toBeNull();
    expect(error?.message).toBe('relation "tasks" is inaccessible');
  });
});
