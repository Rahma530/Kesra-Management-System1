// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearTaskCreateRecovery,
  createTaskRecovery,
  matchRecoveryAttachments,
  readTaskCreateRecovery,
  RecoveryAttachment,
  saveTaskCreateRecovery,
  sha256ForBlob,
  TaskCreateRecoveryRecord,
  updateTaskCreateRecovery,
} from './taskCreateRecovery';
import { StagedTaskAttachment } from './taskOperations';

// New tests: taskCreateRecovery.ts was at 17.64% coverage. Uses jsdom for a real localStorage and
// Web Crypto (crypto.subtle, available in jsdom/Node both) — no Supabase/network dependency at
// all, so no mocking harness needed despite living next to the network-heavy taskOperations.ts.

function record(overrides: Partial<TaskCreateRecoveryRecord> = {}): TaskCreateRecoveryRecord {
  return {
    version: 1,
    workflow: 'create-task',
    userId: 'u1',
    batchId: 'batch-1',
    input: { clientIds: ['c1'], title: 'Task', team: 'SEO' } as never,
    attachments: [],
    confirmedClientIds: [],
    failedClients: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe('saveTaskCreateRecovery / readTaskCreateRecovery', () => {
  it('round-trips a saved record for the same user', () => {
    saveTaskCreateRecovery(record({ userId: 'u1', batchId: 'b1' }));
    const result = readTaskCreateRecovery('u1');
    expect(result?.batchId).toBe('b1');
    expect(result?.userId).toBe('u1');
  });

  it('returns null when nothing is saved for that user', () => {
    expect(readTaskCreateRecovery('nobody')).toBeNull();
  });

  it('keeps a different user\'s record separate (scoped by userId in the storage key)', () => {
    saveTaskCreateRecovery(record({ userId: 'u1', batchId: 'b1' }));
    saveTaskCreateRecovery(record({ userId: 'u2', batchId: 'b2' }));
    expect(readTaskCreateRecovery('u1')?.batchId).toBe('b1');
    expect(readTaskCreateRecovery('u2')?.batchId).toBe('b2');
  });

  it('returns null for corrupted JSON instead of throwing', () => {
    localStorage.setItem('ams:create-task-recovery:v1:u1', 'not json {{{');
    expect(readTaskCreateRecovery('u1')).toBeNull();
  });

  it('returns null when the saved record fails any shape check (wrong version/workflow/userId/missing batchId)', () => {
    localStorage.setItem('ams:create-task-recovery:v1:u1', JSON.stringify(record({ userId: 'u1', version: 2 as never })));
    expect(readTaskCreateRecovery('u1')).toBeNull();

    localStorage.setItem('ams:create-task-recovery:v1:u1', JSON.stringify(record({ userId: 'u1', workflow: 'other' as never })));
    expect(readTaskCreateRecovery('u1')).toBeNull();

    // Stored under u1's key but with a mismatched userId field inside the record itself.
    localStorage.setItem('ams:create-task-recovery:v1:u1', JSON.stringify(record({ userId: 'someone-else' })));
    expect(readTaskCreateRecovery('u1')).toBeNull();

    localStorage.setItem('ams:create-task-recovery:v1:u1', JSON.stringify(record({ userId: 'u1', batchId: '' })));
    expect(readTaskCreateRecovery('u1')).toBeNull();
  });
});

describe('clearTaskCreateRecovery', () => {
  it('removes the saved record when no batchId filter is given', () => {
    saveTaskCreateRecovery(record({ userId: 'u1', batchId: 'b1' }));
    clearTaskCreateRecovery('u1');
    expect(readTaskCreateRecovery('u1')).toBeNull();
  });

  it('removes the record only if the given batchId matches the current one', () => {
    saveTaskCreateRecovery(record({ userId: 'u1', batchId: 'b1' }));
    clearTaskCreateRecovery('u1', 'different-batch');
    expect(readTaskCreateRecovery('u1')).not.toBeNull();

    clearTaskCreateRecovery('u1', 'b1');
    expect(readTaskCreateRecovery('u1')).toBeNull();
  });
});

describe('updateTaskCreateRecovery', () => {
  it('applies the update function and persists the result when the batchId matches', () => {
    saveTaskCreateRecovery(record({ userId: 'u1', batchId: 'b1', confirmedClientIds: [] }));
    const result = updateTaskCreateRecovery('u1', 'b1', (current) => ({ ...current, confirmedClientIds: ['c1'] }));
    expect(result?.confirmedClientIds).toEqual(['c1']);
    expect(readTaskCreateRecovery('u1')?.confirmedClientIds).toEqual(['c1']);
  });

  it('returns null and persists nothing when there is no saved record at all', () => {
    expect(updateTaskCreateRecovery('u1', 'b1', (current) => current)).toBeNull();
  });

  it('returns null and persists nothing when the batchId does not match (stale recovery UI)', () => {
    saveTaskCreateRecovery(record({ userId: 'u1', batchId: 'b1' }));
    const result = updateTaskCreateRecovery('u1', 'different-batch', (current) => ({ ...current, confirmedClientIds: ['should-not-apply'] }));
    expect(result).toBeNull();
    expect(readTaskCreateRecovery('u1')?.confirmedClientIds).toEqual([]);
  });
});

describe('sha256ForBlob', () => {
  it('computes a stable, lowercase hex SHA-256 digest of the blob\'s bytes', async () => {
    const hash = await sha256ForBlob(new Blob(['hello world']));
    // Known SHA-256 of "hello world" (verified independently via Node's crypto module).
    expect(hash).toBe('b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces the same hash for the same content, and a different hash for different content', async () => {
    const hashA1 = await sha256ForBlob(new Blob(['content-a']));
    const hashA2 = await sha256ForBlob(new Blob(['content-a']));
    const hashB = await sha256ForBlob(new Blob(['content-b']));
    expect(hashA1).toBe(hashA2);
    expect(hashA1).not.toBe(hashB);
  });
});

describe('createTaskRecovery', () => {
  it('builds a record with every attachment hashed, status "pending", and attachments stripped from .input', async () => {
    const file = new File(['abc'], 'photo.jpg', { type: 'image/jpeg' });
    const result = await createTaskRecovery('u1', {
      clientIds: ['c1'],
      title: 'Task',
      team: 'SEO',
      attachments: [{ id: 'att-1', file }],
    } as never);
    expect(result.userId).toBe('u1');
    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0]).toMatchObject({ id: 'att-1', name: 'photo.jpg', size: 3, type: 'image/jpeg', status: 'pending' });
    expect(result.attachments[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect('attachments' in result.input).toBe(false);
    expect(result.confirmedClientIds).toEqual([]);
    expect(result.failedClients).toEqual([]);
  });

  it('generates a fresh batchId when none is given, and reuses one that is', async () => {
    const withNone = await createTaskRecovery('u1', { clientIds: ['c1'], title: 'T', team: 'SEO', attachments: [] } as never);
    expect(withNone.batchId).toBeTruthy();

    const withOne = await createTaskRecovery('u1', { clientIds: ['c1'], title: 'T', team: 'SEO', attachments: [], batchId: 'fixed-batch' } as never);
    expect(withOne.batchId).toBe('fixed-batch');
    expect(withOne.input).toMatchObject({ batchId: 'fixed-batch' });
  });
});

describe('matchRecoveryAttachments', () => {
  function expectedEntry(overrides: Partial<RecoveryAttachment> = {}): RecoveryAttachment {
    return { id: 'e1', name: 'photo.jpg', size: 3, type: 'image/jpeg', lastModified: 0, sha256: '', status: 'pending', ...overrides };
  }

  it('matches a staged file to its expected recovery entry by name+size+sha256', async () => {
    const file = new File(['abc'], 'photo.jpg', { type: 'image/jpeg' });
    const sha256 = await sha256ForBlob(file);
    const staged: StagedTaskAttachment = { id: 'staged-1', file };
    const result = await matchRecoveryAttachments([staged], [expectedEntry({ sha256 })]);
    expect(result.matched).toHaveLength(1);
    expect(result.matched[0].id).toBe('e1'); // id comes from the recovery descriptor, not the staged file
    expect(result.missing).toEqual([]);
    expect(result.unexpected).toEqual([]);
  });

  it('lists an unmatched staged file as unexpected, and an unmatched expected entry as missing', async () => {
    const file = new File(['xyz'], 'different.jpg', { type: 'image/jpeg' });
    const staged: StagedTaskAttachment = { id: 'staged-1', file };
    const result = await matchRecoveryAttachments([staged], [expectedEntry()]);
    expect(result.matched).toEqual([]);
    expect(result.unexpected).toEqual(['different.jpg']);
    expect(result.missing).toHaveLength(1);
  });

  it('carries metadataRetryAuthorized=true only when the matched entry\'s status is "metadata_retry"', async () => {
    const file = new File(['abc'], 'photo.jpg', { type: 'image/jpeg' });
    const sha256 = await sha256ForBlob(file);
    const staged: StagedTaskAttachment = { id: 'staged-1', file };

    const retryResult = await matchRecoveryAttachments([staged], [expectedEntry({ sha256, status: 'metadata_retry' })]);
    expect(retryResult.matched[0].metadataRetryAuthorized).toBe(true);

    const pendingResult = await matchRecoveryAttachments([staged], [expectedEntry({ sha256, status: 'pending' })]);
    expect(pendingResult.matched[0].metadataRetryAuthorized).toBe(false);
  });

  it('uses the staged entry\'s already-known sha256 instead of recomputing it when present', async () => {
    const file = new File(['abc'], 'photo.jpg', { type: 'image/jpeg' });
    const staged: StagedTaskAttachment = { id: 'staged-1', file, sha256: 'precomputed-hash' };
    const result = await matchRecoveryAttachments([staged], [expectedEntry({ sha256: 'precomputed-hash' })]);
    expect(result.matched).toHaveLength(1);
  });
});
