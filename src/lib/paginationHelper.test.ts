// Ports scripts/checkPaginationHelper.ts to a real Vitest test.
//
// fetchAllRows/fetchRowsSince/fetchRowsInRange/fetchTasksWindowed/fetchClosedTasksInRange all
// delegate to one shared internal fetchPaginatedRows loop in src/lib/supabase.ts -- a
// full-codebase duplication audit found these five functions reimplementing the exact same loop,
// differing only in which filter they applied before paginating. fetchPaginatedRows itself isn't
// exported (kept module-private, as it's an implementation detail, not a public API), so this
// exercises it indirectly through the five public functions that wrap it -- which is also exactly
// how every real caller in the app uses it.
//
// Uses a fake, in-memory Supabase-like client (no live Supabase connection needed) that records
// every .range() call made and serves pages from a fixed in-memory array, so boundary conditions
// are deterministic and fast.
import { describe, it, expect } from 'vitest';
import {
  fetchAllRows,
  fetchRowsSince,
  fetchRowsInRange,
  fetchTasksWindowed,
  fetchClosedTasksInRange,
} from './supabase';

type Row = { id: string; value: number };

// Builds a fake client whose .from(table).select(...).<filters>.<order>.range(from, to) chain
// returns rows[from..to] from a fixed source array, and records every .range() call's [from, to]
// plus every filter method invoked (so assertions can check the right filter reached Postgres,
// not just that pagination itself works) and every .order() column used.
function makeFakeClient(sourceRows: Row[], opts?: { errorOnPageIndex?: number }) {
  const rangeCalls: Array<[number, number]> = [];
  const filterCalls: Array<{ method: string; args: unknown[] }> = [];
  const orderCalls: string[] = [];

  function chain(): any {
    const self: any = {
      select: (..._args: unknown[]) => self,
      gte: (...args: unknown[]) => {
        filterCalls.push({ method: 'gte', args });
        return self;
      },
      lte: (...args: unknown[]) => {
        filterCalls.push({ method: 'lte', args });
        return self;
      },
      eq: (...args: unknown[]) => {
        filterCalls.push({ method: 'eq', args });
        return self;
      },
      or: (...args: unknown[]) => {
        filterCalls.push({ method: 'or', args });
        return self;
      },
      order: (col: string, _opts: unknown) => {
        orderCalls.push(col);
        return self;
      },
      range: async (from: number, to: number) => {
        rangeCalls.push([from, to]);
        if (opts?.errorOnPageIndex === rangeCalls.length - 1) {
          return { data: null, error: { message: 'simulated error' } };
        }
        return { data: sourceRows.slice(from, to + 1), error: null };
      },
    };
    return self;
  }

  const client = {
    from: (_table: string) => chain(),
  };

  return { client, rangeCalls, filterCalls, orderCalls };
}

function makeRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: String(i + 1), value: i }));
}

describe('fetchAllRows (shared fetchPaginatedRows loop)', () => {
  it('partial final page: every row returned exactly once, in order, no extra trailing empty-page call', async () => {
    // 2500 rows -> pages of 1000, 1000, 500: the last page was already short, so no 4th
    // confirming call is made.
    const rows = makeRows(2500);
    const { client, rangeCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(error).toBeNull();
    expect(data?.length).toBe(2500);
    expect(data?.[0]?.id).toBe('1');
    expect(data?.[2499]?.id).toBe('2500');
    expect(rangeCalls).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it('exact page-size boundary (1000 rows): still makes a confirming second, empty .range() call', async () => {
    // Pre-existing behavior of every original function (a full first page alone is never
    // treated as "the end"), preserved unchanged by this consolidation, not optimized away.
    const rows = makeRows(1000);
    const { client, rangeCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(error).toBeNull();
    expect(data?.length).toBe(1000);
    expect(rangeCalls).toEqual([[0, 999], [1000, 1999]]);
  });

  it('empty table: a single call, zero rows (not null), no error', async () => {
    const { client, rangeCalls } = makeFakeClient([]);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(rangeCalls).toEqual([[0, 999]]);
  });

  it('error on the first page: returned immediately as { data: null, error }, no further pages attempted', async () => {
    const rows = makeRows(2500);
    const { client, rangeCalls } = makeFakeClient(rows, { errorOnPageIndex: 0 });
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(data).toBeNull();
    expect((error as any)?.message).toBe('simulated error');
    expect(rangeCalls.length).toBe(1);
  });

  it('error on a later page: still returns { data: null, error } -- rows from the successful first page are discarded', async () => {
    // Matches every original function's behavior exactly: no partial results on error.
    const rows = makeRows(2000);
    const { client } = makeFakeClient(rows, { errorOnPageIndex: 1 });
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(data).toBeNull();
    expect((error as any)?.message).toBe('simulated error');
  });

  it('custom order columns (e.g. task_assignees composite key, no `id` column) are passed through to .order() unchanged', async () => {
    const rows = makeRows(5);
    const { client, orderCalls } = makeFakeClient(rows);
    await fetchAllRows<Row>(client as any, 'task_assignees', '*', ['task_id', 'user_id']);
    expect(orderCalls).toEqual(['task_id', 'user_id']);
  });
});

describe('fetchRowsSince', () => {
  it('paginates across multiple pages with the date filter rebuilt fresh and identically on every page', async () => {
    // Same as every original function's while-loop, which also reconstructed
    // `let query = client.from(...).gte(...)` on every iteration rather than reusing a single
    // built query object across pages.
    const rows = makeRows(1500);
    const { client, filterCalls, rangeCalls } = makeFakeClient(rows);
    const { data, error } = await fetchRowsSince<Row>(client as any, 'daily_logs', 'date', '2026-11-01');
    expect(error).toBeNull();
    expect(data?.length).toBe(1500);
    expect(rangeCalls).toEqual([[0, 999], [1000, 1999]]);
    expect(filterCalls).toEqual([
      { method: 'gte', args: ['date', '2026-11-01'] },
      { method: 'gte', args: ['date', '2026-11-01'] },
    ]);
  });

  it('single page: applies the correct gte column/value', async () => {
    const rows = makeRows(5);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchRowsSince<Row>(client as any, 'daily_logs', 'date', '2026-11-01');
    expect(filterCalls).toEqual([{ method: 'gte', args: ['date', '2026-11-01'] }]);
  });
});

describe('fetchRowsInRange', () => {
  it('applies both bounds (.gte and .lte) with the correct values', async () => {
    const rows = makeRows(50);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchRowsInRange<Row>(client as any, 'daily_logs', 'date', '2026-10-01', '2026-10-31');
    expect(filterCalls).toEqual([
      { method: 'gte', args: ['date', '2026-10-01'] },
      { method: 'lte', args: ['date', '2026-10-31'] },
    ]);
  });
});

describe('fetchTasksWindowed', () => {
  it('builds the .or() filter string with the given sinceIso, exactly as the original hand-written function did', async () => {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchTasksWindowed<Row>(client as any, '2026-10-30');
    expect(filterCalls).toEqual([
      { method: 'or', args: ['status.neq.closed,completed_at.gte.2026-10-30'] },
    ]);
  });
});

describe('fetchClosedTasksInRange', () => {
  it('applies .eq(status, closed) plus both completed_at bounds', async () => {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchClosedTasksInRange<Row>(client as any, '2026-01-01', '2026-01-31');
    expect(filterCalls).toEqual([
      { method: 'eq', args: ['status', 'closed'] },
      { method: 'gte', args: ['completed_at', '2026-01-01'] },
      { method: 'lte', args: ['completed_at', '2026-01-31'] },
    ]);
  });
});
