// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskHistoryTab } from './TaskHistoryTab';
import type { ActivityRecord, TaskAssigneeLogRecord, TaskEventRecord, UserRecord } from '../types/database';

// New test file: TaskHistoryTab.tsx (283 lines) — next-largest untested file after
// ClientKpiOverview.tsx finished. Standalone (mocked as a no-op child in
// CrossTeamTaskBoard.test.tsx). Pure props-driven (events/legacy history arrays + callbacks, no
// supabase calls of its own) — no mocking needed.

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', ...overrides } as UserRecord;
}

function event(overrides: Partial<TaskEventRecord> = {}): TaskEventRecord {
  return {
    id: 'e1',
    event_type: 'created',
    actor_id: 'u1',
    old_value: null,
    new_value: null,
    created_at: '2026-06-01T10:00:00Z',
    ...overrides,
  } as TaskEventRecord;
}

function baseProps(overrides: Partial<Parameters<typeof TaskHistoryTab>[0]> = {}) {
  return {
    events: [],
    users: [],
    getStatusLabel: (s: string) => `Status:${s}`,
    getPriorityLabel: (p: string) => `Priority:${p}`,
    isLoading: false,
    error: null,
    onRetry: vi.fn(),
    legacyActivities: [],
    legacyAssigneeLog: [],
    isLoadingLegacyHistory: false,
    legacyHistoryError: null,
    onRetryLegacyHistory: vi.fn(),
    ...overrides,
  };
}

describe('TaskHistoryTab — main section states', () => {
  it('shows a loading message while isLoading is true', () => {
    render(<TaskHistoryTab {...baseProps({ isLoading: true })} />);
    expect(screen.getByText('جارٍ تحميل السجل...')).toBeInTheDocument();
  });

  it('shows an error with a retry button, which calls onRetry', () => {
    const onRetry = vi.fn();
    render(<TaskHistoryTab {...baseProps({ error: 'Failed to load', onRetry })} />);
    expect(screen.getByText('Failed to load')).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('إعادة المحاولة')[0]);
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows the empty-history message when there are no events', () => {
    render(<TaskHistoryTab {...baseProps({ events: [] })} />);
    expect(screen.getByText('لا يوجد سجل بعد')).toBeInTheDocument();
  });

  it('the main section\'s error/empty/loading state never hides the legacy section below it', () => {
    render(<TaskHistoryTab {...baseProps({ error: 'Failed', legacyActivities: [{ id: 'a1', user_id: 'u1', action_type: 'create', details: null, created_at: '2026-01-01T00:00:00Z' } as ActivityRecord] })} />);
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('Task created')).toBeInTheDocument(); // legacy section still rendered
  });
});

describe('TaskHistoryTab — event descriptions', () => {
  it('describes every event type with the resolved actor name', () => {
    const users = [user({ id: 'u1', name: 'Sara' }), user({ id: 'u2', name: 'Omar' })];
    const events = [
      event({ id: '1', event_type: 'created', actor_id: 'u1' }),
      event({ id: '2', event_type: 'status_changed', actor_id: 'u1', old_value: 'todo', new_value: 'done' }),
      event({ id: '3', event_type: 'priority_changed', actor_id: 'u1', old_value: 'low', new_value: 'high' }),
      event({ id: '4', event_type: 'due_date_changed', actor_id: 'u1', old_value: '2026-01-01', new_value: '2026-02-01' }),
      event({ id: '5', event_type: 'title_changed', actor_id: 'u1', old_value: 'Old Title', new_value: 'New Title' }),
      event({ id: '6', event_type: 'team_changed', actor_id: 'u1', old_value: 'SEO', new_value: 'Social Media' }),
      event({ id: '7', event_type: 'assignee_added', actor_id: 'u1', new_value: 'u2' }),
      event({ id: '8', event_type: 'assignee_removed', actor_id: 'u1', old_value: 'u2' }),
    ];
    render(<TaskHistoryTab {...baseProps({ events, users })} />);
    expect(screen.getByText('أنشأ المهمة')).toBeInTheDocument();
    expect(screen.getByText('غيّر الحالة من Status:todo إلى Status:done')).toBeInTheDocument();
    expect(screen.getByText('غيّر الأولوية من Priority:low إلى Priority:high')).toBeInTheDocument();
    expect(screen.getByText('غيّر تاريخ الاستحقاق من 2026-01-01 إلى 2026-02-01')).toBeInTheDocument();
    expect(screen.getByText('غيّر العنوان من "Old Title" إلى "New Title"')).toBeInTheDocument();
    expect(screen.getByText('غيّر الفريق من SEO إلى Social Media')).toBeInTheDocument();
    expect(screen.getByText('أسند المهمة إلى Omar')).toBeInTheDocument();
    expect(screen.getByText('أزال Omar من الإسناد')).toBeInTheDocument();
    expect(screen.getAllByText('Sara').length).toBeGreaterThan(0); // actor shown for every event
  });

  it('falls back to "System" for an unresolvable actor and "Unknown" for an unresolvable assignee', () => {
    const events = [
      event({ id: '1', event_type: 'created', actor_id: null }),
      event({ id: '2', event_type: 'assignee_added', actor_id: 'ghost', new_value: 'ghost2' }),
    ];
    render(<TaskHistoryTab {...baseProps({ events, users: [] })} />);
    expect(screen.getAllByText('System').length).toBe(2); // both events have unresolvable actors
    expect(screen.getByText('أسند المهمة إلى Unknown')).toBeInTheDocument();
  });

  it('renders an em-dash fallback for missing old/new values and an unrecognized event_type verbatim', () => {
    const events = [
      event({ id: '1', event_type: 'due_date_changed', old_value: null, new_value: null }),
      event({ id: '2', event_type: 'some_future_event' as any }),
    ];
    render(<TaskHistoryTab {...baseProps({ events })} />);
    expect(screen.getByText('غيّر تاريخ الاستحقاق من — إلى —')).toBeInTheDocument();
    expect(screen.getByText('some_future_event')).toBeInTheDocument();
  });

  it('formats created_at in Cairo time via the ar-EG formatter', () => {
    render(<TaskHistoryTab {...baseProps({ events: [event({ created_at: '2026-06-01T10:00:00Z' })] })} />);
    const expected = new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(new Date('2026-06-01T10:00:00Z'));
    expect(screen.getByText(expected)).toBeInTheDocument();
  });
});

describe('TaskHistoryTab — legacy history section', () => {
  it('shows a loading message, an error with retry, and an empty message', () => {
    const onRetryLegacyHistory = vi.fn();
    const { rerender } = render(<TaskHistoryTab {...baseProps({ isLoadingLegacyHistory: true })} />);
    expect(screen.getByText('جارٍ تحميل السجل القديم...')).toBeInTheDocument();

    rerender(<TaskHistoryTab {...baseProps({ legacyHistoryError: 'Legacy failed', onRetryLegacyHistory })} />);
    expect(screen.getByText('Legacy failed')).toBeInTheDocument();
    fireEvent.click(screen.getByText('إعادة المحاولة'));
    expect(onRetryLegacyHistory).toHaveBeenCalled();

    rerender(<TaskHistoryTab {...baseProps()} />);
    expect(screen.getByText('لا يوجد سجل قديم')).toBeInTheDocument();
  });

  it('describes every legacy activities action_type, including the "update" caveat text', () => {
    const legacyActivities: ActivityRecord[] = [
      { id: 'a1', user_id: 'u1', action_type: 'create', details: null, created_at: '2026-01-01T00:00:00Z' } as ActivityRecord,
      { id: 'a2', user_id: 'u1', action_type: 'status_change', details: 'Moved to Review', created_at: '2026-01-02T00:00:00Z' } as ActivityRecord,
      { id: 'a3', user_id: 'u1', action_type: 'update', details: null, created_at: '2026-01-03T00:00:00Z' } as ActivityRecord,
      { id: 'a4', user_id: 'u1', action_type: 'complete', details: null, created_at: '2026-01-04T00:00:00Z' } as ActivityRecord,
      { id: 'a5', user_id: 'u1', action_type: 'something_else', details: null, created_at: '2026-01-05T00:00:00Z' } as unknown as ActivityRecord,
    ];
    render(<TaskHistoryTab {...baseProps({ legacyActivities })} />);
    expect(screen.getByText('Task created')).toBeInTheDocument();
    expect(screen.getByText('Moved to Review')).toBeInTheDocument();
    expect(screen.getByText('Task details updated (details were not recorded)')).toBeInTheDocument();
    expect(screen.getByText('Task completed')).toBeInTheDocument();
    expect(screen.getByText('something_else')).toBeInTheDocument();
  });

  it('falls back to "Status updated" when status_change has no details', () => {
    render(
      <TaskHistoryTab
        {...baseProps({
          legacyActivities: [{ id: 'a1', user_id: 'u1', action_type: 'status_change', details: null, created_at: '2026-01-01T00:00:00Z' } as ActivityRecord],
        })}
      />
    );
    expect(screen.getByText('Status updated')).toBeInTheDocument();
  });

  it('describes legacy assignee-log rows (added/removed) with resolved assignee names', () => {
    const users = [user({ id: 'u2', name: 'Omar' })];
    const legacyAssigneeLog: TaskAssigneeLogRecord[] = [
      { id: 'l1', actor_id: 'u1', user_id: 'u2', action: 'added', created_at: '2026-01-01T00:00:00Z' } as TaskAssigneeLogRecord,
      { id: 'l2', actor_id: 'u1', user_id: 'u2', action: 'removed', created_at: '2026-01-02T00:00:00Z' } as TaskAssigneeLogRecord,
    ];
    render(<TaskHistoryTab {...baseProps({ users, legacyAssigneeLog })} />);
    expect(screen.getByText('أسند المهمة إلى Omar')).toBeInTheDocument();
    expect(screen.getByText('أزال Omar من الإسناد')).toBeInTheDocument();
  });

  it('merges legacy activities and assignee-log rows into one newest-first timeline', () => {
    const legacyActivities: ActivityRecord[] = [
      { id: 'a1', user_id: 'u1', action_type: 'create', details: null, created_at: '2026-01-01T00:00:00Z' } as ActivityRecord,
    ];
    const legacyAssigneeLog: TaskAssigneeLogRecord[] = [
      { id: 'l1', actor_id: 'u1', user_id: 'u1', action: 'added', created_at: '2026-01-05T00:00:00Z' } as TaskAssigneeLogRecord,
    ];
    render(<TaskHistoryTab {...baseProps({ legacyActivities, legacyAssigneeLog })} />);
    const items = screen.getAllByText(/أسند المهمة إلى|Task created/);
    // newest first: the assignee-log row (2026-01-05) comes before the activity row (2026-01-01)
    expect(items[0]).toHaveTextContent('أسند المهمة إلى');
    expect(items[1]).toHaveTextContent('Task created');
  });
});
