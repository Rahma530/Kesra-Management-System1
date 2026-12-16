// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { KanbanTaskCardContent, KanbanColumnMeta } from './KanbanTaskCard';
import type { TaskRecord, ClientRecord } from '../types/database';

// New test: KanbanTaskCard.tsx had no test, despite being the task board's own card — the
// screen the whole team (every team, not one department) works from all day. We test
// KanbanTaskCardContent directly (the pure presentational body, exported separately for the
// DragOverlay copy) rather than the outer KanbanTaskCard, since it needs no DndContext and
// carries all of the actual display/interaction logic; KanbanColumn.test.tsx covers the real
// draggable KanbanTaskCard mounted in place.

const columns: KanbanColumnMeta[] = [
  { id: 'todo', label: 'To Do', color: '#fff', badgeBg: '#000' },
  { id: 'in_progress', label: 'In Progress', color: '#fff', badgeBg: '#000' },
  { id: 'completed', label: 'Completed', color: '#fff', badgeBg: '#000' },
];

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

const baseProps = {
  client,
  assigneeNames: [] as string[],
  platformNames: [] as string[],
  subtaskDone: 0,
  subtaskTotal: 0,
  overdue: false,
  dueSoon: false,
  columns,
  onOpenDetails: vi.fn(),
  onEditTask: vi.fn(),
  onMoveStatus: vi.fn(),
};

describe('KanbanTaskCardContent', () => {
  it('shows the task number, title, and client name', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ task_number: 42 })} />);
    expect(screen.getByText(/#42/)).toBeInTheDocument();
    expect(screen.getByText('Design new landing page')).toBeInTheDocument();
    expect(screen.getByText('Natural Glow')).toBeInTheDocument();
  });

  it('shows "Unassigned Client" when there is no client', () => {
    render(<KanbanTaskCardContent {...baseProps} client={undefined} task={task()} />);
    expect(screen.getByText('Unassigned Client')).toBeInTheDocument();
  });

  it('calls onOpenDetails with the task when clicked, unless it is the overlay copy', () => {
    const onOpenDetails = vi.fn();
    const { rerender } = render(<KanbanTaskCardContent {...baseProps} onOpenDetails={onOpenDetails} task={task()} />);
    fireEvent.click(screen.getByText('Design new landing page'));
    expect(onOpenDetails).toHaveBeenCalledWith(task());

    onOpenDetails.mockClear();
    rerender(<KanbanTaskCardContent {...baseProps} onOpenDetails={onOpenDetails} task={task()} isOverlay />);
    fireEvent.click(screen.getByText('Design new landing page'));
    expect(onOpenDetails).not.toHaveBeenCalled();
  });

  it('shows the Overdue badge, or the Due Soon badge when not overdue', () => {
    const { rerender } = render(<KanbanTaskCardContent {...baseProps} task={task()} overdue />);
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.queryByText('Due Soon')).not.toBeInTheDocument();

    rerender(<KanbanTaskCardContent {...baseProps} task={task()} overdue={false} dueSoon />);
    expect(screen.getByText('Due Soon')).toBeInTheDocument();
    expect(screen.queryByText('Overdue')).not.toBeInTheDocument();
  });

  it('shows the "Edit copy" badge for an edit-status task', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ status: 'edit' })} />);
    expect(screen.getByText('Edit copy')).toBeInTheDocument();
  });

  it('shows the revision badge with its count when revision_count > 0', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ revision_count: 2 })} />);
    expect(screen.getByText('Revision #2')).toBeInTheDocument();
  });

  it('shows platform chips when there are platform names', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task()} platformNames={['Instagram', 'TikTok']} />);
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByText('TikTok')).toBeInTheDocument();
  });

  it('shows subtask progress only when there are subtasks', () => {
    const { rerender } = render(<KanbanTaskCardContent {...baseProps} task={task()} subtaskTotal={0} />);
    expect(screen.queryByText(/Subtasks:/)).not.toBeInTheDocument();

    rerender(<KanbanTaskCardContent {...baseProps} task={task()} subtaskDone={2} subtaskTotal={5} />);
    expect(screen.getByText('Subtasks: 2/5')).toBeInTheDocument();
  });

  it('shows estimated/actual hours, with "—" for actual when not yet measurable', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ estimated_hours: 8, actual_hours: null })} />);
    expect(screen.getByText('Est: 8h')).toBeInTheDocument();
    expect(screen.getByText('Act: —')).toBeInTheDocument();
  });

  it('shows the first assignee name and a "+N" badge for extra assignees, or "Unassigned"', () => {
    const { rerender } = render(<KanbanTaskCardContent {...baseProps} task={task()} assigneeNames={[]} />);
    expect(screen.getByText('Unassigned')).toBeInTheDocument();

    rerender(<KanbanTaskCardContent {...baseProps} task={task()} assigneeNames={['Sara Ahmed', 'Omar']} />);
    expect(screen.getByText('Sara')).toBeInTheDocument();
    expect(screen.getByText('+1')).toBeInTheDocument();
  });

  it('shows the creator name in the Created footer when resolvable', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ created_at: '2026-12-01T10:00:00Z' })} creatorName="Sara" />);
    expect(screen.getByText(/Created 2026-12-01 by Sara/)).toBeInTheDocument();
  });

  it('shows the Done date once the task has a completed_at', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ completed_at: '2026-12-10T12:00:00Z' })} />);
    expect(screen.getByText(/Done/)).toBeInTheDocument();
  });

  it('hides the stage-arrow footer for the overlay copy, and the checkbox is never shown there', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task()} isOverlay canUseBulkActions />);
    expect(screen.queryByText('Stage:')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('only shows the Previous-stage arrow when not on the first column, and Next when not done', () => {
    render(<KanbanTaskCardContent {...baseProps} task={task({ status: 'todo' })} />);
    expect(screen.queryByTitle('Previous Stage')).not.toBeInTheDocument();
    expect(screen.getByTitle('Next Stage')).toBeInTheDocument();
  });

  it('advances to the next column when the Next-stage arrow is clicked', () => {
    const onMoveStatus = vi.fn();
    render(<KanbanTaskCardContent {...baseProps} task={task({ id: 't9', status: 'todo' })} onMoveStatus={onMoveStatus} />);
    fireEvent.click(screen.getByTitle('Next Stage'));
    expect(onMoveStatus).toHaveBeenCalledWith('t9', 'in_progress');
  });

  it('moves back to the previous column when the Previous-stage arrow is clicked', () => {
    const onMoveStatus = vi.fn();
    render(<KanbanTaskCardContent {...baseProps} task={task({ id: 't9', status: 'in_progress' })} onMoveStatus={onMoveStatus} />);
    fireEvent.click(screen.getByTitle('Previous Stage'));
    expect(onMoveStatus).toHaveBeenCalledWith('t9', 'todo');
  });

  it('calls onEditTask when the edit button is clicked', () => {
    const onEditTask = vi.fn();
    const aTask = task();
    render(<KanbanTaskCardContent {...baseProps} task={aTask} onEditTask={onEditTask} />);
    fireEvent.click(screen.getByTitle('Edit Task'));
    expect(onEditTask).toHaveBeenCalledWith(aTask);
  });

  it('shows and toggles the selection checkbox when bulk actions are enabled', () => {
    const onToggleSelection = vi.fn();
    render(
      <KanbanTaskCardContent
        {...baseProps}
        task={task({ id: 't9' })}
        canUseBulkActions
        onToggleSelection={onToggleSelection}
      />
    );
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onToggleSelection).toHaveBeenCalledWith('t9');
  });
});
