import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchTasksWindowed, fetchOpenTasksInRange, fetchTasksInDateRange } from './supabase';

// Covers the 2026-12-15 CPU-load mitigation added to fetchTasksWindowed/fetchOpenTasksInRange in
// supabase.ts: open tasks used to be fetched with no date bound at all (every open task,
// company-wide, regardless of age). That's now narrowed to "due_date on/after a floor, OR this
// specific task is one of the caller's own (assignedTaskIds)" — the same shape loadData()/
// refreshTasks() in App.tsx now use. These tests exercise the filter-construction logic itself
// (the part most likely to silently regress into either "too narrow, hides someone's own task" or
// "too wide, no load reduction at all") against a minimal fake Supabase query builder, not a real
// database.

type CapturedQuery = {
  table: string;
  select: string;
  or: string[];
  neq: [string, unknown][];
  gte: [string, unknown][];
  gt: [string, unknown][];
  order: [string, { ascending: boolean }][];
};

// 2026-12-15: terminal method switched from `.range(from, to)` (OFFSET pagination) to `.limit(n)`
// plus a `.gt(col, cursor)` keyset filter for every page after the first — see
// fetchPaginatedRows/applyKeysetCursor in supabase.ts for why. This fake tracks "how many rows of
// `rows` have already been served" across pages via closure (standing in for what a real `.gt(id,
// <last served id>)` filter achieves against a real, id-ordered Postgres table) rather than parsing
// cursor values itself — these tests exist to check filter CONSTRUCTION (captured.or/neq/gte) and
// that pagination still reaches every row, not the cursor value-matching logic itself (that's
// covered directly in paginationHelper.test.ts).
function makeFakeClient(rows: unknown[]): { client: SupabaseClient; captured: CapturedQuery } {
  const captured: CapturedQuery = { table: '', select: '', or: [], neq: [], gte: [], gt: [], order: [] };
  let served = 0;
  const client = {
    from(table: string) {
      captured.table = table;
      return {
        select(select: string) {
          captured.select = select;
          const builder = {
            or(filter: string) {
              captured.or.push(filter);
              return builder;
            },
            neq(col: string, val: unknown) {
              captured.neq.push([col, val]);
              return builder;
            },
            gte(col: string, val: unknown) {
              captured.gte.push([col, val]);
              return builder;
            },
            gt(col: string, val: unknown) {
              captured.gt.push([col, val]);
              return builder;
            },
            order(col: string, opts: { ascending: boolean }) {
              captured.order.push([col, opts]);
              return builder;
            },
            limit(n: number) {
              const page = rows.slice(served, served + n);
              served += page.length;
              return Promise.resolve({ data: page, error: null });
            },
          };
          return builder;
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, captured };
}

describe('fetchTasksWindowed()', () => {
  it('without openSinceIso, preserves the original unwindowed-open-tasks filter (legacy callers)', async () => {
    const { client, captured } = makeFakeClient([{ id: 't1' }]);
    const { data, error } = await fetchTasksWindowed(client, '2026-12-05');
    expect(error).toBeNull();
    expect(data).toEqual([{ id: 't1' }]);
    expect(captured.or).toEqual(['status.neq.closed,completed_at.gte.2026-12-05']);
  });

  it('with openSinceIso and no assigned tasks, windows open tasks by due_date with no id.in clause', async () => {
    const { client, captured } = makeFakeClient([]);
    await fetchTasksWindowed(client, '2026-12-05', '2026-12-01', []);
    expect(captured.or).toEqual([
      'and(status.eq.closed,completed_at.gte.2026-12-05),and(status.neq.closed,or(due_date.gte.2026-12-01))',
    ]);
  });

  it('with openSinceIso and assignedTaskIds, ORs in an id.in clause so the caller\'s own tasks are never excluded by the date floor', async () => {
    const { client, captured } = makeFakeClient([]);
    await fetchTasksWindowed(client, '2026-12-05', '2026-12-01', ['t1', 't2']);
    expect(captured.or).toEqual([
      'and(status.eq.closed,completed_at.gte.2026-12-05),and(status.neq.closed,or(due_date.gte.2026-12-01,id.in.(t1,t2)))',
    ]);
  });

  it('treats null assignedTaskIds the same as an empty list (no id.in clause)', async () => {
    const { client, captured } = makeFakeClient([]);
    await fetchTasksWindowed(client, '2026-12-05', '2026-12-01', null);
    expect(captured.or[0]).not.toContain('id.in');
  });

  it('a null openSinceIso (the fail-open path for an unresolved assignee lookup) falls back to the legacy unwindowed filter, same as omitting it', async () => {
    const { client, captured } = makeFakeClient([]);
    await fetchTasksWindowed(client, '2026-12-05', null, ['t1']);
    expect(captured.or).toEqual(['status.neq.closed,completed_at.gte.2026-12-05']);
  });

  it('still paginates past 1000 rows (unchanged from fetchPaginatedRows) once windowed', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ id: `t${i}` }));
    const { client } = makeFakeClient(rows);
    const { data, error } = await fetchTasksWindowed(client, '2026-12-05', '2026-12-01', []);
    expect(error).toBeNull();
    expect(data).toHaveLength(1500);
  });
});

describe('fetchOpenTasksInRange()', () => {
  it('fetches every non-closed task whose due_date is on/after fromIso, with no upper bound', async () => {
    const { client, captured } = makeFakeClient([{ id: 't1' }]);
    const { data, error } = await fetchOpenTasksInRange(client, '2026-01-01');
    expect(error).toBeNull();
    expect(data).toEqual([{ id: 't1' }]);
    expect(captured.neq).toEqual([['status', 'closed']]);
    expect(captured.gte).toEqual([['due_date', '2026-01-01']]);
  });
});

describe('fetchTasksInDateRange()', () => {
  // 2026-12-15: the board-wide date-range control (CrossTeamTaskBoard's single picker, replacing
  // the earlier Closed-column-only and open-tasks-only backfills) must cover every status —
  // closed/completed matched by completed_at (when the work finished), every other status
  // (todo/in_progress/edit/blocked) matched by created_at — in one query, as a literal [from, to]
  // filter with no "always show my own"/"always show future" exception (that exception lives only
  // in fetchTasksWindowed's default-login window, not here — owner-confirmed this control is a
  // plain date filter). created_at, not due_date: owner-flagged same day that due_date is just a
  // "today + 3 days" placeholder on the create-task form that's commonly left unedited, so it's
  // not a reliable "when is this relevant" signal the way a DB-set, never-edited created_at is.
  it('builds one OR filter covering closed/completed (by completed_at) and every other status (by created_at)', async () => {
    const { client, captured } = makeFakeClient([]);
    const { error } = await fetchTasksInDateRange(client, '2026-11-01', '2026-11-30');
    expect(error).toBeNull();
    expect(captured.or).toEqual([
      'and(status.in.(closed,completed),completed_at.gte.2026-11-01,completed_at.lte.2026-11-30),' +
        'and(status.not.in.(closed,completed),created_at.gte.2026-11-01,created_at.lte.2026-11-30)',
    ]);
  });

  it('still paginates past 1000 rows under the combined filter', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ id: `t${i}` }));
    const { client } = makeFakeClient(rows);
    const { data, error } = await fetchTasksInDateRange(client, '2026-11-01', '2026-11-30');
    expect(error).toBeNull();
    expect(data).toHaveLength(1200);
  });
});
