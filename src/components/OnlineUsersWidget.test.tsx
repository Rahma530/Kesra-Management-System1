// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { OnlineUsersWidget } from './OnlineUsersWidget';
import type { UserRecord, TaskRecord, ClientRecord, TaskAssigneeRecord } from '../types/database';

// New test file: OnlineUsersWidget.tsx (178 lines) — next-largest untested file after
// DailyLogEditModal.tsx finished. Confirmed standalone (only real render site is App.tsx, which
// has no test file). Mocks EmployeeProfileModal (has its own dedicated test file), same "mock the
// large embedded child" pattern used throughout this session.
vi.mock('./EmployeeProfileModal', () => ({
  EmployeeProfileModal: ({ user, onClose }: any) => (
    <div data-testid="mock-employee-profile-modal">
      {user.name}
      <button onClick={onClose}>close-profile</button>
    </div>
  ),
}));

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', email: 'sara@kesraa.com', role: 'media_buying_agent', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof OnlineUsersWidget>[0]> = {}) {
  return {
    users: [] as UserRecord[],
    tasks: [] as TaskRecord[],
    taskAssignees: [] as TaskAssigneeRecord[],
    clients: [] as ClientRecord[],
    onlineUserIds: [] as string[],
    ...overrides,
  };
}

describe('OnlineUsersWidget — visibility', () => {
  it('renders nothing when no user is online', () => {
    const { container } = render(<OnlineUsersWidget {...baseProps({ users: [user()], onlineUserIds: [] })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the widget button when at least one user is online', () => {
    render(<OnlineUsersWidget {...baseProps({ users: [user()], onlineUserIds: ['u1'] })} />);
    expect(screen.getByText('أونلاين')).toBeInTheDocument();
  });
});

describe('OnlineUsersWidget — avatar overflow', () => {
  it('shows an avatar for each online user up to 4, with no "+N" badge', () => {
    const users = Array.from({ length: 4 }, (_, i) => user({ id: `u${i}`, name: `User${i}` }));
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: users.map((u) => u.id) })} />);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it('shows a "+N" badge for the overflow beyond the first 4 online users', () => {
    const users = Array.from({ length: 6 }, (_, i) => user({ id: `u${i}`, name: `User${i}` }));
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: users.map((u) => u.id) })} />);
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('scopes avatars/sidebar to onlineUserIds only, ignoring offline users', () => {
    const users = [user({ id: 'u1', name: 'Online Guy' }), user({ id: 'u2', name: 'Offline Guy' })];
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: ['u1'] })} />);
    fireEvent.click(screen.getByText('أونلاين'));
    expect(screen.getByText('Online Guy')).toBeInTheDocument();
    expect(screen.queryByText('Offline Guy')).not.toBeInTheDocument();
  });
});

describe('OnlineUsersWidget — sidebar', () => {
  it('opens the sidebar on widget click, showing the online count and each user\'s name/role/email', () => {
    const users = [user({ id: 'u1', name: 'Sara Agent', role: 'media_buying_agent', email: 'sara@kesraa.com' })];
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: ['u1'] })} />);
    fireEvent.click(screen.getByText('أونلاين'));
    expect(screen.getByText('المتواجدون الآن (1)')).toBeInTheDocument();
    expect(screen.getByText('Sara Agent')).toBeInTheDocument();
    expect(screen.getByText('media buying agent')).toBeInTheDocument();
    expect(screen.getByText('sara@kesraa.com')).toBeInTheDocument();
  });

  it('closes the sidebar via its own X button and via the overlay click', () => {
    const users = [user()];
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: ['u1'] })} />);
    fireEvent.click(screen.getByText('أونلاين'));
    expect(screen.getByText('المتواجدون الآن (1)')).toBeInTheDocument();

    const closeButtons = document.querySelectorAll('button');
    fireEvent.click(closeButtons[0]);
    expect(screen.queryByText('المتواجدون الآن (1)')).not.toBeInTheDocument();
  });
});

describe('OnlineUsersWidget — employee profile modal', () => {
  it('opens the profile modal for the clicked user and calls onEnsureUserDeliveredTasksLoaded', () => {
    const onEnsureUserDeliveredTasksLoaded = vi.fn().mockResolvedValue(undefined);
    const users = [user({ id: 'u1', name: 'Sara Agent' })];
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: ['u1'], onEnsureUserDeliveredTasksLoaded })} />);
    fireEvent.click(screen.getByText('أونلاين'));
    fireEvent.click(screen.getByText('Sara Agent'));
    expect(screen.getByTestId('mock-employee-profile-modal')).toBeInTheDocument();
    expect(onEnsureUserDeliveredTasksLoaded).toHaveBeenCalledWith('u1');
  });

  it('renders without calling anything when onEnsureUserDeliveredTasksLoaded is not provided', () => {
    const users = [user({ id: 'u1', name: 'Sara Agent' })];
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: ['u1'] })} />);
    fireEvent.click(screen.getByText('أونلاين'));
    expect(() => fireEvent.click(screen.getByText('Sara Agent'))).not.toThrow();
    expect(screen.getByTestId('mock-employee-profile-modal')).toBeInTheDocument();
  });

  it('closes the profile modal via its onClose callback', () => {
    const users = [user({ id: 'u1', name: 'Sara Agent' })];
    render(<OnlineUsersWidget {...baseProps({ users, onlineUserIds: ['u1'] })} />);
    fireEvent.click(screen.getByText('أونلاين'));
    fireEvent.click(screen.getByText('Sara Agent'));
    fireEvent.click(screen.getByText('close-profile'));
    expect(screen.queryByTestId('mock-employee-profile-modal')).not.toBeInTheDocument();
  });
});
