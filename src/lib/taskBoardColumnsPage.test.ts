// Unit tests for fetchTaskBoardColumnsPage (src/lib/supabase.ts) — the Kanban-aware pagination
// layer added 2026-12-22 on top of fetchTasksFilteredPage. Goal: confirm a single "page" is split
// fairly across every status column, each column keeps its own independent task_number cursor, and
// the per-column hasMore/nextCursor bookkeeping is correct — using the same kind of minimal fake
// Supabase client as taskBoardFilteredQuery.test.ts (no live DB access from this sandbox).

import { describe, it, expect } from 'vitest';
import { fetchTaskBoardColumnsPage } from './supabase';
import type { SupabaseClient } from '@supabase/supabase-js';

// Like taskBoardFilteredQuery.test.ts's fake client, but keyed by (table, status eq value) so each
// of the 6 parallel per-column queries can be given its own canned rows — a real fake Supabase
// client has no concept of "the eq('status', X) call", so this stub inspects the recorded .eq()
// call to route each query's terminal .limit() to the right canned response.
function makeFakeBoardClient(
  perStatusRows: Partial<Record<string, { id: string; task_number: number }[]>>,
  otherTableResults: Record<string, { data: unknown[]; error: null } | { data: null; error: { message: string } }> = {}
) {
  const calls: { table: string; op: string; args: unknown[]; status?: string }[] = [];

  function makeQuery(table: string) {
    let statusEq: string | undefined;
    const query: Record<string, unknown> = {};
    const record = (op: string) => (...args: unknown[]) => {
      if (table === 'tasks' && op === 'eq' && args[0] === 'status') statusEq = args[1] as string;
      calls.push({ table, op, args, status: statusEq });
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
    query.limit = (...args: unknown[]) => {
      calls.push({ table, op: 'limit', args, status: statusEq });
      if (table === 'tasks') {
        const rows = (statusEq && perStatusRows[statusEq]) || [];
        return Promise.resolve({ data: rows, error: null });
      }
      const result = otherTableResults[table] ?? { data: [], error: null };
      return Promise.resolve(result);
    };
    return query;
  }

  const client = { from: (table: string) => makeQuery(table) } as unknown as SupabaseClient;
  return { client, calls };
}

describe('fetchTaskBoardColumnsPage', () => {
  it('returns an entry for every one of the 6 board columns by default', async () => {
    const { client } = makeFakeBoardClient({});

    const { data, error } = await fetchTaskBoardColumnsPage(client, {}, {}, 50);

    expect(error).toBeNull();
    expect(Object.keys(data!).sort()).toEqual(['blocked', 'closed', 'completed', 'edit', 'in_progress', 'todo'].sort());
  });

  it('asks each column for its fair share of the page size, remainder going to the first columns', async () => {
    const { client, calls } = makeFakeBoardClient({});

    await fetchTaskBoardColumnsPage(client, {}, {}, 50);

    // 50 / 6 = 8 remainder 2 -> two columns get 9 (limit+1 = 10 requested to detect hasMore), the
    // rest get 8 (limit+1 = 9 requested).
    const limitCalls = calls.filter((c) => c.op === 'limit' && c.table === 'tasks');
    const requestedLimits = limitCalls.map((c) => c.args[0]).sort((a, b) => (a as number) - (b as number));
    expect(requestedLimits).toEqual([9, 9, 9, 9, 10, 10]);
  });

  it('returns each column newest-first (task_number descending) with its own nextCursor/hasMore', async () => {
    const { client } = makeFakeBoardClient({
      // 'todo' column: 9 rows requested (limit 8 + 1) comes back full -> hasMore true, cursor = last row's task_number.
      todo: Array.from({ length: 9 }, (_, i) => ({ id: `t${9 - i}`, task_number: 100 - i })),
      // 'closed' column: fewer rows than requested -> hasMore false, cursor null.
      closed: [{ id: 'c1', task_number: 5 }],
    });

    const { data, error } = await fetchTaskBoardColumnsPage(client, {}, {}, 48); // 48/6 = 8 exactly, no remainder

    expect(error).toBeNull();
    expect(data!.todo.data.length).toBe(8); // trimmed back down from the 9 fetched
    expect(data!.todo.data[0].task_number).toBe(100); // newest first, untouched
    expect(data!.todo.hasMore).toBe(true);
    expect(data!.todo.nextCursor).toBe(data!.todo.data[7].task_number); // last row actually shown, not the extra probe row

    expect(data!.closed.data.length).toBe(1);
    expect(data!.closed.hasMore).toBe(false);
    expect(data!.closed.nextCursor).toBeNull();
  });

  it("applies each column's own cursor as a `lt` on task_number for that column's query only", async () => {
    const { client, calls } = makeFakeBoardClient({});

    await fetchTaskBoardColumnsPage(client, {}, { todo: 77, in_progress: 55 }, 48);

    const todoLt = calls.find((c) => c.op === 'lt' && c.status === 'todo');
    expect(todoLt?.args).toEqual(['task_number', 77]);
    const inProgressLt = calls.find((c) => c.op === 'lt' && c.status === 'in_progress');
    expect(inProgressLt?.args).toEqual(['task_number', 55]);
    // A column with no cursor entry (first page for it) must not get any `lt` call at all.
    const closedLt = calls.find((c) => c.op === 'lt' && c.status === 'closed');
    expect(closedLt).toBeUndefined();
  });

  it('narrows to a single column (no 6-way split) when filters.status already picks one specific status', async () => {
    const { client, calls } = makeFakeBoardClient({});

    const { data } = await fetchTaskBoardColumnsPage(client, { status: 'in_progress' }, {}, 50);

    expect(Object.keys(data!)).toEqual(['in_progress']);
    // The single column gets the whole page size, not a 1/6 share.
    const limitCall = calls.find((c) => c.op === 'limit' && c.table === 'tasks');
    expect(limitCall?.args[0]).toBe(51); // pageSize(50) + 1 probe row
  });

  it('short-circuits to an all-empty result (no per-column queries) when an assignee filter matches nothing', async () => {
    const { client, calls } = makeFakeBoardClient({}, { task_assignees: { data: [], error: null } });

    const { data, error } = await fetchTaskBoardColumnsPage(client, { assigneeIds: ['nobody'] }, {}, 48);

    expect(error).toBeNull();
    expect(Object.values(data!).every((col) => col.data.length === 0 && !col.hasMore && col.nextCursor === null)).toBe(true);
    expect(calls.some((c) => c.table === 'tasks')).toBe(false);
  });

  it('propagates a database error from any single column query without masking it', async () => {
    const { client } = makeFakeBoardClient({});
    // Force an error path by pointing the fake client's 'tasks' table at an error response for every column.
    const erroringClient = {
      from: (table: string) => {
        if (table !== 'tasks') return client.from(table);
        const q: Record<string, unknown> = {};
        const chain = () => q;
        q.select = chain;
        q.eq = chain;
        q.in = chain;
        q.or = chain;
        q.not = chain;
        q.gt = chain;
        q.lt = chain;
        q.order = chain;
        q.limit = () => Promise.resolve({ data: null, error: { message: 'tasks query failed' } });
        return q;
      },
    } as unknown as SupabaseClient;

    const { data, error } = await fetchTaskBoardColumnsPage(erroringClient, {}, {}, 48);

    expect(data).toBeNull();
    expect(error?.message).toBe('tasks query failed');
  });
});
