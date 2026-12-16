// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ClientKanbanCard } from './ClientKanbanCard';
import type { ClientRecord, UserRecord } from '../types/database';

// New test: ClientKanbanCard.tsx had no test. Uses @dnd-kit/core's useDraggable/useDroppable —
// both hooks work with their default (non-Provider) context value when rendered outside a
// DndContext, so no wrapper is needed for these non-drag assertions (clicking, display logic).

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'client-1',
    name: 'Natural Glow',
    industry: 'Beauty',
    am_agent_id: null,
    ...overrides,
  } as ClientRecord;
}

function agent(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'agent-1', name: 'Sara', role: 'am_agent', auth_id: 'a1', ...overrides } as UserRecord;
}

describe('ClientKanbanCard', () => {
  it('shows the client name and industry', () => {
    render(<ClientKanbanCard client={client()} canDrag={false} onOpenDashboard={vi.fn()} />);
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
    expect(screen.getByText('Beauty')).toBeInTheDocument();
  });

  it('omits the industry row when the client has none', () => {
    render(<ClientKanbanCard client={client({ industry: null })} canDrag={false} onOpenDashboard={vi.fn()} />);
    expect(screen.queryByText('Beauty')).not.toBeInTheDocument();
  });

  it('shows the assigned agent\'s name, or "Unassigned" when there is none', () => {
    const { rerender } = render(
      <ClientKanbanCard client={client()} assignedAgent={agent()} canDrag={false} onOpenDashboard={vi.fn()} />
    );
    expect(screen.getByText('Sara')).toBeInTheDocument();

    rerender(<ClientKanbanCard client={client()} canDrag={false} onOpenDashboard={vi.fn()} />);
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
  });

  it('calls onOpenDashboard with the client id when clicked', () => {
    const onOpenDashboard = vi.fn();
    render(<ClientKanbanCard client={client({ id: 'client-42' })} canDrag={false} onOpenDashboard={onOpenDashboard} />);
    fireEvent.click(screen.getByText('Natural Glow'));
    expect(onOpenDashboard).toHaveBeenCalledWith('client-42');
  });
});
