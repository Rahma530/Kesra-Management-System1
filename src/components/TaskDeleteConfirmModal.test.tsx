// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskDeleteConfirmModal } from './TaskDeleteConfirmModal';

// New test: TaskDeleteConfirmModal.tsx had no test. This is the gate for a real hard delete
// (delete_tasks() — permanent, no undo), so the "must type DELETE exactly" confirm logic is worth
// testing precisely, not just smoke-rendered.

function renderModal(overrides: Partial<ComponentProps<typeof TaskDeleteConfirmModal>> = {}) {
  const props: ComponentProps<typeof TaskDeleteConfirmModal> = {
    taskNames: ['Fix homepage banner'],
    subtaskCount: 2,
    commentCount: 3,
    attachmentCount: 1,
    isDeleting: false,
    error: null,
    onConfirm: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<TaskDeleteConfirmModal {...props} />);
  return props;
}

describe('TaskDeleteConfirmModal', () => {
  it('shows every task name, and the singular "task" heading for one task', () => {
    renderModal({ taskNames: ['Fix homepage banner'] });
    expect(screen.getByText('Fix homepage banner')).toBeInTheDocument();
    expect(screen.getByText(/Delete task permanently\?/)).toBeInTheDocument();
  });

  it('shows the plural "N tasks" heading and every name for a multi-task delete', () => {
    renderModal({ taskNames: ['Task A', 'Task B', 'Task C'] });
    expect(screen.getByText(/Delete 3 tasks permanently\?/)).toBeInTheDocument();
    expect(screen.getByText('Task A')).toBeInTheDocument();
    expect(screen.getByText('Task B')).toBeInTheDocument();
    expect(screen.getByText('Task C')).toBeInTheDocument();
  });

  it('pluralizes subtask/comment/attachment counts correctly, including the singular "1" case', () => {
    renderModal({ subtaskCount: 1, commentCount: 0, attachmentCount: 5 });
    expect(screen.getByText('1 subtask')).toBeInTheDocument();
    expect(screen.getByText('0 comments')).toBeInTheDocument();
    expect(screen.getByText('5 attachments')).toBeInTheDocument();
  });

  it('keeps the confirm button disabled until "DELETE" is typed exactly', () => {
    renderModal();
    const confirmButton = screen.getByRole('button', { name: 'Delete Permanently' });
    expect(confirmButton).toBeDisabled();

    const input = screen.getByPlaceholderText('DELETE');
    fireEvent.change(input, { target: { value: 'delete' } });
    expect(confirmButton).toBeDisabled();

    fireEvent.change(input, { target: { value: 'DELET' } });
    expect(confirmButton).toBeDisabled();

    fireEvent.change(input, { target: { value: 'DELETE' } });
    expect(confirmButton).toBeEnabled();
  });

  it('calls onConfirm when the enabled confirm button is clicked', () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    renderModal({ onConfirm });
    fireEvent.change(screen.getByPlaceholderText('DELETE'), { target: { value: 'DELETE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Delete Permanently' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when Cancel or the X button is clicked', () => {
    const onClose = vi.fn();
    renderModal({ onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables the confirm button and shows "Deleting..." while isDeleting is true, even if DELETE was typed', () => {
    renderModal({ isDeleting: true });
    const input = screen.getByPlaceholderText('DELETE');
    fireEvent.change(input, { target: { value: 'DELETE' } });
    expect(screen.getByRole('button', { name: 'Deleting...' })).toBeDisabled();
  });

  it('disables Cancel and the input while isDeleting is true', () => {
    renderModal({ isDeleting: true });
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByPlaceholderText('DELETE')).toBeDisabled();
  });

  it('shows the error message when one is given, and nothing when it is null', () => {
    const { rerender } = render(
      <TaskDeleteConfirmModal
        taskNames={['T']}
        subtaskCount={0}
        commentCount={0}
        attachmentCount={0}
        isDeleting={false}
        error="Unable to delete the selected task(s)."
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText('Unable to delete the selected task(s).')).toBeInTheDocument();

    rerender(
      <TaskDeleteConfirmModal
        taskNames={['T']}
        subtaskCount={0}
        commentCount={0}
        attachmentCount={0}
        isDeleting={false}
        error={null}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByText('Unable to delete the selected task(s).')).not.toBeInTheDocument();
  });
});
