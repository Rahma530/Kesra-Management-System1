// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskCommentThread } from './TaskCommentThread';
import type { TaskCommentRecord, UserRecord } from '../types/database';

// New test: TaskCommentThread.tsx had no test. It's the comment thread shown inside every
// Task Details panel — opened constantly across every role — covering the top-level/reply/
// reply-to-reply nesting (capped at level 3 by a DB trigger), own-comment edit/delete, and the
// deleted-comment placeholder.

const users: UserRecord[] = [
  { id: 'u1', name: 'Sara Ahmed', role: 'am_agent', auth_id: 'a1' } as UserRecord,
  { id: 'u2', name: 'Omar', role: 'seo_team_lead', auth_id: 'a2' } as UserRecord,
];

function comment(overrides: Partial<TaskCommentRecord> = {}): TaskCommentRecord {
  return {
    id: 'c1',
    task_id: 't1',
    author_id: 'u1',
    body: 'Looks good to me',
    created_at: '2026-12-10T09:00:00Z',
    parent_comment_id: null,
    ...overrides,
  } as TaskCommentRecord;
}

function baseProps(overrides: Partial<ComponentProps<typeof TaskCommentThread>> = {}) {
  return {
    taskId: 't1',
    comments: [] as TaskCommentRecord[],
    users,
    currentUserId: 'u1',
    onAddComment: vi.fn(),
    onEditComment: vi.fn(),
    onDeleteComment: vi.fn(),
    ...overrides,
  };
}

describe('TaskCommentThread', () => {
  it('shows "No comments yet." when there are none for this task', () => {
    render(<TaskCommentThread {...baseProps()} />);
    expect(screen.getByText('No comments yet.')).toBeInTheDocument();
  });

  it('only shows comments belonging to this task', () => {
    render(
      <TaskCommentThread
        {...baseProps({
          comments: [comment({ id: 'c1', task_id: 't1', body: 'For this task' }), comment({ id: 'c2', task_id: 'other', body: 'Other task' })],
        })}
      />
    );
    expect(screen.getByText('For this task')).toBeInTheDocument();
    expect(screen.queryByText('Other task')).not.toBeInTheDocument();
  });

  it('shows the author name and falls back to "Unknown employee" for an unresolvable author', () => {
    render(
      <TaskCommentThread
        {...baseProps({ comments: [comment({ author_id: 'ghost-id' })] })}
      />
    );
    expect(screen.getByText('Unknown employee')).toBeInTheDocument();
  });

  it('posts a new top-level comment and clears the input', () => {
    const onAddComment = vi.fn();
    render(<TaskCommentThread {...baseProps({ onAddComment })} />);
    const textarea = screen.getByPlaceholderText('Add a comment...');
    fireEvent.change(textarea, { target: { value: '  A new comment  ' } });
    fireEvent.click(screen.getByTitle('Post comment'));
    expect(onAddComment).toHaveBeenCalledWith('t1', 'A new comment', null);
    expect((textarea as HTMLTextAreaElement).value).toBe('');
  });

  it('does not post a whitespace-only comment', () => {
    const onAddComment = vi.fn();
    render(<TaskCommentThread {...baseProps({ onAddComment })} />);
    fireEvent.change(screen.getByPlaceholderText('Add a comment...'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTitle('Post comment'));
    expect(onAddComment).not.toHaveBeenCalled();
  });

  it('shows edit/delete controls only for the current user\'s own, non-deleted comments', () => {
    render(
      <TaskCommentThread
        {...baseProps({
          currentUserId: 'u1',
          comments: [
            comment({ id: 'own', author_id: 'u1', body: 'Mine' }),
            comment({ id: 'other', author_id: 'u2', body: 'Not mine' }),
          ],
        })}
      />
    );
    expect(screen.getAllByTitle('Edit')).toHaveLength(1);
    expect(screen.getAllByTitle('Delete')).toHaveLength(1);
  });

  it('edits an own comment and saves the trimmed text', () => {
    const onEditComment = vi.fn();
    render(
      <TaskCommentThread
        {...baseProps({ onEditComment, comments: [comment({ id: 'c1', author_id: 'u1', body: 'Original' })] })}
      />
    );
    fireEvent.click(screen.getByTitle('Edit'));
    const textarea = screen.getByDisplayValue('Original');
    fireEvent.change(textarea, { target: { value: '  Updated text  ' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onEditComment).toHaveBeenCalledWith('c1', 'Updated text');
  });

  it('cancels editing without calling onEditComment', () => {
    const onEditComment = vi.fn();
    render(
      <TaskCommentThread
        {...baseProps({ onEditComment, comments: [comment({ id: 'c1', author_id: 'u1' })] })}
      />
    );
    fireEvent.click(screen.getByTitle('Edit'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(onEditComment).not.toHaveBeenCalled();
    expect(screen.getByText('Looks good to me')).toBeInTheDocument();
  });

  it('deletes an own comment when the Delete button is clicked', () => {
    const onDeleteComment = vi.fn();
    render(
      <TaskCommentThread
        {...baseProps({ onDeleteComment, comments: [comment({ id: 'c1', author_id: 'u1' })] })}
      />
    );
    fireEvent.click(screen.getByTitle('Delete'));
    expect(onDeleteComment).toHaveBeenCalledWith('c1');
  });

  it('shows the "[comment deleted]" placeholder and hides Reply for a deleted comment', () => {
    render(
      <TaskCommentThread
        {...baseProps({ comments: [comment({ id: 'c1', deleted_at: '2026-12-11T00:00:00Z' })] })}
      />
    );
    expect(screen.getByText('[comment deleted]')).toBeInTheDocument();
    expect(screen.queryByText('Reply')).not.toBeInTheDocument();
  });

  it('shows the "(edited)" marker when a comment has edited_at', () => {
    render(
      <TaskCommentThread
        {...baseProps({ comments: [comment({ id: 'c1', edited_at: '2026-12-11T00:00:00Z' })] })}
      />
    );
    expect(screen.getByText('(edited)')).toBeInTheDocument();
  });

  it('posts a reply as a child of the parent comment, nested one level deeper', () => {
    const onAddComment = vi.fn();
    render(
      <TaskCommentThread
        {...baseProps({ onAddComment, comments: [comment({ id: 'c1' })] })}
      />
    );
    fireEvent.click(screen.getByText('Reply'));
    fireEvent.change(screen.getByPlaceholderText('Write a reply...'), { target: { value: 'A reply' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(onAddComment).toHaveBeenCalledWith('t1', 'A reply', 'c1');
  });

  it('renders a reply nested under its parent comment', () => {
    render(
      <TaskCommentThread
        {...baseProps({
          comments: [
            comment({ id: 'c1', body: 'Parent comment' }),
            comment({ id: 'c2', body: 'Reply comment', parent_comment_id: 'c1', author_id: 'u2' }),
          ],
        })}
      />
    );
    expect(screen.getByText('Parent comment')).toBeInTheDocument();
    expect(screen.getByText('Reply comment')).toBeInTheDocument();
  });

  it('hides the Reply button once nesting reaches the level-3 cap', () => {
    render(
      <TaskCommentThread
        {...baseProps({
          comments: [
            comment({ id: 'c1', body: 'Level 1' }),
            comment({ id: 'c2', body: 'Level 2', parent_comment_id: 'c1' }),
            comment({ id: 'c3', body: 'Level 3', parent_comment_id: 'c2' }),
          ],
        })}
      />
    );
    // Level 1 and level 2 comments can still reply; level 3 cannot.
    expect(screen.getAllByText('Reply')).toHaveLength(2);
  });
});
