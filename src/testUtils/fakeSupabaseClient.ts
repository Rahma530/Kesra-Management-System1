import { vi } from 'vitest';

// Shared test helper for mocking the Supabase client (`supabaseRaw`/`supabase` from
// src/lib/supabase.ts) when testing a function that makes real network calls — first built for
// taskOperations.ts's network functions, reused anywhere else that needs the same shape.
//
// Supabase's real client returns a "thenable query builder": `.from(table).select(...).eq(...)`
// etc. each return the same builder object (so calls chain), and the whole thing is awaitable,
// resolving to `{ data, error }` only once you `await` it (or call `.single()`/`.maybeSingle()`,
// which resolve immediately instead of needing a further `await` on the builder). fakeChain()
// below reproduces exactly that shape with a fixed canned result, recording every chained call so
// a test can assert which filters/columns a function actually sent.

export interface FakeResult<T = unknown> {
  data: T | null;
  error: { message: string; code?: string; details?: string; hint?: string } | null;
  count?: number | null;
}

export interface FakeChain<T = unknown> {
  // Every PostgREST builder method this codebase actually calls, each recorded and chainable.
  select: ReturnType<typeof vi.fn>;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
  lt: ReturnType<typeof vi.fn>;
  lte: ReturnType<typeof vi.fn>;
  gt: ReturnType<typeof vi.fn>;
  gte: ReturnType<typeof vi.fn>;
  is: ReturnType<typeof vi.fn>;
  not: ReturnType<typeof vi.fn>;
  or: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  range: ReturnType<typeof vi.fn>;
  single: ReturnType<typeof vi.fn>;
  maybeSingle: ReturnType<typeof vi.fn>;
  then: (resolve: (value: FakeResult<T>) => unknown, reject?: (err: unknown) => unknown) => unknown;
  calls: { method: string; args: unknown[] }[];
}

/** Builds one `.from(table)` chain that resolves to `result` however many methods it's chained
 * through (`.select().eq().order()`, `.select().single()`, etc.) — every chain call is logged to
 * `.calls` in order, so a test can assert e.g. `chain.calls` contains `{method:'eq', args:['task_id', 'abc']}`. */
export function fakeChain<T = unknown>(result: FakeResult<T>): FakeChain<T> {
  const calls: { method: string; args: unknown[] }[] = [];
  const chain = {} as FakeChain<T>;
  const chainable = [
    'select', 'insert', 'update', 'delete', 'upsert',
    'eq', 'neq', 'in', 'lt', 'lte', 'gt', 'gte', 'is', 'not', 'or',
    'order', 'limit', 'range',
  ] as const;
  for (const method of chainable) {
    (chain as unknown as Record<string, unknown>)[method] = vi.fn((...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    });
  }
  chain.single = vi.fn(() => {
    calls.push({ method: 'single', args: [] });
    return Promise.resolve(result);
  });
  chain.maybeSingle = vi.fn(() => {
    calls.push({ method: 'maybeSingle', args: [] });
    return Promise.resolve(result);
  });
  chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  chain.calls = calls;
  return chain;
}

/** A minimal fake Supabase Storage bucket handle: `.upload()`/`.remove()`/`.getPublicUrl()`, each
 * independently configurable, each recorded. */
export function fakeStorageBucket(opts: {
  uploadResult?: FakeResult;
  removeResult?: FakeResult;
  publicUrl?: string;
} = {}) {
  const upload = vi.fn().mockResolvedValue(opts.uploadResult ?? { data: { path: 'x' }, error: null });
  const remove = vi.fn().mockResolvedValue(opts.removeResult ?? { data: null, error: null });
  const getPublicUrl = vi.fn().mockReturnValue({ data: { publicUrl: opts.publicUrl ?? 'https://example.com/x' } });
  return { upload, remove, getPublicUrl };
}

/** Builds a fake Supabase client exposing `.from()`, `.rpc()`, and `.storage.from()`. Each is a
 * vi.fn you configure per test with `.mockReturnValueOnce(fakeChain(...))` (for `.from`) or
 * `.mockResolvedValueOnce(...)` (for `.rpc`) — queued per call, in the order the function under
 * test is expected to make them. */
export function createFakeSupabaseClient() {
  const from = vi.fn();
  const rpc = vi.fn();
  const storageFrom = vi.fn();
  return {
    from,
    rpc,
    storage: { from: storageFrom },
  };
}
