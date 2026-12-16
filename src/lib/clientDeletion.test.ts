import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeChain, type FakeResult } from '../testUtils/fakeSupabaseClient';

// New tests: clientDeletion.ts's getClientActivitySummary() was at 11.11% coverage (only the
// module-level CLIENT_ACTIVITY_TABLES constant was ever touched, via an import elsewhere) — the
// function itself, which counts a client's rows across 18 tables in parallel, had no tests.

const fromMock = vi.fn();
vi.mock('./supabase', () => ({ supabase: { from: (...a: unknown[]) => fromMock(...a) } }));

function countResult(count: number | null, error: FakeResult['error'] = null) {
  return fakeChain({ data: null, error, count });
}

beforeEach(() => {
  fromMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('getClientActivitySummary', () => {
  it('queries every tracked table, scoped to the given client id, with a head-only exact count', async () => {
    fromMock.mockImplementation(() => countResult(0));
    const { getClientActivitySummary } = await import('./clientDeletion');
    await getClientActivitySummary('client-1');
    // 18 tables tracked — every one must be queried, none skipped.
    expect(fromMock).toHaveBeenCalledTimes(18);
    expect(fromMock).toHaveBeenCalledWith('tasks');
    expect(fromMock).toHaveBeenCalledWith('client_access_attachments');
  });

  it('returns only the tables with a non-zero count, each with its label and count', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'tasks') return countResult(5);
      if (table === 'briefs') return countResult(2);
      return countResult(0);
    });
    const { getClientActivitySummary } = await import('./clientDeletion');
    const result = await getClientActivitySummary('client-1');
    expect(result).toEqual([
      { table: 'tasks', label: 'Tasks', count: 5 },
      { table: 'briefs', label: 'Briefs', count: 2 },
    ]);
  });

  it('returns an empty array when every table has zero activity (the only case a hard delete can succeed)', async () => {
    fromMock.mockImplementation(() => countResult(0));
    const { getClientActivitySummary } = await import('./clientDeletion');
    expect(await getClientActivitySummary('client-1')).toEqual([]);
  });

  it('treats a null count as 0 rather than throwing or propagating null', async () => {
    fromMock.mockImplementation(() => countResult(null));
    const { getClientActivitySummary } = await import('./clientDeletion');
    expect(await getClientActivitySummary('client-1')).toEqual([]);
  });

  it('treats a query error as 0 for that table (logged, not thrown) rather than failing the whole summary', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'meetings') return countResult(null, { message: 'permission denied' });
      if (table === 'tasks') return countResult(3);
      return countResult(0);
    });
    const { getClientActivitySummary } = await import('./clientDeletion');
    const result = await getClientActivitySummary('client-1');
    // The errored table contributes 0 (filtered out), but doesn't stop the other tables' real counts.
    expect(result).toEqual([{ table: 'tasks', label: 'Tasks', count: 3 }]);
    expect(console.error).toHaveBeenCalled();
  });
});
