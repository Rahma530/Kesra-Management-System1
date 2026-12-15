// Ports scripts/checkPaginationHelper.ts to a real Vitest test.
//
// fetchAllRows/fetchRowsSince/fetchRowsInRange/fetchTasksWindowed/fetchOpenTasksInRange/
// fetchClosedTasksInRange/fetchTasksInDateRange all delegate to one shared internal
// fetchPaginatedRows loop in src/lib/supabase.ts -- a full-codebase duplication audit found these
// functions reimplementing the exact same loop, differing only in which filter they applied before
// paginating. fetchPaginatedRows itself isn't exported (kept module-private, as it's an
// implementation detail, not a public API), so this exercises it indirectly through the public
// functions that wrap it -- which is also exactly how every real caller in the app uses it.
//
// 2026-12-15 — rewritten for keyset ("seek") pagination, which replaced OFFSET pagination
// (`.range(from, from+999)`) here: Supabase's own Query Performance report showed
// task_assignees/task_platform_links (both fetched through fetchAllRows with a composite order)
// averaging several SECONDS per page, because OFFSET pagination forces Postgres to re-walk (and
// re-check RLS for) every row a page skips, on every single page -- a cost that grows with the
// table regardless of how many rows are actually wanted. Keyset pagination instead remembers the
// last row of the previous page and asks for "everything that sorts after this specific row",
// which costs about the same on every page. See fetchPaginatedRows's own comment in supabase.ts
// for the full story.
//
// Uses a fake, in-memory Supabase-like client (no live Supabase connection needed) that records
// every filter/order/limit call made and serves pages from a fixed in-memory array by applying a
// `.gt(col, value)`/composite `.or()` cursor filter itself, so boundary conditions are
// deterministic and fast, and exercise the exact same cursor-building logic a real Postgres session
// would see.
import { describe, it, expect } from 'vitest';
import {
  fetchAllRows,
  fetchRowsSince,
  fetchRowsInRange,
  fetchTasksWindowed,
  fetchOpenTasksInRange,
  fetchClosedTasksInRange,
  fetchTasksInDateRange,
} from './supabase';

type Row = { id: string; value: number };
type CompositeRow = { task_id: string; user_id: string; value: number };

// Builds a fake client whose .from(table).select(...).<filters>.<order>.limit(n) chain returns up
// to n rows from a fixed source array, filtered by any .gt()/.or() cursor condition recorded along
// the way (applied here exactly the way Postgres would apply a real WHERE clause), and records
// every .limit() call, every filter method invoked (so assertions can check the right filter
// reached Postgres, not just that pagination itself works), and every .order() column used.
//
// Only understands the small, fixed set of .or() shapes this codebase's own cursor/filter builders
// actually produce (single-column .gt, composite keyset or(), and the hand-written .or() filters
// fetchTasksWindowed/fetchTasksInDateRange build) -- enough to make pagination itself exercise real
// filtering, without reimplementing a general PostgREST filter-string parser.
function makeFakeClient<R extends Record<string, unknown>>(sourceRows: R[], opts?: { errorOnPageIndex?: number }) {
  const limitCalls: number[] = [];
  const filterCalls: Array<{ method: string; args: unknown[] }> = [];
  const orderCalls: string[] = [];
  let pageIndex = 0;

  function chain(): any {
    let predicate: ((row: R) => boolean) | null = null;

    const self: any = {
      select: (..._args: unknown[]) => self,
      gte: (..._args: unknown[]) => {
        filterCalls.push({ method: 'gte', args: _args });
        return self;
      },
      lte: (..._args: unknown[]) => {
        filterCalls.push({ method: 'lte', args: _args });
        return self;
      },
      eq: (..._args: unknown[]) => {
        filterCalls.push({ method: 'eq', args: _args });
        return self;
      },
      neq: (..._args: unknown[]) => {
        filterCalls.push({ method: 'neq', args: _args });
        return self;
      },
      gt: (col: string, val: unknown) => {
        filterCalls.push({ method: 'gt', args: [col, val] });
        predicate = (row: R) => (row as any)[col] > val;
        return self;
      },
      or: (filterStr: string) => {
        filterCalls.push({ method: 'or', args: [filterStr] });
        // Only the keyset cursor's own .or() shape needs real evaluation here (so pagination
        // actually advances past the cursor); every other .or() this codebase builds is a
        // hand-written status/date filter unrelated to row identity, already fully exercised by
        // asserting filterCalls itself, so it's left as a no-op predicate (matches every row).
        if (/\.gt\./.test(filterStr) && /\.eq\./.test(filterStr)) {
          predicate = (row: R) => evaluateCompositeKeysetOr(filterStr, row);
        }
        return self;
      },
      order: (col: string, _opts: unknown) => {
        orderCalls.push(col);
        return self;
      },
      limit: async (n: number) => {
        limitCalls.push(n);
        const thisPage = pageIndex++;
        if (opts?.errorOnPageIndex === thisPage) {
          return { data: null, error: { message: 'simulated error' } };
        }
        const filtered = predicate ? sourceRows.filter(predicate) : sourceRows;
        return { data: filtered.slice(0, n), error: null };
      },
    };
    return self;
  }

  const client = {
    from: (_table: string) => chain(),
  };

  return { client, limitCalls, filterCalls, orderCalls };
}

// Evaluates the exact composite-keyset .or() string applyKeysetCursor builds, e.g. for
// orderColumns ['task_id', 'user_id'] and cursor ['t1', 'u1']:
//   "task_id.gt.t1,and(task_id.eq.t1,user_id.gt.u1)"
// against one row, well enough to drive the fake pagination above -- not a general parser.
function evaluateCompositeKeysetOr(filterStr: string, row: Record<string, unknown>): boolean {
  const clauses = filterStr.split(/,(?![^(]*\))/); // split on top-level commas only
  return clauses.some((clause) => {
    const andMatch = clause.match(/^and\((.+)\)$/);
    const parts = andMatch ? andMatch[1].split(',') : [clause];
    return parts.every((part) => {
      const gtMatch = part.match(/^([^.]+)\.gt\.(.+)$/);
      if (gtMatch) return String(row[gtMatch[1]]) > gtMatch[2];
      const eqMatch = part.match(/^([^.]+)\.eq\.(.+)$/);
      if (eqMatch) return String(row[eqMatch[1]]) === eqMatch[2];
      return false;
    });
  });
}

function makeRows(n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ id: String(i + 1).padStart(6, '0'), value: i }));
}

describe('fetchAllRows (shared fetchPaginatedRows loop, keyset pagination)', () => {
  it('partial final page: every row returned exactly once, in order, no extra trailing empty-page call', async () => {
    // 2500 rows -> pages of 1000, 1000, 500: the last page was already short, so no 4th
    // confirming call is made.
    const rows = makeRows(2500);
    const { client, limitCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(error).toBeNull();
    expect(data?.length).toBe(2500);
    expect(data?.[0]?.id).toBe(rows[0].id);
    expect(data?.[2499]?.id).toBe(rows[2499].id);
    expect(limitCalls).toEqual([1000, 1000, 1000]);
  });

  it('exact page-size boundary (1000 rows): still makes a confirming second, empty page call', async () => {
    // Pre-existing behavior of every original function (a full first page alone is never
    // treated as "the end"), preserved unchanged by the OFFSET-to-keyset switch, not optimized away.
    const rows = makeRows(1000);
    const { client, limitCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(error).toBeNull();
    expect(data?.length).toBe(1000);
    expect(limitCalls).toEqual([1000, 1000]);
  });

  it('empty table: a single call, zero rows (not null), no error', async () => {
    const { client, limitCalls } = makeFakeClient([]);
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(limitCalls).toEqual([1000]);
  });

  it('error on the first page: returned immediately as { data: null, error }, no further pages attempted', async () => {
    const rows = makeRows(2500);
    const { client, limitCalls } = makeFakeClient(rows, { errorOnPageIndex: 0 });
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(data).toBeNull();
    expect((error as any)?.message).toBe('simulated error');
    expect(limitCalls.length).toBe(1);
  });

  it('error on a later page: still returns { data: null, error } -- rows from the successful first page are discarded', async () => {
    const rows = makeRows(2000);
    const { client } = makeFakeClient(rows, { errorOnPageIndex: 1 });
    const { data, error } = await fetchAllRows<Row>(client as any, 'tasks');
    expect(data).toBeNull();
    expect((error as any)?.message).toBe('simulated error');
  });

  it('first page has no cursor filter; later pages carry a .gt(id, <last row id>) cursor', async () => {
    const rows = makeRows(1500);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchAllRows<Row>(client as any, 'tasks');
    // Page 1: no gt filter at all. Page 2: gt('id', <last id of page 1>).
    expect(filterCalls).toEqual([{ method: 'gt', args: ['id', rows[999].id] }]);
  });

  it('custom single order column is used as the cursor column, not the default `id`', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ created_at: String(i + 1).padStart(6, '0') }));
    const { client, orderCalls, filterCalls } = makeFakeClient(rows);
    await fetchAllRows<typeof rows[number]>(client as any, 'reports', '*', ['created_at']);
    // .order() is reapplied on every freshly-built page query, so 2 pages means 2 calls.
    expect(orderCalls).toEqual(['created_at', 'created_at']);
    expect(filterCalls).toEqual([{ method: 'gt', args: ['created_at', rows[999].created_at] }]);
  });

  it('composite order columns (e.g. task_assignees, no `id` column): cursor uses the full composite keyset .or(), not .range()', async () => {
    const rows: CompositeRow[] = Array.from({ length: 1200 }, (_, i) => ({
      task_id: String(Math.floor(i / 2) + 1).padStart(6, '0'),
      user_id: String((i % 2) + 1),
      value: i,
    }));
    const { client, orderCalls, filterCalls, limitCalls } = makeFakeClient(rows);
    const { data, error } = await fetchAllRows<CompositeRow>(client as any, 'task_assignees', '*', [
      'task_id',
      'user_id',
    ]);
    expect(error).toBeNull();
    expect(data?.length).toBe(1200);
    // .order() is reapplied on every freshly-built page query, so 2 pages means each column twice.
    expect(orderCalls).toEqual(['task_id', 'user_id', 'task_id', 'user_id']);
    expect(limitCalls).toEqual([1000, 1000]);
    const lastOfPage1 = rows[999];
    expect(filterCalls).toEqual([
      {
        method: 'or',
        args: [`task_id.gt.${lastOfPage1.task_id},and(task_id.eq.${lastOfPage1.task_id},user_id.gt.${lastOfPage1.user_id})`],
      },
    ]);
  });
});

describe('fetchRowsSince', () => {
  it('paginates across multiple pages, rebuilding the date filter fresh and identically on every page, plus a keyset cursor from page 2 on', async () => {
    const rows = makeRows(1500);
    const { client, filterCalls, limitCalls } = makeFakeClient(rows);
    const { data, error } = await fetchRowsSince<Row>(client as any, 'daily_logs', 'date', '2026-11-01');
    expect(error).toBeNull();
    expect(data?.length).toBe(1500);
    expect(limitCalls).toEqual([1000, 1000]);
    expect(filterCalls).toEqual([
      { method: 'gte', args: ['date', '2026-11-01'] },
      { method: 'gte', args: ['date', '2026-11-01'] },
      { method: 'gt', args: ['id', rows[999].id] },
    ]);
  });

  it('single page: applies the correct gte column/value, no cursor filter', async () => {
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
  it('legacy (no openSinceIso) shape: builds the same .or() filter string as before', async () => {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchTasksWindowed<Row>(client as any, '2026-10-30');
    expect(filterCalls).toEqual([{ method: 'or', args: ['status.neq.closed,completed_at.gte.2026-10-30'] }]);
  });

  it('windowed-open-tasks shape: builds the combined closed/open .or() filter with assigned-task safety net', async () => {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchTasksWindowed<Row>(client as any, '2026-10-30', '2026-11-15', ['t1', 't2']);
    expect(filterCalls).toEqual([
      {
        method: 'or',
        args: [
          'and(status.eq.closed,completed_at.gte.2026-10-30),' +
            'and(status.neq.closed,or(due_date.gte.2026-11-15,id.in.(t1,t2)))',
        ],
      },
    ]);
  });
});

describe('fetchOpenTasksInRange', () => {
  it('applies .neq(status, closed) plus the due_date floor', async () => {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchOpenTasksInRange<Row>(client as any, '2026-01-01');
    expect(filterCalls).toEqual([
      { method: 'neq', args: ['status', 'closed'] },
      { method: 'gte', args: ['due_date', '2026-01-01'] },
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

describe('fetchTasksInDateRange', () => {
  it('builds the combined closed/completed-by-completed_at, everything-else-by-created_at .or() filter', async () => {
    const rows = makeRows(10);
    const { client, filterCalls } = makeFakeClient(rows);
    await fetchTasksInDateRange<Row>(client as any, '2026-01-01', '2026-01-31');
    expect(filterCalls).toEqual([
      {
        method: 'or',
        args: [
          'and(status.in.(closed,completed),completed_at.gte.2026-01-01,completed_at.lte.2026-01-31),' +
            'and(status.not.in.(closed,completed),created_at.gte.2026-01-01,created_at.lte.2026-01-31)',
        ],
      },
    ]);
  });
});
