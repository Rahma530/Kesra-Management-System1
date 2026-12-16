// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LiveActivityFeed } from './LiveActivityFeed';
import type { ActivityRecord, UserRecord } from '../types/database';

// New test: LiveActivityFeed.tsx had no test. Covers the Arabic relative-time formatting
// (formatTimeAgo — now/minutes/hours/days), the target_type Arabic label mapping, resolving the
// actor's name from the users list (or the "مستخدم" fallback), and the empty-feed state.

const NOW = new Date('2026-12-16T12:00:00.000Z');

function activity(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: 'a1',
    user_id: 'u1',
    action_type: 'update',
    target_type: 'task',
    target_id: 't1',
    target_name: 'Fix homepage banner',
    details: null,
    created_at: NOW.toISOString(),
    ...overrides,
  } as ActivityRecord;
}

const users: UserRecord[] = [{ id: 'u1', name: 'Sara', role: 'am_agent', auth_id: 'a' } as UserRecord];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('LiveActivityFeed', () => {
  it('shows the empty-feed message when there are no activities', () => {
    render(<LiveActivityFeed activities={[]} users={users} onClose={vi.fn()} />);
    expect(screen.getByText('لا توجد نشاطات حالياً')).toBeInTheDocument();
  });

  it('resolves the actor\'s name from the users list', () => {
    render(<LiveActivityFeed activities={[activity({ user_id: 'u1' })]} users={users} onClose={vi.fn()} />);
    expect(screen.getByText('Sara')).toBeInTheDocument();
  });

  it('falls back to "مستخدم" when the actor is not found in the users list', () => {
    render(<LiveActivityFeed activities={[activity({ user_id: 'unknown' })]} users={users} onClose={vi.fn()} />);
    expect(screen.getByText('مستخدم')).toBeInTheDocument();
  });

  it('maps target_type to its Arabic label: task/client/campaign/other', () => {
    render(
      <LiveActivityFeed
        activities={[
          activity({ id: 'a1', target_type: 'task' }),
          activity({ id: 'a2', target_type: 'client' }),
          activity({ id: 'a3', target_type: 'campaign' }),
          activity({ id: 'a4', target_type: 'file' as never }),
        ]}
        users={users}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('مهمة')).toBeInTheDocument();
    expect(screen.getByText('عميل')).toBeInTheDocument();
    expect(screen.getByText('حملة')).toBeInTheDocument();
    expect(screen.getByText('ملف')).toBeInTheDocument();
  });

  it('shows the activity details line only when present', () => {
    const { rerender } = render(
      <LiveActivityFeed activities={[activity({ details: 'Status changed from todo to in_progress' })]} users={users} onClose={vi.fn()} />
    );
    expect(screen.getByText('Status changed from todo to in_progress')).toBeInTheDocument();

    rerender(<LiveActivityFeed activities={[activity({ details: null })]} users={users} onClose={vi.fn()} />);
    expect(screen.queryByText(/Status changed/)).not.toBeInTheDocument();
  });

  it('formats elapsed time: now / minutes / hours / days', () => {
    render(
      <LiveActivityFeed
        activities={[
          activity({ id: 'a1', created_at: new Date(NOW.getTime() - 30 * 1000).toISOString() }), // 30s ago
          activity({ id: 'a2', created_at: new Date(NOW.getTime() - 10 * 60 * 1000).toISOString() }), // 10 min
          activity({ id: 'a3', created_at: new Date(NOW.getTime() - 3 * 60 * 60 * 1000).toISOString() }), // 3h
          activity({ id: 'a4', created_at: new Date(NOW.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString() }), // 2 days
        ]}
        users={users}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('الآن')).toBeInTheDocument();
    expect(screen.getByText('منذ 10 دقيقة')).toBeInTheDocument();
    expect(screen.getByText('منذ 3 ساعة')).toBeInTheDocument();
    expect(screen.getByText('منذ 2 يوم')).toBeInTheDocument();
  });

  it('calls onClose when the close button is clicked', () => {
    const onClose = vi.fn();
    render(<LiveActivityFeed activities={[]} users={users} onClose={onClose} />);
    fireEvent.click(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
