// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RolePortalHeader } from './RolePortalHeader';
import type { UserRecord, TaskRecord, ClientRecord } from '../types/database';

// New test: RolePortalHeader.tsx had no test. It's the portal header shown at the top of every
// role's dashboard, every session — its content branches entirely on currentUser.role, so we
// test each role group's own KPI tiles separately.

function user(role: string, id = 'me'): UserRecord {
  return { id, name: 'Sara', role, auth_id: 'a1' } as UserRecord;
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

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Client', status: 'active', ...overrides } as ClientRecord;
}

describe('RolePortalHeader', () => {
  it('shows the role\'s English portal title', () => {
    render(<RolePortalHeader currentUser={user('sales')} tasks={[]} clients={[]} />);
    expect(screen.getByText('Sales Portal')).toBeInTheDocument();
  });

  it('shows the sales-only "Sales Clients" tile counting clients owned by this user', () => {
    render(
      <RolePortalHeader
        currentUser={user('sales')}
        tasks={[]}
        clients={[client({ id: 'c1', sales_owner_id: 'me' }), client({ id: 'c2', sales_owner_id: 'other' })]}
      />
    );
    expect(screen.getByText('1 Clients')).toBeInTheDocument();
  });

  it('shows agency-wide onboarding/total counts for an am_team_lead, but personal counts for an am_agent', () => {
    const clients = [
      client({ id: 'c1', am_agent_id: 'me', status: 'onboarding' }),
      client({ id: 'c2', am_agent_id: 'other', status: 'onboarding' }),
      client({ id: 'c3', am_agent_id: 'me', status: 'active' }),
    ];

    const { rerender } = render(<RolePortalHeader currentUser={user('am_team_lead')} tasks={[]} clients={clients} />);
    // team lead sees the agency-wide onboarding count (2) and total accounts (3)
    expect(screen.getByText('2 Clients')).toBeInTheDocument();
    expect(screen.getByText('3 Clients')).toBeInTheDocument();

    rerender(<RolePortalHeader currentUser={user('am_agent')} tasks={[]} clients={clients} />);
    // agent sees only their own onboarding (1) and own total (2)
    expect(screen.getByText('1 Clients')).toBeInTheDocument();
    expect(screen.getByText('2 Clients')).toBeInTheDocument();
  });

  it('shows agency-wide active-client and total-task counts for executive/head_of_technical', () => {
    render(
      <RolePortalHeader
        currentUser={user('executive')}
        tasks={[task({ id: 't1' }), task({ id: 't2' })]}
        clients={[client({ id: 'c1', status: 'active' }), client({ id: 'c2', status: 'paused' })]}
      />
    );
    expect(screen.getByText('1 Clients')).toBeInTheDocument();
    expect(screen.getByText('2 Tasks')).toBeInTheDocument();
  });

  it('counts "renewal" status clients as active too, for the executive tile', () => {
    render(
      <RolePortalHeader
        currentUser={user('head_of_technical')}
        tasks={[]}
        clients={[client({ id: 'c1', status: 'active' }), client({ id: 'c2', status: 'renewal' })]}
      />
    );
    expect(screen.getByText('2 Clients')).toBeInTheDocument();
  });

  it('shows this user\'s own active-task count for an operational role, excluding done tasks', () => {
    render(
      <RolePortalHeader
        currentUser={user('seo_agent')}
        tasks={[
          task({ id: 't1', assigned_to: 'me', status: 'todo' }),
          task({ id: 't2', assigned_to: 'me', status: 'completed' }),
          task({ id: 't3', assigned_to: 'other', status: 'todo' }),
        ]}
        clients={[]}
      />
    );
    expect(screen.getByText('1 Tasks')).toBeInTheDocument();
  });

  it('shows the Blocked Tasks tile only when this user has blocked tasks', () => {
    const { rerender } = render(
      <RolePortalHeader currentUser={user('media_buying_agent')} tasks={[task({ assigned_to: 'me', status: 'todo' })]} clients={[]} />
    );
    expect(screen.queryByText(/Blocked/)).not.toBeInTheDocument();

    rerender(
      <RolePortalHeader
        currentUser={user('media_buying_agent')}
        tasks={[task({ id: 't1', assigned_to: 'me', status: 'blocked' })]}
        clients={[]}
      />
    );
    expect(screen.getByText('1 Blocked')).toBeInTheDocument();
  });

  it('falls back to the executive role when currentUser has no role', () => {
    render(<RolePortalHeader currentUser={{ id: 'me' } as UserRecord} tasks={[]} clients={[]} />);
    expect(screen.getByText('Executive Portal')).toBeInTheDocument();
  });
});
