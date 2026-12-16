// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NotificationBell } from './NotificationBell';
import type { NotificationRecord, UserRecord } from '../types/database';

// New test: NotificationBell.tsx had no test despite being one of the most-used pieces of UI in
// the app (rendered in the header for every role, every session). jsdom has no real AudioContext,
// so a minimal fake is stubbed onto window/globalThis before each test — enough for the "new
// notification arrived" sound-trigger code path to run without throwing, without asserting on
// actual audio output (which is out of scope for a unit test).

class FakeAudioContext {
  state: 'suspended' | 'running' = 'suspended';
  currentTime = 0;
  createOscillator() {
    return { type: '', frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  }
  createGain() {
    return { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  get destination() {
    return {};
  }
}

function notification(overrides: Partial<NotificationRecord> = {}): NotificationRecord {
  return {
    id: 'n1',
    user_id: 'u1',
    title: 'New task assigned',
    message: 'You were assigned "Fix homepage banner"',
    sender_id: 'sender-1',
    is_read: false,
    type: 'task_assigned',
    link_url: null,
    created_at: '2026-12-16T10:00:00.000Z',
    ...overrides,
  };
}

const users: UserRecord[] = [{ id: 'sender-1', name: 'Omar', role: 'am_team_lead', auth_id: 'a' } as UserRecord];

beforeEach(() => {
  (window as unknown as { AudioContext: typeof FakeAudioContext }).AudioContext = FakeAudioContext;
});

afterEach(() => {
  delete (window as unknown as { AudioContext?: unknown }).AudioContext;
});

describe('NotificationBell', () => {
  it('shows the unread count badge, capped at "9+"', () => {
    const { rerender } = render(
      <NotificationBell notifications={[notification({ is_read: false })]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />
    );
    expect(screen.getByText('1')).toBeInTheDocument();

    const manyUnread = Array.from({ length: 12 }, (_, i) => notification({ id: `n${i}`, is_read: false }));
    rerender(<NotificationBell notifications={manyUnread} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />);
    expect(screen.getByText('9+')).toBeInTheDocument();
  });

  it('shows no badge when there are no unread notifications', () => {
    render(<NotificationBell notifications={[notification({ is_read: true })]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />);
    expect(screen.queryByText('1')).not.toBeInTheDocument();
  });

  it('opens the dropdown on click and shows only unread notifications', () => {
    render(
      <NotificationBell
        notifications={[notification({ id: 'n1', is_read: false, title: 'Unread one' }), notification({ id: 'n2', is_read: true, title: 'Read one' })]}
        users={users}
        onMarkAsRead={vi.fn()}
        onMarkAllAsRead={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTitle('الإشعارات'));
    expect(screen.getByText('Unread one')).toBeInTheDocument();
    expect(screen.queryByText('Read one')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no unread notifications to display', () => {
    render(<NotificationBell notifications={[]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />);
    fireEvent.click(screen.getByTitle('الإشعارات'));
    expect(screen.getByText('لا توجد إشعارات حالياً')).toBeInTheDocument();
  });

  it('resolves the sender\'s name and Arabic role title, or "نظام الإدارة" for a system notification', () => {
    const { rerender } = render(
      <NotificationBell notifications={[notification({ sender_id: 'sender-1' })]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />
    );
    fireEvent.click(screen.getByTitle('الإشعارات'));
    expect(screen.getByText('Omar')).toBeInTheDocument();

    rerender(<NotificationBell notifications={[notification({ sender_id: null })]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />);
    expect(screen.getByText('نظام الإدارة')).toBeInTheDocument();
  });

  it('calls onMarkAsRead and onNotificationClick when a notification is clicked', () => {
    const onMarkAsRead = vi.fn();
    const onNotificationClick = vi.fn();
    const n = notification();
    render(
      <NotificationBell notifications={[n]} users={users} onMarkAsRead={onMarkAsRead} onMarkAllAsRead={vi.fn()} onNotificationClick={onNotificationClick} />
    );
    fireEvent.click(screen.getByTitle('الإشعارات'));
    fireEvent.click(screen.getByText(n.title));
    expect(onMarkAsRead).toHaveBeenCalledWith('n1');
    expect(onNotificationClick).toHaveBeenCalledWith(n);
  });

  it('calls onMarkAllAsRead when "مسح الإشعارات" is clicked, and hides that button when there is nothing unread', () => {
    const onMarkAllAsRead = vi.fn();
    const { rerender } = render(
      <NotificationBell notifications={[notification()]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={onMarkAllAsRead} />
    );
    fireEvent.click(screen.getByTitle('الإشعارات'));
    fireEvent.click(screen.getByText('مسح الإشعارات'));
    expect(onMarkAllAsRead).toHaveBeenCalledTimes(1);

    rerender(<NotificationBell notifications={[]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={onMarkAllAsRead} />);
    expect(screen.queryByText('مسح الإشعارات')).not.toBeInTheDocument();
  });

  it('closes the dropdown when clicking outside it', () => {
    render(
      <div>
        <div data-testid="outside">Outside</div>
        <NotificationBell notifications={[notification()]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />
      </div>
    );
    fireEvent.click(screen.getByTitle('الإشعارات'));
    expect(screen.getByText(notification().title)).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(screen.queryByText(notification().title)).not.toBeInTheDocument();
  });

  it('does not throw when a new unread notification arrives (triggers the ring/sound effect)', async () => {
    const { rerender } = render(<NotificationBell notifications={[]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />);
    rerender(<NotificationBell notifications={[notification()]} users={users} onMarkAsRead={vi.fn()} onMarkAllAsRead={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument());
  });
});
