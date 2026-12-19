// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { TaskPriority, TaskRecord, TaskStatus, UserRecord } from '../types/database';
import { SubtaskList } from './SubtaskList';

type ListProps = ComponentProps<typeof SubtaskList>;
const assignee: UserRecord = { id: 'user-1', name: 'Sara', role: 'executive', auth_id: 'sara-auth' };

function task(id: string, title: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    title,
    client_id: 'client-1',
    description: '',
    created_by: assignee.id,
    status: 'todo',
    priority: 'medium',
    due_date: '',
    ...overrides,
  };
}

const parent = task('parent', 'Parent task');
const child = task('child', 'Draft brief', { parent_task_id: parent.id });
const grandchild = task('grandchild', 'Collect assets', { parent_task_id: child.id });

function renderList(allTasks: TaskRecord[], overrides: Partial<ListProps> = {}) {
  const onAddSubtask = vi.fn<ListProps['onAddSubtask']>();
  const onEditSubtask = vi.fn<ListProps['onEditSubtask']>();
  const view = render(
    <SubtaskList
      parentTask={parent}
      allTasks={allTasks}
      users={[assignee]}
      level={2}
      onAddSubtask={onAddSubtask}
      onEditSubtask={onEditSubtask}
      {...overrides}
    />,
  );
  return { ...view, onAddSubtask, onEditSubtask };
}

function row(title: string) {
  const titleGroup = screen.getByText(title, { exact: true }).parentElement!;
  return within(titleGroup.parentElement!);
}

describe('SubtaskList', () => {
  it('renders nothing when the parent has no direct children', () => {
    const { container } = renderList([parent, grandchild, task('unrelated', 'Unrelated task')]);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders only the selected parent’s subtree and stops at level three', () => {
    const sibling = task('sibling', 'Review brief', { parent_task_id: parent.id });
    const unrelated = task('unrelated', 'Unrelated task', { parent_task_id: 'other-parent' });
    const deeper = task('level-four', 'Too deeply nested', { parent_task_id: grandchild.id });
    renderList([parent, sibling, unrelated, grandchild, child, deeper]);

    expect(screen.getByText(child.title)).toBeInTheDocument();
    expect(screen.getByText(sibling.title)).toBeInTheDocument();
    expect(screen.getByText(grandchild.title)).toBeInTheDocument();
    expect(screen.queryByText(parent.title)).not.toBeInTheDocument();
    expect(screen.queryByText(unrelated.title)).not.toBeInTheDocument();
    expect(screen.queryByText(deeper.title)).not.toBeInTheDocument();
    expect(row(grandchild.title).queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
  });

  it.each<[TaskStatus, string, TaskPriority, string]>([
    ['todo', 'To Do', 'medium', 'Medium'],
    ['in_progress', 'In Progress', 'low', 'Low'],
    ['edit', 'Edit', 'high', 'High'],
    ['completed', 'Completed', 'urgent', 'Urgent'],
    ['blocked', 'Blocked', 'medium', 'Medium'],
    ['closed', 'Closed', 'medium', 'Medium'],
  ])('shows the badge labels for status %s and its fixture priority', (status, statusLabel, priority, priorityLabel) => {
    renderList([{ ...child, status, priority }]);

    const subtask = row(child.title);
    expect(subtask.getByText(statusLabel)).toBeInTheDocument();
    expect(subtask.getByText(priorityLabel)).toBeInTheDocument();
  });

  it('shows the assignee initial, due date, and distinct fallbacks for missing and unassigned employees', () => {
    const assigned = { ...child, assigned_to: assignee.id, due_date: '2026-12-21' };
    const missing = task('missing', 'Task with missing assignee', { parent_task_id: parent.id, assigned_to: 'deleted-user' });
    const unassigned = task('unassigned', 'Task without assignee', { parent_task_id: parent.id, assigned_to: null });
    renderList([assigned, missing, unassigned]);

    const assignedRow = row(assigned.title);
    expect(within(assignedRow.getByTitle(assignee.name)).getByText('S')).toBeInTheDocument();
    expect(assignedRow.getByText('2026-12-21')).toBeInTheDocument();
    expect(row(missing.title).getByText('Unknown employee')).toBeInTheDocument();
    expect(row(unassigned.title).getByText('Unassigned')).toBeInTheDocument();
  });

  it('passes the selected task to edit at both depths and to add only at level two', () => {
    const { onAddSubtask, onEditSubtask } = renderList([child, grandchild]);

    fireEvent.click(row(child.title).getByRole('button', { name: 'Add subtask' }));
    fireEvent.click(row(child.title).getByRole('button', { name: 'Edit' }));
    fireEvent.click(row(grandchild.title).getByRole('button', { name: 'Edit' }));

    expect(onAddSubtask).toHaveBeenCalledExactlyOnceWith(child);
    expect(onEditSubtask.mock.calls).toEqual([[child], [grandchild]]);
  });

  it('shows subtasks at both depths in read-only mode and hides all editing actions', () => {
    renderList([child, grandchild], { readOnly: true });

    expect(screen.getByText(child.title)).toBeInTheDocument();
    expect(screen.getByText(grandchild.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
  });
});
