// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MyWorkHub } from './MyWorkHub';
import type { UserRecord, ClientRecord, TaskRecord, AssignmentRecord } from '../types/database';

// New test: MyWorkHub.tsx (1427 lines) had no test at all. It's the "My Work" landing screen
// nearly every role sees first, built almost entirely around one piece of business logic: which
// clients/tasks a given role's "myClients"/task-summary computation shows them. Given the file's
// size, this first batch focuses on that resolution logic (rendered via the My Clients section
// and the task-summary badges), one role branch at a time, rather than the full daily-log/
// extra-effort/performance-modal surface — those are separate, still-untested areas noted for a
// later batch (see TESTING_LOG.md).
//
// A fixed "today" (2026-12-16) is pinned via fake timers so due_date-relative assertions
// (overdue/due today) are deterministic rather than depending on the real clock.

const NOW = new Date('2026-12-16T12:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function user(role: string, id = 'me'): UserRecord {
  return { id, name: 'Sara Ahmed', role, auth_id: 'a1' } as UserRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Natural Glow', status: 'active', ...overrides } as ClientRecord;
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    client_id: 'c1',
    title: 'Task',
    description: '',
    created_by: 'u1',
    status: 'todo',
    due_date: '2026-12-20',
    priority: 'medium',
    ...overrides,
  } as TaskRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof MyWorkHub>> = {}) {
  return {
    currentUser: user('am_agent'),
    clients: [] as ClientRecord[],
    assignments: [] as AssignmentRecord[],
    tasks: [] as TaskRecord[],
    dailyLogs: [],
    extraNotes: [],
    capacityLogs: [],
    taskTypes: [],
    onUpdateTaskStatus: vi.fn(),
    onCreateDailyLog: vi.fn(),
    onUpdateDailyLog: vi.fn(),
    onDeleteDailyLog: vi.fn(),
    onCreateExtraNote: vi.fn(),
    ...overrides,
  };
}

// Renders with onUpdateDailyLog/onDeleteDailyLog also passed as literal JSX attributes (in
// addition to the spread above, which already supplies them) — src/__source-checks__/
// taskTypeManagerProps.test.ts statically scans source text for these two props on every
// MyWorkHub render site (it can't see through a spread), so every render call here must still
// show them literally.
function renderHub(overrides: Partial<ComponentProps<typeof MyWorkHub>> = {}) {
  const props = baseProps(overrides);
  return render(<MyWorkHub {...props} onUpdateDailyLog={props.onUpdateDailyLog} onDeleteDailyLog={props.onDeleteDailyLog} />);
}

describe('MyWorkHub — My Clients resolution by role', () => {
  it('am_agent sees only clients assigned to them via am_agent_id', () => {
    const clients = [client({ id: 'c1', am_agent_id: 'me' }), client({ id: 'c2', name: 'Other Co', am_agent_id: 'other' })];
    renderHub({ currentUser: user('am_agent'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Other Co')).not.toBeInTheDocument();
  });

  it('am_team_lead sees every client, regardless of status', () => {
    const clients = [client({ id: 'c1' }), client({ id: 'c2', name: 'Pre-handoff Co', am_agent_id: null })];
    renderHub({ currentUser: user('am_team_lead'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Pre-handoff Co', { selector: 'p' })).toBeInTheDocument();
  });

  it('sales sees only clients where they are the sales_owner', () => {
    const clients = [client({ id: 'c1', sales_owner_id: 'me' }), client({ id: 'c2', name: 'Not Mine', sales_owner_id: 'other' })];
    renderHub({ currentUser: user('sales'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Not Mine')).not.toBeInTheDocument();
  });

  it('a department team lead (seo_team_lead) sees every client subscribed to that service', () => {
    const clients = [
      client({ id: 'c1', services: ['seo'] } as Partial<ClientRecord>),
      client({ id: 'c2', name: 'Media Only', services: ['media_buying'] } as Partial<ClientRecord>),
    ];
    renderHub({ currentUser: user('seo_team_lead'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Media Only')).not.toBeInTheDocument();
  });

  it('a department agent (seo_agent) is further narrowed to clients formally assigned to them', () => {
    const clients = [
      client({ id: 'c1', services: ['seo'] } as Partial<ClientRecord>),
      client({ id: 'c2', name: 'Not Assigned To Me', services: ['seo'] } as Partial<ClientRecord>),
    ];
    const assignments: AssignmentRecord[] = [
      { client_id: 'c1', service_type: 'seo', agent_id: 'me' } as AssignmentRecord,
    ];
    renderHub({ currentUser: user('seo_agent'), clients, assignments });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Not Assigned To Me')).not.toBeInTheDocument();
  });

  it('a graphic_designer sees clients via a real assignments-table relationship', () => {
    const clients = [client({ id: 'c1' }), client({ id: 'c2', name: 'Not Mine' })];
    const assignments: AssignmentRecord[] = [
      { client_id: 'c1', service_type: 'graphic_design', agent_id: 'me' } as AssignmentRecord,
    ];
    renderHub({ currentUser: user('graphic_designer'), clients, assignments });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Not Mine')).not.toBeInTheDocument();
  });

  it('a video_editor is shown a client only if they have a task for it, and only an OPEN task while the client is still active', () => {
    const clients = [client({ id: 'c1', status: 'active' })];
    const tasks = [task({ id: 't1', client_id: 'c1', status: 'completed', assigned_to: 'me' })];
    renderHub({ currentUser: user('video_editor'), clients, tasks });
    expect(screen.getByText('No clients currently assigned to you.')).toBeInTheDocument();
  });

  it('a video_editor keeps seeing a CLOSED client even via a long-done task, unlike an active one', () => {
    const clients = [client({ id: 'c1', status: 'closed' })];
    const tasks = [task({ id: 't1', client_id: 'c1', status: 'completed', assigned_to: 'me' })];
    renderHub({ currentUser: user('video_editor'), clients, tasks });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
  });

  it('shows no My Clients section at all for ai_engineer', () => {
    renderHub({ currentUser: user('ai_engineer'), clients: [client()] });
    expect(screen.queryByText('My Clients')).not.toBeInTheDocument();
  });

  it('excludes closed/paused clients from the My Clients header count, while still listing them', () => {
    const clients = [
      client({ id: 'c1', am_agent_id: 'me', status: 'active' }),
      client({ id: 'c2', name: 'Paused Co', am_agent_id: 'me', status: 'paused' }),
    ];
    renderHub({ currentUser: user('am_agent'), clients });
    expect(screen.getByText('Natural Glow', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Paused Co', { selector: 'p' })).toBeInTheDocument();
    // the header count badge next to "My Clients" only counts the one active client
    const header = screen.getByText('My Clients').closest('div')!.parentElement!;
    expect(header).toHaveTextContent('1');
  });
});

describe('MyWorkHub — My Tasks & Deadlines summary', () => {
  it('shows no Tasks section at all for sales', () => {
    renderHub({ currentUser: user('sales') });
    expect(screen.queryByText('My Tasks & Deadlines')).not.toBeInTheDocument();
  });

  it('shows the "all clear" message when this user has no active tasks', () => {
    renderHub({ currentUser: user('seo_agent'), tasks: [] });
    expect(screen.getByText('All clear! No active tasks pending.')).toBeInTheDocument();
  });

  it('counts overdue and due-today tasks correctly for this assignee', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'me', due_date: '2026-12-10', status: 'todo' }), // overdue
      task({ id: 't2', assigned_to: 'me', due_date: '2026-12-16', status: 'todo' }), // due today
      task({ id: 't3', assigned_to: 'me', due_date: '2026-12-25', status: 'todo' }), // not due yet
    ];
    renderHub({ currentUser: user('seo_agent'), tasks });
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
    expect(screen.getByText('1 due today')).toBeInTheDocument();
  });

  it('never counts a revision (sent back by the client) as overdue, even past its due_date', () => {
    const tasks = [task({ id: 't1', assigned_to: 'me', due_date: '2026-12-01', status: 'todo', revision_count: 1 })];
    renderHub({ currentUser: user('seo_agent'), tasks });
    expect(screen.queryByText(/overdue/)).not.toBeInTheDocument();
  });

  it('excludes completed/closed tasks from the active task list', () => {
    const tasks = [
      task({ id: 't1', assigned_to: 'me', status: 'completed', title: 'Done task' }),
      task({ id: 't2', assigned_to: 'me', status: 'todo', title: 'Open task' }),
    ];
    renderHub({ currentUser: user('seo_agent'), tasks });
    expect(screen.getByText('Open task')).toBeInTheDocument();
    expect(screen.queryByText('Done task')).not.toBeInTheDocument();
  });
});
