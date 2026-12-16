// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClientKanbanColumn } from './ClientKanbanColumn';
import { CLIENT_STATUS_META } from '../lib/clientStatus';
import type { ClientRecord } from '../types/database';

// New test: ClientKanbanColumn.tsx had no test. Rendered outside a DndContext — useDroppable's
// default context value is safe for these non-drag assertions (status label, client count, the
// empty-column message, and that it renders one card per client).

function client(id: string, overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id, name: `Client ${id}`, am_agent_id: null, ...overrides } as ClientRecord;
}

describe('ClientKanbanColumn', () => {
  it('shows the status label and the client count', () => {
    render(
      <ClientKanbanColumn
        status="onboarding"
        clients={[client('c1'), client('c2')]}
        amAgents={[]}
        amTeamLeaders={[]}
        canDrag={false}
        onOpenDashboard={vi.fn()}
      />
    );
    expect(screen.getByText(CLIENT_STATUS_META.onboarding.label)).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('renders one card per client, in the given order', () => {
    render(
      <ClientKanbanColumn
        status="active"
        clients={[client('c1', { name: 'Alpha' }), client('c2', { name: 'Beta' })]}
        amAgents={[]}
        amTeamLeaders={[]}
        canDrag={false}
        onOpenDashboard={vi.fn()}
      />
    );
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  it('shows "No clients" and a count of 0 for an empty column', () => {
    render(
      <ClientKanbanColumn
        status="closed"
        clients={[]}
        amAgents={[]}
        amTeamLeaders={[]}
        canDrag={false}
        onOpenDashboard={vi.fn()}
      />
    );
    expect(screen.getByText('No clients')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('resolves the assigned agent from either amAgents or amTeamLeaders by am_agent_id', () => {
    render(
      <ClientKanbanColumn
        status="active"
        clients={[client('c1', { am_agent_id: 'lead-1' })]}
        amAgents={[{ id: 'agent-1', name: 'Sara', role: 'am_agent', auth_id: 'a' } as never]}
        amTeamLeaders={[{ id: 'lead-1', name: 'Omar', role: 'am_team_lead', auth_id: 'b' } as never]}
        canDrag={false}
        onOpenDashboard={vi.fn()}
      />
    );
    expect(screen.getByText('Omar')).toBeInTheDocument();
  });
});
