// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskTypeManager } from './TaskTypeManager';
import { getOperationalTeams } from '../lib/departmentStaffing';
import type { TaskTypeRecord } from '../types/database';

// New test file: TaskTypeManager.tsx (367 lines) — next-largest untested file after
// SalesPortalView.tsx finished. Standalone (mocked as a no-op child in
// CrossTeamTaskBoard.test.tsx, never rendered for real there). Pure props-driven (onCreate/
// onUpdate callbacks, no supabase calls of its own) — no mocking needed beyond the callbacks.

function row(overrides: Partial<TaskTypeRecord> = {}): TaskTypeRecord {
  return {
    id: 't1',
    scope_type: 'team',
    scope_value: 'Social Media',
    label: 'Content Calendar',
    is_other: false,
    sort_order: 0,
    is_active: true,
    points: 0,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    ...overrides,
  } as TaskTypeRecord;
}

function baseProps(overrides: Partial<Parameters<typeof TaskTypeManager>[0]> = {}) {
  return {
    taskTypes: [],
    onCreate: vi.fn().mockResolvedValue(undefined),
    onUpdate: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('TaskTypeManager — rendering and grouping', () => {
  it('groups rows by scope (team/role) and shows scope headers', () => {
    const taskTypes = [
      row({ id: '1', scope_type: 'team', scope_value: 'Social Media', label: 'Post' }),
      row({ id: '2', scope_type: 'role', scope_value: 'seo', label: 'Audit' }),
    ];
    render(<TaskTypeManager {...baseProps({ taskTypes })} />);
    expect(screen.getByText(/Team: Social Media/)).toBeInTheDocument();
    expect(screen.getByText(/Role:/)).toBeInTheDocument();
    expect(screen.getByText('Post')).toBeInTheDocument();
    expect(screen.getByText('Audit')).toBeInTheDocument();
  });

  it('shows "(Other)" and "Inactive" and points badges where applicable', () => {
    const taskTypes = [
      row({ id: '1', label: 'Misc', is_other: true, is_active: false, points: 5 }),
    ];
    render(<TaskTypeManager {...baseProps({ taskTypes })} />);
    expect(screen.getByText('(Other)')).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('5 pts')).toBeInTheDocument();
  });

  it('does not show a points badge when points is 0', () => {
    render(<TaskTypeManager {...baseProps({ taskTypes: [row({ points: 0 })] })} />);
    expect(screen.queryByText(/pts$/)).not.toBeInTheDocument();
  });

  it('calls onClose when the X button is clicked', () => {
    const onClose = vi.fn();
    render(<TaskTypeManager {...baseProps({ onClose })} />);
    fireEvent.click(document.querySelector('button')!);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('TaskTypeManager — creating a new task type', () => {
  it('opens the add form, blocks an empty label, and calls onCreate with the right payload', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Task Type'));

    fireEvent.click(screen.getByText('Add Task Type')); // submit with empty label
    expect(await screen.findByText('Please enter a label.')).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'New Type' } });
    fireEvent.click(screen.getByText('Add Task Type'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        scope_type: 'team',
        scope_value: getOperationalTeams()[0],
        label: 'New Type',
        is_other: false,
        sort_order: 0,
        is_active: true,
        points: 0,
      })
    );
  });

  it('sort_order for a new row is the count of existing rows in that same scope group', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    const team = getOperationalTeams()[0];
    const taskTypes = [row({ id: '1', scope_type: 'team', scope_value: team, sort_order: 0 }), row({ id: '2', scope_type: 'team', scope_value: team, sort_order: 1 })];
    render(<TaskTypeManager {...baseProps({ taskTypes, onCreate })} />);
    fireEvent.click(screen.getByText('Add Task Type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Third' } });
    fireEvent.click(screen.getByText('Add Task Type'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ sort_order: 2 }));
  });

  it('switching scope type to Role resets the scope value to the first role, and sends is_other/points correctly', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Task Type'));
    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'role' } });
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Role Based' } });
    fireEvent.click(screen.getByLabelText(/This is the "Other" option/));
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '7' } });
    fireEvent.click(screen.getByText('Add Task Type'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ scope_type: 'role', is_other: true, points: 7 }));
  });

  it('treats a negative or non-numeric points value as 0 on create', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Task Type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Negative Points' } });
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '-3' } });
    fireEvent.click(screen.getByText('Add Task Type'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ points: 0 }));
  });

  it('shows an error message when onCreate rejects, and clears the form only on success', async () => {
    const onCreate = vi.fn().mockRejectedValueOnce(new Error('Duplicate label'));
    render(<TaskTypeManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Task Type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Dup' } });
    fireEvent.click(screen.getByText('Add Task Type'));
    expect(await screen.findByText('Duplicate label')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Task type label')).toHaveValue('Dup'); // form not cleared on failure
  });

  it('Cancel on the add form closes it without calling onCreate', () => {
    const onCreate = vi.fn();
    render(<TaskTypeManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Task Type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Abandoned' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByPlaceholderText('Task type label')).not.toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe('TaskTypeManager — renaming/editing a row', () => {
  it('Rename opens inline edit prefilled with the row\'s label/points, and Save calls onUpdate', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ taskTypes: [row({ id: 'r1', label: 'Old Label', points: 3 })], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    const labelInput = screen.getByDisplayValue('Old Label');
    expect(screen.getByDisplayValue('3')).toBeInTheDocument();
    fireEvent.change(labelInput, { target: { value: 'New Label' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onUpdate).toHaveBeenCalledWith('r1', { label: 'New Label', points: 3 });
  });

  it('blocks saving an empty label and a negative points value, each with their own message', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ taskTypes: [row({ id: 'r1', label: 'Old Label' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    const labelInput = screen.getByDisplayValue('Old Label');
    fireEvent.change(labelInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Label cannot be empty.')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();

    fireEvent.change(labelInput, { target: { value: 'Valid Label' } });
    fireEvent.change(screen.getByDisplayValue('0'), { target: { value: '-1' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Points must be 0 or a positive whole number.')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('Cancel on edit discards changes without calling onUpdate', () => {
    const onUpdate = vi.fn();
    render(<TaskTypeManager {...baseProps({ taskTypes: [row({ id: 'r1', label: 'Old Label' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByDisplayValue('Old Label'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Old Label')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });
});

describe('TaskTypeManager — activate/deactivate and reordering', () => {
  it('toggles is_active via the Eye/EyeOff button', () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ taskTypes: [row({ id: 'r1', is_active: true })], onUpdate })} />);
    fireEvent.click(screen.getByTitle('Deactivate'));
    expect(onUpdate).toHaveBeenCalledWith('r1', { is_active: false });
  });

  it('reactivating an inactive row calls onUpdate with is_active: true', () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<TaskTypeManager {...baseProps({ taskTypes: [row({ id: 'r1', is_active: false })], onUpdate })} />);
    fireEvent.click(screen.getByTitle('Reactivate'));
    expect(onUpdate).toHaveBeenCalledWith('r1', { is_active: true });
  });

  it('moving a row down swaps sort_order with the next row in the same group via two onUpdate calls', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    const team = getOperationalTeams()[0];
    const taskTypes = [
      row({ id: 'a', scope_type: 'team', scope_value: team, label: 'First', sort_order: 0 }),
      row({ id: 'b', scope_type: 'team', scope_value: team, label: 'Second', sort_order: 1 }),
    ];
    render(<TaskTypeManager {...baseProps({ taskTypes, onUpdate })} />);
    const downButtons = document.querySelectorAll('button.disabled\\:opacity-30');
    // the down-arrow for the first row is the 2nd matching button (1st is its own up-arrow, disabled)
    fireEvent.click(downButtons[1]);
    expect(onUpdate).toHaveBeenCalledWith('a', { sort_order: 1 });
    expect(onUpdate).toHaveBeenCalledWith('b', { sort_order: 0 });
  });

  it('the up-arrow on the first row and the down-arrow on the last row in a group are disabled', () => {
    const team = getOperationalTeams()[0];
    const taskTypes = [
      row({ id: 'a', scope_type: 'team', scope_value: team, sort_order: 0 }),
      row({ id: 'b', scope_type: 'team', scope_value: team, sort_order: 1 }),
    ];
    render(<TaskTypeManager {...baseProps({ taskTypes })} />);
    const arrowButtons = document.querySelectorAll('button.disabled\\:opacity-30');
    expect(arrowButtons[0]).toBeDisabled(); // first row's up-arrow
    expect(arrowButtons[arrowButtons.length - 1]).toBeDisabled(); // last row's down-arrow
  });
});
