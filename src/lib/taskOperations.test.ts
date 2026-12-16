import { describe, expect, it } from 'vitest';
import { collectTaskSubtreeIds, computeTaskDeletionPreview, mapTeamTaskActivityFeedRowToActivityRecord } from './taskOperations';
import type { TaskRecord, TaskCommentRecord, TaskAttachmentRecord, TeamTaskActivityFeedRow } from '../types/database';

// New tests (Phase 2 of the coverage roadmap) for taskOperations.ts's pure, client-side logic —
// the RPC-calling functions in this file (createTaskCopies, deleteTasks, addTaskAttachmentForCopies,
// etc.) wrap network calls to supabaseRaw and are left for a later phase once a Supabase-client
// mocking harness exists; these three are plain data transforms that don't need one.

const task = (overrides: Partial<TaskRecord>): TaskRecord =>
  ({
    id: 'task',
    client_id: 'c1',
    title: 'Task',
    description: '',
    assigned_to: null,
    created_by: 'lead',
    team: 'SEO',
    status: 'todo',
    due_date: '2026-10-15',
    priority: 'medium',
    parent_task_id: null,
    ...overrides,
  }) as TaskRecord;

describe('collectTaskSubtreeIds', () => {
  it('includes every descendant reachable via parent_task_id, any depth', () => {
    const tasks = [
      task({ id: 'root' }),
      task({ id: 'child1', parent_task_id: 'root' }),
      task({ id: 'child2', parent_task_id: 'root' }),
      task({ id: 'grandchild', parent_task_id: 'child1' }),
      task({ id: 'unrelated' }),
    ];
    const ids = collectTaskSubtreeIds(['root'], tasks);
    expect(new Set(ids)).toEqual(new Set(['root', 'child1', 'child2', 'grandchild']));
  });

  it('is safe against a cycle in parent_task_id (never infinite-loops)', () => {
    const tasks = [
      task({ id: 'a', parent_task_id: 'b' }),
      task({ id: 'b', parent_task_id: 'a' }),
    ];
    const ids = collectTaskSubtreeIds(['a'], tasks);
    expect(new Set(ids)).toEqual(new Set(['a', 'b']));
  });

  it('merges subtrees of multiple requested ids without duplicates', () => {
    const tasks = [
      task({ id: 'root1' }),
      task({ id: 'root2' }),
      task({ id: 'shared-child', parent_task_id: 'root1' }),
    ];
    const ids = collectTaskSubtreeIds(['root1', 'root2'], tasks);
    expect(ids.filter((id) => id === 'shared-child')).toHaveLength(1);
  });

  it('returns just the requested id when it has no children', () => {
    const tasks = [task({ id: 'lonely' })];
    expect(collectTaskSubtreeIds(['lonely'], tasks)).toEqual(['lonely']);
  });
});

describe('computeTaskDeletionPreview', () => {
  const tasks = [
    task({ id: 'root' }),
    task({ id: 'child1', parent_task_id: 'root' }),
    task({ id: 'child2', parent_task_id: 'root' }),
  ];
  const comments = [
    { id: 'c1', task_id: 'root' } as TaskCommentRecord,
    { id: 'c2', task_id: 'child1' } as TaskCommentRecord,
    { id: 'c3', task_id: 'unrelated-task' } as TaskCommentRecord,
  ];
  const attachments = [
    { id: 'a1', task_id: 'child2' } as TaskAttachmentRecord,
    { id: 'a2', task_id: 'unrelated-task' } as TaskAttachmentRecord,
  ];

  it('subtaskCount is the subtree size minus the requested ids (children only, not the root itself)', () => {
    const preview = computeTaskDeletionPreview(['root'], tasks, comments, attachments);
    expect(preview.subtreeTaskIds).toHaveLength(3);
    expect(preview.subtaskCount).toBe(2);
  });

  it('scopes comment/attachment counts to the subtree, excluding unrelated tasks', () => {
    const preview = computeTaskDeletionPreview(['root'], tasks, comments, attachments);
    expect(preview.commentCount).toBe(2);
    expect(preview.attachmentCount).toBe(1);
  });

  it('requestedCount dedupes the requested ids before computing subtaskCount', () => {
    const preview = computeTaskDeletionPreview(['root', 'root'], tasks, comments, attachments);
    expect(preview.subtaskCount).toBe(2);
  });
});

describe('mapTeamTaskActivityFeedRowToActivityRecord', () => {
  const baseRow: TeamTaskActivityFeedRow = {
    id: 'evt-1',
    task_id: 'task-1',
    task_title: 'Fix homepage banner',
    actor_id: 'user-1',
    event_type: 'status_changed',
    old_value: 'todo',
    new_value: 'in_progress',
    created_at: '2026-10-15T10:00:00Z',
  } as TeamTaskActivityFeedRow;

  it('maps status_changed to action_type "status_change" with an old->new details string', () => {
    const record = mapTeamTaskActivityFeedRowToActivityRecord(baseRow);
    expect(record.action_type).toBe('status_change');
    expect(record.details).toBe('Status changed from todo to in_progress');
    expect(record.target_type).toBe('task');
    expect(record.target_id).toBe('task-1');
    expect(record.target_name).toBe('Fix homepage banner');
  });

  it('maps created to action_type "create" with no details', () => {
    const record = mapTeamTaskActivityFeedRowToActivityRecord({ ...baseRow, event_type: 'created', old_value: null, new_value: null });
    expect(record.action_type).toBe('create');
    expect(record.details).toBeNull();
  });

  it.each([
    ['priority_changed', 'Priority changed from low to high'],
    ['due_date_changed', 'Due date changed from 2026-10-10 to 2026-10-20'],
    ['title_changed', 'Title changed from "Old title" to "New title"'],
    ['team_changed', 'Team changed from SEO to Media Buying'],
  ] as const)('maps %s to action_type "update" with its own details phrasing', (eventType, expectedDetails) => {
    const record = mapTeamTaskActivityFeedRowToActivityRecord({
      ...baseRow,
      event_type: eventType,
      old_value: eventType === 'priority_changed' ? 'low' : eventType === 'due_date_changed' ? '2026-10-10' : eventType === 'title_changed' ? 'Old title' : 'SEO',
      new_value: eventType === 'priority_changed' ? 'high' : eventType === 'due_date_changed' ? '2026-10-20' : eventType === 'title_changed' ? 'New title' : 'Media Buying',
    });
    expect(record.action_type).toBe('update');
    expect(record.details).toBe(expectedDetails);
  });

  it.each(['assignee_added', 'assignee_removed'] as const)('maps %s to action_type "update" with a fixed details string', (eventType) => {
    const record = mapTeamTaskActivityFeedRowToActivityRecord({ ...baseRow, event_type: eventType });
    expect(record.action_type).toBe('update');
    expect(record.details).toBe(eventType === 'assignee_added' ? 'Assignee added' : 'Assignee removed');
  });

  it('falls back to an em dash for a missing old/new value rather than "null" or "undefined"', () => {
    const record = mapTeamTaskActivityFeedRowToActivityRecord({ ...baseRow, event_type: 'status_changed', old_value: null, new_value: null });
    expect(record.details).toBe('Status changed from — to —');
  });

  it('falls back to an empty string for user_id when actor_id is null', () => {
    const record = mapTeamTaskActivityFeedRowToActivityRecord({ ...baseRow, actor_id: null });
    expect(record.user_id).toBe('');
  });
});
