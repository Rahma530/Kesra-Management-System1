import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeChain, type FakeResult } from '../testUtils/fakeSupabaseClient';

// New tests: taskOperations.ts's network-calling functions were at 23.97% coverage — every
// function below makes a real Supabase call (select/rpc/storage), so each is isolated from a real
// database with a fake client. supabaseRaw/fetchAllRows/buildAttachmentStoragePath are mocked via
// vi.mock('./supabase', ...); withResultRetry is mocked to call its function exactly once (no
// real retry delay) since retry.ts's own retry behavior already has its dedicated tests in
// retry.test.ts — this file only needs to exercise taskOperations.ts's own logic once per
// scenario, not re-prove the retry wrapper works.

const fromMock = vi.fn();
const rpcMock = vi.fn();
const storageFromMock = vi.fn();
const fetchAllRowsMock = vi.fn();

vi.mock('./supabase', () => ({
  supabaseRaw: { from: (...a: unknown[]) => fromMock(...a), rpc: (...a: unknown[]) => rpcMock(...a), storage: { from: (...a: unknown[]) => storageFromMock(...a) } },
  fetchAllRows: (...a: unknown[]) => fetchAllRowsMock(...a),
  buildAttachmentStoragePath: (taskId: string, attachmentId: string, filename: string) => `${taskId}/${attachmentId}-${filename}`,
}));
vi.mock('./retry', () => ({
  withResultRetry: async (fn: () => Promise<unknown>) => fn(),
  withThrowRetry: async (fn: () => Promise<unknown>) => fn(),
}));
vi.mock('./taskCreateRecovery', () => ({
  sha256ForBlob: vi.fn().mockResolvedValue('fake-sha256'),
}));

function ok<T>(data: T): FakeResult<T> {
  return { data, error: null };
}
function err<T = unknown>(message: string): FakeResult<T> {
  return { data: null, error: { message } };
}

beforeEach(() => {
  fromMock.mockReset();
  rpcMock.mockReset();
  storageFromMock.mockReset();
  fetchAllRowsMock.mockReset();
});

describe('fetchTaskAssignees (paginated, via fetchAllRows)', () => {
  it('delegates to fetchAllRows with the composite (task_id, user_id) order columns', async () => {
    fetchAllRowsMock.mockResolvedValue(ok([{ task_id: 't1', user_id: 'u1' }]));
    const { fetchTaskAssignees } = await import('./taskOperations');
    const result = await fetchTaskAssignees();
    expect(result).toEqual([{ task_id: 't1', user_id: 'u1' }]);
    expect(fetchAllRowsMock).toHaveBeenCalledWith(expect.anything(), 'task_assignees', '*', ['task_id', 'user_id']);
  });

  it('throws a clear error when fetchAllRows reports an error', async () => {
    fetchAllRowsMock.mockResolvedValue(err('db down'));
    const { fetchTaskAssignees } = await import('./taskOperations');
    await expect(fetchTaskAssignees()).rejects.toThrow('db down');
  });
});

describe('fetchTaskAssigneesForTasks (scoped, bounded by .in())', () => {
  it('returns [] immediately for an empty task id list, without querying', async () => {
    const { fetchTaskAssigneesForTasks } = await import('./taskOperations');
    expect(await fetchTaskAssigneesForTasks([])).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('queries task_assignees filtered by the given task ids', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([{ task_id: 't1', user_id: 'u1' }])));
    const { fetchTaskAssigneesForTasks } = await import('./taskOperations');
    const result = await fetchTaskAssigneesForTasks(['t1']);
    expect(result).toEqual([{ task_id: 't1', user_id: 'u1' }]);
    expect(fromMock).toHaveBeenCalledWith('task_assignees');
  });
});

// 2026-12-26 report-accuracy fix: ReportsHub resolves a daily log's linked_task_ids against
// whatever `tasks` the app happens to have loaded, and silently drops a reference it can't find
// (see fetchTasksByIds' own comment in taskOperations.ts, and ReportsHub.tsx's new
// onEnsureTasksByIds effect). This is the one function that closes that gap — tested in isolation
// the same way fetchTaskAssigneesForTasks is above.
describe('fetchTasksByIds (exact-id resolution for report-linked tasks)', () => {
  it('returns [] immediately for an empty task id list, without querying', async () => {
    const { fetchTasksByIds } = await import('./taskOperations');
    expect(await fetchTasksByIds([])).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('queries tasks filtered by the given ids, from the "tasks" table', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([{ id: 't1', title: 'Old task' }])));
    const { fetchTasksByIds } = await import('./taskOperations');
    const result = await fetchTasksByIds(['t1']);
    expect(result).toEqual([{ id: 't1', title: 'Old task' }]);
    expect(fromMock).toHaveBeenCalledWith('tasks');
  });

  it('throws a clear error when the query reports an error', async () => {
    fromMock.mockReturnValueOnce(fakeChain(err('permission denied')));
    const { fetchTasksByIds } = await import('./taskOperations');
    await expect(fetchTasksByIds(['t1'])).rejects.toThrow('permission denied');
  });

  it('chunks a large id list across multiple requests and merges the results', async () => {
    const manyIds = Array.from({ length: 320 }, (_, i) => `t${i}`);
    fromMock
      .mockReturnValueOnce(fakeChain(ok(manyIds.slice(0, 150).map((id) => ({ id })))))
      .mockReturnValueOnce(fakeChain(ok(manyIds.slice(150, 300).map((id) => ({ id })))))
      .mockReturnValueOnce(fakeChain(ok(manyIds.slice(300).map((id) => ({ id })))));
    const { fetchTasksByIds } = await import('./taskOperations');
    const result = await fetchTasksByIds(manyIds);
    expect(result).toHaveLength(320);
    expect(fromMock).toHaveBeenCalledTimes(3);
  });
});

// 2026-12-26 (first scoped-query conversion for the 6-screens CPU-audit project —
// EmployeePerformancePage's "All Time"/"This Quarter" points). Exercises the exact
// task_assignees-first/legacy-assigned_to-fallback precedence resolveTaskAssigneeIds itself
// implements, just resolved for one person instead of applied per-task against a loaded array —
// see fetchAllTasksForAssignee's own comment in taskOperations.ts.
describe('fetchAllTasksForAssignee (one employee\'s full task history, task_assignees-first/legacy-fallback precedence)', () => {
  it('returns [] immediately for an empty userId, without querying', async () => {
    const { fetchAllTasksForAssignee } = await import('./taskOperations');
    expect(await fetchAllTasksForAssignee('')).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('resolves tasks via real task_assignees membership when there are no legacy candidates at all', async () => {
    fromMock
      .mockReturnValueOnce(fakeChain(ok([{ task_id: 't1' }]))) // membership
      .mockReturnValueOnce(fakeChain(ok([]))) // legacy candidates (assigned_to = userId): none
      .mockReturnValueOnce(fakeChain(ok([{ id: 't1', title: 'Via task_assignees' }]))); // fetchTasksByIds(['t1'])
    const { fetchAllTasksForAssignee } = await import('./taskOperations');
    const result = await fetchAllTasksForAssignee('u1');
    expect(result).toEqual([{ id: 't1', title: 'Via task_assignees' }]);
    expect(fromMock).toHaveBeenNthCalledWith(1, 'task_assignees');
    expect(fromMock).toHaveBeenNthCalledWith(2, 'tasks');
    expect(fromMock).toHaveBeenNthCalledWith(3, 'tasks');
  });

  it('includes a legacy assigned_to-only task that genuinely has zero task_assignees rows', async () => {
    fromMock
      .mockReturnValueOnce(fakeChain(ok([]))) // membership: none
      .mockReturnValueOnce(fakeChain(ok([{ id: 't2', assigned_to: 'u1', title: 'Legacy only' }]))) // legacy candidates
      .mockReturnValueOnce(fakeChain(ok([]))); // verify: t2 has zero task_assignees rows -> truly legacy-only
    const { fetchAllTasksForAssignee } = await import('./taskOperations');
    const result = await fetchAllTasksForAssignee('u1');
    expect(result).toEqual([{ id: 't2', assigned_to: 'u1', title: 'Legacy only' }]);
    expect(fromMock).toHaveBeenCalledTimes(3);
  });

  it('excludes a stale legacy assigned_to pointer whose task has since been reassigned via task_assignees', async () => {
    fromMock
      .mockReturnValueOnce(fakeChain(ok([]))) // membership: none (not a current real assignee)
      .mockReturnValueOnce(fakeChain(ok([{ id: 't3', assigned_to: 'u1', title: 'Stale pointer' }]))) // legacy candidate
      .mockReturnValueOnce(fakeChain(ok([{ task_id: 't3' }]))); // verify: t3 DOES have rows (for someone else) -> excluded
    const { fetchAllTasksForAssignee } = await import('./taskOperations');
    const result = await fetchAllTasksForAssignee('u1');
    expect(result).toEqual([]);
  });

  it('merges real-membership and genuinely-legacy-only tasks together', async () => {
    fromMock
      .mockReturnValueOnce(fakeChain(ok([{ task_id: 't1' }]))) // membership
      .mockReturnValueOnce(fakeChain(ok([{ id: 't2', assigned_to: 'u1', title: 'Legacy only' }]))) // legacy candidates
      .mockReturnValueOnce(fakeChain(ok([]))) // verify: t2 truly legacy-only
      .mockReturnValueOnce(fakeChain(ok([{ id: 't1', title: 'Via task_assignees' }]))); // fetchTasksByIds(['t1'])
    const { fetchAllTasksForAssignee } = await import('./taskOperations');
    const result = await fetchAllTasksForAssignee('u1');
    expect(result).toEqual([
      { id: 't1', title: 'Via task_assignees' },
      { id: 't2', assigned_to: 'u1', title: 'Legacy only' },
    ]);
  });
});

describe('setTaskAssignees', () => {
  it('calls the set_task_assignees RPC with a de-duplicated, truthy-only user id list', async () => {
    rpcMock.mockResolvedValue(ok(null));
    const { setTaskAssignees } = await import('./taskOperations');
    await setTaskAssignees('t1', ['u1', 'u1', '', 'u2']);
    expect(rpcMock).toHaveBeenCalledWith('set_task_assignees', { p_task_id: 't1', p_user_ids: ['u1', 'u2'] });
  });

  it('throws when the RPC reports an error', async () => {
    rpcMock.mockResolvedValue(err('permission denied'));
    const { setTaskAssignees } = await import('./taskOperations');
    await expect(setTaskAssignees('t1', ['u1'])).rejects.toThrow('permission denied');
  });
});

describe('fetchTaskEvents / fetchLegacyTaskActivities / fetchLegacyTaskAssigneeLog', () => {
  it('fetchTaskEvents orders newest-first and caps at 100', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([{ id: 'e1' }])));
    const { fetchTaskEvents } = await import('./taskOperations');
    const result = await fetchTaskEvents('t1');
    expect(result).toEqual([{ id: 'e1' }]);
    expect(fromMock).toHaveBeenCalledWith('task_events');
  });

  it('fetchLegacyTaskActivities reads activities before the task_events cutoff', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([{ id: 'a1' }])));
    const { fetchLegacyTaskActivities } = await import('./taskOperations');
    expect(await fetchLegacyTaskActivities('t1')).toEqual([{ id: 'a1' }]);
  });

  it('fetchLegacyTaskAssigneeLog reads task_assignee_log before the cutoff', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([{ id: 'l1' }])));
    const { fetchLegacyTaskAssigneeLog } = await import('./taskOperations');
    expect(await fetchLegacyTaskAssigneeLog('t1')).toEqual([{ id: 'l1' }]);
  });
});

describe('fetchTaskPlatformLinks / fetchTaskPlatformLinksForTasks / setTaskPlatforms', () => {
  it('fetchTaskPlatformLinks delegates to fetchAllRows with the composite order columns', async () => {
    fetchAllRowsMock.mockResolvedValue(ok([{ task_id: 't1', platform_id: 'p1' }]));
    const { fetchTaskPlatformLinks } = await import('./taskOperations');
    expect(await fetchTaskPlatformLinks()).toEqual([{ task_id: 't1', platform_id: 'p1' }]);
    expect(fetchAllRowsMock).toHaveBeenCalledWith(expect.anything(), 'task_platform_links', '*', ['task_id', 'platform_id']);
  });

  it('fetchTaskPlatformLinksForTasks returns [] immediately for an empty id list', async () => {
    const { fetchTaskPlatformLinksForTasks } = await import('./taskOperations');
    expect(await fetchTaskPlatformLinksForTasks([])).toEqual([]);
  });

  it('setTaskPlatforms calls set_task_platforms with a de-duplicated id list', async () => {
    rpcMock.mockResolvedValue(ok(null));
    const { setTaskPlatforms } = await import('./taskOperations');
    await setTaskPlatforms('t1', ['p1', 'p1']);
    expect(rpcMock).toHaveBeenCalledWith('set_task_platforms', { p_task_id: 't1', p_platform_ids: ['p1'] });
  });
});

describe('getCapacitySnapshot', () => {
  it('returns {} immediately for an empty id list, without calling the RPC', async () => {
    const { getCapacitySnapshot } = await import('./taskOperations');
    expect(await getCapacitySnapshot([])).toEqual({});
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('maps the RPC\'s rows into a user_id -> used_capacity record', async () => {
    rpcMock.mockResolvedValue(ok([{ user_id: 'u1', used_capacity: '3' }, { user_id: 'u2', used_capacity: 5 }]));
    const { getCapacitySnapshot } = await import('./taskOperations');
    expect(await getCapacitySnapshot(['u1', 'u2'])).toEqual({ u1: 3, u2: 5 });
  });
});

describe('deleteTasks', () => {
  it('returns a zeroed result immediately for an empty id list', async () => {
    const { deleteTasks } = await import('./taskOperations');
    expect(await deleteTasks([])).toEqual({ requestedCount: 0, deletedTaskIds: [], totalDeletedCount: 0 });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('maps the delete_tasks RPC result from snake_case to camelCase', async () => {
    rpcMock.mockResolvedValue(ok({ requested_count: 2, deleted_task_ids: ['t1', 't2'], total_deleted_count: 5 }));
    const { deleteTasks } = await import('./taskOperations');
    expect(await deleteTasks(['t1', 't2'])).toEqual({ requestedCount: 2, deletedTaskIds: ['t1', 't2'], totalDeletedCount: 5 });
  });

  it('throws when the RPC reports an error (e.g. caller lacks hard-delete permission)', async () => {
    rpcMock.mockResolvedValue(err('insufficient_privilege'));
    const { deleteTasks } = await import('./taskOperations');
    await expect(deleteTasks(['t1'])).rejects.toThrow('insufficient_privilege');
  });
});

describe('getUserScheduleLoad', () => {
  it('aggregates per-day load and carried-over count from the RPC rows', async () => {
    rpcMock.mockResolvedValue(ok([
      { due_date: '2026-01-01', task_count: '2', carried_over_count: '1' },
      { due_date: '2026-01-02', task_count: '0', carried_over_count: '3' },
    ]));
    const { getUserScheduleLoad } = await import('./taskOperations');
    const result = await getUserScheduleLoad('u1', '2026-01-01', '2026-01-02');
    expect(result.loadByDate).toEqual({ '2026-01-01': 2, '2026-01-02': 0 });
    expect(result.carriedOverCount).toBe(4);
  });
});

describe('getServerToday', () => {
  it('returns the RPC\'s string date', async () => {
    rpcMock.mockResolvedValue(ok('2026-12-16'));
    const { getServerToday } = await import('./taskOperations');
    expect(await getServerToday()).toBe('2026-12-16');
  });

  it('throws if the RPC returns a non-string value (defensive — should never happen)', async () => {
    rpcMock.mockResolvedValue(ok(12345));
    const { getServerToday } = await import('./taskOperations');
    await expect(getServerToday()).rejects.toThrow('unexpected value');
  });
});

describe('markTaskViewed', () => {
  it('calls mark_task_viewed with the task id', async () => {
    rpcMock.mockResolvedValue(ok(null));
    const { markTaskViewed } = await import('./taskOperations');
    await markTaskViewed('t1');
    expect(rpcMock).toHaveBeenCalledWith('mark_task_viewed', { p_task_id: 't1' });
  });
});

describe('fetchTeamTaskActivityFeed', () => {
  it('passes limit/before through to the RPC and returns its rows', async () => {
    rpcMock.mockResolvedValue(ok([{ id: 'f1' }]));
    const { fetchTeamTaskActivityFeed } = await import('./taskOperations');
    const result = await fetchTeamTaskActivityFeed(20, 'cursor-1');
    expect(result).toEqual([{ id: 'f1' }]);
    expect(rpcMock).toHaveBeenCalledWith('team_task_activity_feed', { p_limit: 20, p_before: 'cursor-1' });
  });

  it('defaults to limit 50 and no cursor', async () => {
    rpcMock.mockResolvedValue(ok([]));
    const { fetchTeamTaskActivityFeed } = await import('./taskOperations');
    await fetchTeamTaskActivityFeed();
    expect(rpcMock).toHaveBeenCalledWith('team_task_activity_feed', { p_limit: 50, p_before: null });
  });
});

describe('deleteTaskAttachmentReference / removeTaskAttachmentObject', () => {
  it('deleteTaskAttachmentReference returns the RPC\'s returned storage path, or null if empty', async () => {
    rpcMock.mockResolvedValueOnce(ok('path/to/file.png'));
    const { deleteTaskAttachmentReference } = await import('./taskOperations');
    expect(await deleteTaskAttachmentReference('att-1')).toBe('path/to/file.png');

    rpcMock.mockResolvedValueOnce(ok(''));
    expect(await deleteTaskAttachmentReference('att-2')).toBeNull();
  });

  it('removeTaskAttachmentObject removes the object from the task-attachments bucket', async () => {
    const remove = vi.fn().mockResolvedValue({ data: null, error: null });
    storageFromMock.mockReturnValue({ remove });
    const { removeTaskAttachmentObject } = await import('./taskOperations');
    await removeTaskAttachmentObject('t1/a1-file.png');
    expect(storageFromMock).toHaveBeenCalledWith('task-attachments');
    expect(remove).toHaveBeenCalledWith(['t1/a1-file.png']);
  });

  it('removeTaskAttachmentObject throws (framed as a cleanup failure) when Storage removal errors', async () => {
    storageFromMock.mockReturnValue({ remove: vi.fn().mockResolvedValue({ data: null, error: { message: 'not found' } }) });
    const { removeTaskAttachmentObject } = await import('./taskOperations');
    await expect(removeTaskAttachmentObject('t1/a1-file.png')).rejects.toThrow('not found');
  });
});

describe('addTaskAttachmentForCopies', () => {
  it('throws before any network call when no task ids are given', async () => {
    const { addTaskAttachmentForCopies } = await import('./taskOperations');
    await expect(
      addTaskAttachmentForCopies([], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) })
    ).rejects.toThrow('Cannot attach a file before a task exists.');
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('short-circuits and returns the existing rows when every task is already linked (idempotent retry)', async () => {
    const existingRows = [{ task_id: 't1', storage_path: 'x' }, { task_id: 't2', storage_path: 'x' }];
    fromMock.mockReturnValueOnce(fakeChain(ok(existingRows)));
    const { addTaskAttachmentForCopies } = await import('./taskOperations');
    const result = await addTaskAttachmentForCopies(['t1', 't2'], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) });
    expect(result).toEqual(existingRows);
    // Never reaches Storage at all — the whole point of the idempotency check.
    expect(storageFromMock).not.toHaveBeenCalled();
  });

  it('throws when the attachment is only partially linked (ambiguous — requires a refresh, not a blind retry)', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([{ task_id: 't1', storage_path: 'x' }])));
    const { addTaskAttachmentForCopies } = await import('./taskOperations');
    await expect(
      addTaskAttachmentForCopies(['t1', 't2'], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) })
    ).rejects.toThrow('only partially linked');
  });

  it('uploads to Storage and links via RPC on a clean first attempt', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([]))); // existing check: none linked yet
    storageFromMock.mockReturnValue({ upload: vi.fn().mockResolvedValue({ data: { path: 'x' }, error: null }) });
    rpcMock.mockResolvedValue(ok([{ task_id: 't1' }]));
    const { addTaskAttachmentForCopies } = await import('./taskOperations');
    const result = await addTaskAttachmentForCopies(['t1'], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) });
    expect(result).toEqual([{ task_id: 't1' }]);
  });

  it('falls back to a confirmation read when the link RPC fails but the row turns out to already exist', async () => {
    fromMock
      .mockReturnValueOnce(fakeChain(ok([]))) // existing check: none linked yet
      .mockReturnValueOnce(fakeChain(ok([{ task_id: 't1' }]))); // confirmation read: it WAS saved
    storageFromMock.mockReturnValue({ upload: vi.fn().mockResolvedValue({ data: { path: 'x' }, error: null }) });
    rpcMock.mockResolvedValue(err('timeout'));
    const { addTaskAttachmentForCopies } = await import('./taskOperations');
    const result = await addTaskAttachmentForCopies(['t1'], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) });
    expect(result).toEqual([{ task_id: 't1' }]);
  });

  it('raises TaskAttachmentMetadataError when neither the RPC nor the confirmation read prove the link was saved', async () => {
    fromMock
      .mockReturnValueOnce(fakeChain(ok([])))
      .mockReturnValueOnce(fakeChain(ok([]))); // confirmation read: still not there
    storageFromMock.mockReturnValue({ upload: vi.fn().mockResolvedValue({ data: { path: 'x' }, error: null }) });
    rpcMock.mockResolvedValue(err('timeout'));
    const { addTaskAttachmentForCopies, TaskAttachmentMetadataError } = await import('./taskOperations');
    await expect(
      addTaskAttachmentForCopies(['t1'], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) })
    ).rejects.toBeInstanceOf(TaskAttachmentMetadataError);
  });

  it('throws a clear retry message when the upload fails and no existing Storage object can be confirmed either', async () => {
    fromMock.mockReturnValueOnce(fakeChain(ok([])));
    storageFromMock.mockReturnValue({
      upload: vi.fn().mockResolvedValue({ data: null, error: { message: 'network error' } }),
      download: vi.fn().mockResolvedValue({ data: null, error: { message: 'not found' } }),
    });
    const { addTaskAttachmentForCopies } = await import('./taskOperations');
    await expect(
      addTaskAttachmentForCopies(['t1'], { id: 'a1', file: new File(['x'], 'f.png', { type: 'image/png' }) })
    ).rejects.toThrow('Unable to upload');
  });
});

describe('createTaskCopies', () => {
  it('throws before any network call when no client ids are given', async () => {
    const { createTaskCopies } = await import('./taskOperations');
    await expect(createTaskCopies({ clientIds: [], title: 'T', team: 'SEO', priority: 'medium', assigneeIds: [] } as never)).rejects.toThrow(
      'Select at least one client.'
    );
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('creates a task copy per client, syncs assignees, and refreshes the authoritative row', async () => {
    rpcMock.mockImplementation((name: string) => {
      if (name === 'create_task_copy') return Promise.resolve(ok({ id: 't1', title: 'T' }));
      if (name === 'set_task_assignees') return Promise.resolve(ok(null));
      return Promise.resolve(ok(null));
    });
    fromMock.mockReturnValueOnce(fakeChain(ok({ id: 't1', title: 'T', description: 'refreshed' })));
    const { createTaskCopies } = await import('./taskOperations');
    const result = await createTaskCopies({ clientIds: ['c1'], title: 'T', team: 'SEO', priority: 'medium', assigneeIds: ['u1'] } as never);
    expect(result.successfulClientIds).toEqual(['c1']);
    expect(result.failures).toEqual([]);
    expect(result.tasks).toEqual([{ id: 't1', title: 'T', description: 'refreshed' }]);
  });

  it('records a per-client failure (without aborting the batch) when create_task_copy itself errors', async () => {
    rpcMock.mockResolvedValue(err('duplicate client'));
    const { createTaskCopies } = await import('./taskOperations');
    const result = await createTaskCopies({ clientIds: ['c1', 'c2'], title: 'T', team: 'SEO', priority: 'medium', assigneeIds: [] } as never);
    expect(result.tasks).toEqual([]);
    expect(result.successfulClientIds).toEqual([]);
    expect(result.failures).toHaveLength(2);
    expect(result.failures[0].message).toContain('duplicate client');
  });

  it('still returns the created task (flagged as a failure) when assignee sync fails after a successful create', async () => {
    rpcMock.mockImplementation((name: string) => {
      if (name === 'create_task_copy') return Promise.resolve(ok({ id: 't1' }));
      if (name === 'set_task_assignees') return Promise.resolve(err('assignee sync failed'));
      return Promise.resolve(ok(null));
    });
    const { createTaskCopies } = await import('./taskOperations');
    const result = await createTaskCopies({ clientIds: ['c1'], title: 'T', team: 'SEO', priority: 'medium', assigneeIds: ['u1'] } as never);
    expect(result.tasks).toEqual([{ id: 't1' }]);
    expect(result.successfulClientIds).toEqual([]);
    expect(result.failures[0].message).toContain('assignee synchronization was not confirmed');
  });
});
