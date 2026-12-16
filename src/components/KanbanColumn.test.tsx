// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { KanbanColumn } from './KanbanColumn';
import type { KanbanColumnMeta } from './KanbanTaskCard';
import type { TaskRecord, ClientRecord, UserRecord, TaskAssigneeRecord, PlatformRecord, TaskPlatformLinkRecord } from '../types/database';

// New test: KanbanColumn.tsx had no test. It mounts the real (draggable) KanbanTaskCard, so this
// also exercises useDraggable/useDroppable rendered outside a DndContext, same as
// ClientKanbanColumn.test.tsx established as safe for non-drag assertions. Covers the column
// header (count badge, empty state), the per-task data resolution it does before handing props
// to each card (assignee names via resolveOrderedTaskAssigneeIds, creator name, platform names,
// subtask counts), and the bulk-selection "select all in column" checkbox.

const columns: KanbanColumnMeta[] = [{ id: 'todo', label: 'To Do', color: '#fff', badgeBg: '#000' }];
const column = columns[0];

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    client_id: 'c1',
    title: 'Design new landing page',
    description: '',
    created_by: 'u1',
    status: 'todo',
    due_date: '2026-12-20',
    priority: 'medium',
    ...overrides,
  } as TaskRecord;
}

const client: ClientRecord = { id: 'c1', name: 'Natural Glow', industry: 'Beauty' } as ClientRecord;
const agent: UserRecord = { id: 'u1', name: 'Sara Ahmed', role: 'am_agent', auth_id: 'a1' } as UserRecord;

function baseProps(overrides: Partial<ComponentProps<typeof KanbanColumn>> = {}) {
  return {
    column,
    columns,
    tasks: [] as TaskRecord[],
    allTasks: [] as TaskRecord[],
    clients: [client],
    users: [agent],
    taskAssignees: [] as TaskAssigneeRecord[],
    platforms: [] as PlatformRecord[],
    taskPlatformLinks: [] as TaskPlatformLinkRecord[],
    isOverdue: () => false,
    isDueSoon: () => false,
    onOpenDetails: vi.fn(),
    onEditTask: vi.fn(),
    onMoveStatus: vi.fn(),
    canUseBulkActions: false,
    selectedTaskIds: new Set<string>(),
    onToggleTaskSelection: vi.fn(),
    onToggleColumnSelection: vi.fn(),
    ...overrides,
  };
}

describe('KanbanColumn', () => {
  it('shows the column label and task count badge', () => {
    render(<KanbanColumn {...baseProps({ tasks: [task(), task({ id: 't2' })] })} />);
    expect(screen.getByText('To Do')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows the empty-column message when there are no tasks', () => {
    render(<KanbanColumn {...baseProps({ tasks: [] })} />);
    expect(screen.getByText('No tasks in this stage')).toBeInTheDocument();
  });

  it('resolves the assignee name from the users directory via taskAssignees', () => {
    render(
      <KanbanColumn
        {...baseProps({
          tasks: [task({ id: 't1' })],
          taskAssignees: [{ task_id: 't1', user_id: 'u1', created_at: '2026-12-01T00:00:00Z' } as TaskAssigneeRecord],
        })}
      />
    );
    expect(screen.getByText('Sara')).toBeInTheDocument();
  });

  it('falls back to the legacy assigned_to field when there are no taskAssignees rows', () => {
    render(<KanbanColumn {...baseProps({ tasks: [task({ id: 't1', assigned_to: 'u1' })] })} />);
    expect(screen.getByText('Sara')).toBeInTheDocument();
  });

  it('resolves the creator name, falling back to "Unknown" for an unresolvable created_by', () => {
    render(
      <KanbanColumn
        {...baseProps({
          tasks: [task({ created_by: 'ghost-id', created_at: '2026-12-05T00:00:00Z' })],
        })}
      />
    );
    expect(screen.getByText(/Unknown/)).toBeInTheDocument();
  });

  it('resolves platform chips through taskPlatformLinks', () => {
    render(
      <KanbanColumn
        {...baseProps({
          tasks: [task({ id: 't1' })],
          platforms: [{ id: 'p1', name: 'Instagram' } as PlatformRecord],
          taskPlatformLinks: [{ task_id: 't1', platform_id: 'p1' } as TaskPlatformLinkRecord],
        })}
      />
    );
    expect(screen.getByText('Instagram')).toBeInTheDocument();
  });

  it('counts completed subtasks against the full allTasks list, not just this column\'s tasks', () => {
    render(
      <KanbanColumn
        {...baseProps({
          tasks: [task({ id: 'parent' })],
          allTasks: [
            task({ id: 'parent' }),
            task({ id: 'sub1', parent_task_id: 'parent', status: 'completed' }),
            task({ id: 'sub2', parent_task_id: 'parent', status: 'todo' }),
          ],
        })}
      />
    );
    expect(screen.getByText('Subtasks: 1/2')).toBeInTheDocument();
  });

  it('shows the "select all" checkbox only when bulk actions are enabled and the column has tasks', () => {
    const { rerender } = render(<KanbanColumn {...baseProps({ tasks: [task()], canUseBulkActions: false })} />);
    expect(screen.queryByLabelText('Select all tasks in To Do')).not.toBeInTheDocument();

    rerender(<KanbanColumn {...baseProps({ tasks: [task()], canUseBulkActions: true })} />);
    expect(screen.getByLabelText('Select all tasks in To Do')).toBeInTheDocument();

    rerender(<KanbanColumn {...baseProps({ tasks: [], canUseBulkActions: true })} />);
    expect(screen.queryByLabelText('Select all tasks in To Do')).not.toBeInTheDocument();
  });

  it('calls onToggleColumnSelection with every task id in the column when "select all" is toggled on', () => {
    const onToggleColumnSelection = vi.fn();
    render(
      <KanbanColumn
        {...baseProps({
          tasks: [task({ id: 't1' }), task({ id: 't2' })],
          canUseBulkActions: true,
          onToggleColumnSelection,
        })}
      />
    );
    fireEvent.click(screen.getByLabelText('Select all tasks in To Do'));
    expect(onToggleColumnSelection).toHaveBeenCalledWith(['t1', 't2'], true);
  });

  it('shows the "select all" checkbox as checked once every task in the column is selected', () => {
    render(
      <KanbanColumn
        {...baseProps({
          tasks: [task({ id: 't1' }), task({ id: 't2' })],
          canUseBulkActions: true,
          selectedTaskIds: new Set(['t1', 't2']),
        })}
      />
    );
    expect(screen.getByLabelText('Select all tasks in To Do')).toBeChecked();
  });

  it('renders optional headerExtra content when provided', () => {
    render(<KanbanColumn {...baseProps({ headerExtra: <div>Date range picker</div> })} />);
    expect(screen.getByText('Date range picker')).toBeInTheDocument();
  });
});
