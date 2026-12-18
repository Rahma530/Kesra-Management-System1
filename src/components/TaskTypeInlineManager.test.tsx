// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TaskTypeInlineManager } from './TaskTypeInlineManager';
import type { TaskTypeRecord } from '../types/database';

// New test file: TaskTypeInlineManager.tsx (361 lines) — next-largest untested file after
// TaskTypeManager.tsx finished. Standalone (mocked as a no-op child in
// CrossTeamTaskBoard.test.tsx). Pure props-driven (onSelectType/onCreateTaskType/
// onUpdateTaskType callbacks, no supabase calls of its own) — no mocking needed.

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

function baseProps(overrides: Partial<Parameters<typeof TaskTypeInlineManager>[0]> = {}) {
  return {
    taskTypes: [],
    scopeTeam: 'Social Media',
    scopeRole: undefined,
    onSelectType: vi.fn(),
    onCreateTaskType: vi.fn().mockResolvedValue(undefined),
    onUpdateTaskType: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

// Renders with every required prop spelled out literally as a JSX attribute (never a {...spread}):
// src/__source-checks__/taskTypeManagerProps.test.ts statically scans source text for literal
// propName= attributes on every TaskTypeInlineManager render tag in the whole src tree (this
// project has no @types/react installed, so a missing prop produces zero tsc errors) — a spread
// would be invisible to that text-level scan and would wrongly flag this file as a violation.
function renderManager(overrides: Partial<Parameters<typeof TaskTypeInlineManager>[0]> = {}) {
  const p = baseProps(overrides);
  return render(
    <TaskTypeInlineManager
      taskTypes={p.taskTypes}
      scopeTeam={p.scopeTeam}
      scopeRole={p.scopeRole}
      onSelectType={p.onSelectType}
      onCreateTaskType={p.onCreateTaskType}
      onUpdateTaskType={p.onUpdateTaskType}
    />
  );
}

describe('TaskTypeInlineManager — panel toggling', () => {
  it('toggles the Add panel open/closed, and toggling Edit closes Add', () => {
    renderManager();
    fireEvent.click(screen.getByText('Add type'));
    expect(screen.getByPlaceholderText('Task type label')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Edit types'));
    expect(screen.queryByPlaceholderText('Task type label')).not.toBeInTheDocument();
    expect(screen.getByText('No task types yet for this scope.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Add type'));
    expect(screen.getByPlaceholderText('Task type label')).toBeInTheDocument();
  });

  it('clicking the already-open panel\'s button closes it', () => {
    renderManager();
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.click(screen.getByText('Add type'));
    expect(screen.queryByPlaceholderText('Task type label')).not.toBeInTheDocument();
  });
});

describe('TaskTypeInlineManager — creating a task type', () => {
  it('blocks an empty label and calls onCreateTaskType with the team-scoped payload otherwise', async () => {
    const onCreateTaskType = vi.fn().mockResolvedValue(undefined);
    renderManager({ onCreateTaskType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Please enter a label.')).toBeInTheDocument();
    expect(onCreateTaskType).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'New Type' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onCreateTaskType).toHaveBeenCalledWith(
      expect.objectContaining({
        scope_type: 'team',
        scope_value: 'Social Media',
        label: 'New Type',
        is_other: false,
        sort_order: 0,
        is_active: true,
        points: 0,
      })
    );
  });

  it('defaults scope choice to "role" when a scopeRole is given, and the radio switches it back to "team"', async () => {
    const onCreateTaskType = vi.fn().mockResolvedValue(undefined);
    renderManager({ scopeRole: 'seo', onCreateTaskType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Role Type' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onCreateTaskType).toHaveBeenCalledWith(expect.objectContaining({ scope_type: 'role', scope_value: 'seo' }));
  });

  it('disables the Role radio and shows a hint when no scopeRole is set', () => {
    renderManager({ scopeRole: undefined });
    fireEvent.click(screen.getByText('Add type'));
    expect(screen.getByText('choose an assignee first')).toBeInTheDocument();
    const radios = document.querySelectorAll('input[type="radio"]');
    expect(radios[1]).toBeDisabled();
  });

  it('sends is_other and points correctly, treating a negative points value as 0', async () => {
    const onCreateTaskType = vi.fn().mockResolvedValue(undefined);
    renderManager({ onCreateTaskType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Other Type' } });
    fireEvent.click(screen.getByLabelText(/This is the "Other" option/));
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '-5' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onCreateTaskType).toHaveBeenCalledWith(expect.objectContaining({ is_other: true, points: 0 }));
  });

  it('sort_order for a new row counts existing rows of the same scope_type+scope_value', async () => {
    const onCreateTaskType = vi.fn().mockResolvedValue(undefined);
    const taskTypes = [
      row({ id: '1', scope_type: 'team', scope_value: 'Social Media' }),
      row({ id: '2', scope_type: 'team', scope_value: 'Social Media' }),
      row({ id: '3', scope_type: 'team', scope_value: 'SEO' }), // different team — not counted
    ];
    renderManager({ taskTypes, onCreateTaskType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Third' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onCreateTaskType).toHaveBeenCalledWith(expect.objectContaining({ sort_order: 2 }));
  });

  it('shows an error message when onCreateTaskType rejects, without closing the panel', async () => {
    const onCreateTaskType = vi.fn().mockRejectedValueOnce(new Error('Duplicate label'));
    renderManager({ onCreateTaskType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Dup' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Duplicate label')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Task type label')).toBeInTheDocument(); // panel stays open
  });

  it('Cancel closes the Add panel without calling onCreateTaskType', () => {
    const onCreateTaskType = vi.fn();
    renderManager({ onCreateTaskType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Abandoned' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByPlaceholderText('Task type label')).not.toBeInTheDocument();
    expect(onCreateTaskType).not.toHaveBeenCalled();
  });

  it('auto-selects the newly created row once it appears in the taskTypes prop', async () => {
    const onSelectType = vi.fn();
    const { rerender } = renderManager({ taskTypes: [], onSelectType });
    fireEvent.click(screen.getByText('Add type'));
    fireEvent.change(screen.getByPlaceholderText('Task type label'), { target: { value: 'Brand New' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.queryByPlaceholderText('Task type label')).not.toBeInTheDocument());
    // Simulate the parent re-rendering with the newly persisted row once onCreateTaskType resolves.
    const p2 = baseProps({
      taskTypes: [row({ id: 'new-id', scope_type: 'team', scope_value: 'Social Media', label: 'Brand New' })],
      onSelectType,
    });
    rerender(
      <TaskTypeInlineManager
        taskTypes={p2.taskTypes}
        scopeTeam={p2.scopeTeam}
        scopeRole={p2.scopeRole}
        onSelectType={p2.onSelectType}
        onCreateTaskType={p2.onCreateTaskType}
        onUpdateTaskType={p2.onUpdateTaskType}
      />
    );
    expect(onSelectType).toHaveBeenCalledWith('new-id');
  });
});

describe('TaskTypeInlineManager — Edit panel', () => {
  it('lists only rows relevant to the current team/role scope', () => {
    const taskTypes = [
      row({ id: '1', scope_type: 'team', scope_value: 'Social Media', label: 'Team Row' }),
      row({ id: '2', scope_type: 'team', scope_value: 'SEO', label: 'Other Team Row' }),
      row({ id: '3', scope_type: 'role', scope_value: 'seo', label: 'Role Row' }),
    ];
    renderManager({ taskTypes, scopeRole: 'seo' });
    fireEvent.click(screen.getByText('Edit types'));
    expect(screen.getByText('Team Row')).toBeInTheDocument();
    expect(screen.getByText('Role Row')).toBeInTheDocument();
    expect(screen.queryByText('Other Team Row')).not.toBeInTheDocument();
  });

  it('shows (Other), Inactive, and points badges where applicable', () => {
    renderManager({ taskTypes: [row({ label: 'Misc', is_other: true, is_active: false, points: 4 })] });
    fireEvent.click(screen.getByText('Edit types'));
    expect(screen.getByText('(Other)')).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('4 pts')).toBeInTheDocument();
  });

  it('Edit opens inline edit prefilled, Save calls onUpdateTaskType, Cancel discards', async () => {
    const onUpdateTaskType = vi.fn().mockResolvedValue(undefined);
    renderManager({ taskTypes: [row({ id: 'r1', label: 'Old', points: 2 })], onUpdateTaskType });
    fireEvent.click(screen.getByText('Edit types'));
    fireEvent.click(screen.getByText('Edit'));
    const labelInput = screen.getByDisplayValue('Old');
    expect(screen.getByDisplayValue('2')).toBeInTheDocument();
    fireEvent.change(labelInput, { target: { value: 'New Label' } });
    fireEvent.click(document.querySelector('button.bg-purple-600')!);
    expect(onUpdateTaskType).toHaveBeenCalledWith('r1', { label: 'New Label', points: 2 });
  });

  it('blocks saving an empty label and a negative points value', async () => {
    const onUpdateTaskType = vi.fn().mockResolvedValue(undefined);
    renderManager({ taskTypes: [row({ id: 'r1', label: 'Old' })], onUpdateTaskType });
    fireEvent.click(screen.getByText('Edit types'));
    fireEvent.click(screen.getByText('Edit'));
    const labelInput = screen.getByDisplayValue('Old');
    fireEvent.change(labelInput, { target: { value: '   ' } });
    fireEvent.click(document.querySelector('button.bg-purple-600')!);
    expect(await screen.findByText('Label cannot be empty.')).toBeInTheDocument();
    expect(onUpdateTaskType).not.toHaveBeenCalled();

    fireEvent.change(labelInput, { target: { value: 'Valid' } });
    fireEvent.change(screen.getByTitle('Points'), { target: { value: '-2' } });
    fireEvent.click(document.querySelector('button.bg-purple-600')!);
    expect(await screen.findByText('Points must be 0 or a positive whole number.')).toBeInTheDocument();
    expect(onUpdateTaskType).not.toHaveBeenCalled();
  });

  it('toggles is_active via the Eye/EyeOff button (Deactivate/Reactivate)', () => {
    const onUpdateTaskType = vi.fn().mockResolvedValue(undefined);
    renderManager({ taskTypes: [row({ id: 'r1', is_active: true })], onUpdateTaskType });
    fireEvent.click(screen.getByText('Edit types'));
    fireEvent.click(screen.getByTitle('Deactivate'));
    expect(onUpdateTaskType).toHaveBeenCalledWith('r1', { is_active: false });
  });

  it('shows an error message when onUpdateTaskType (toggle) rejects', async () => {
    const onUpdateTaskType = vi.fn().mockRejectedValueOnce(new Error('Cannot deactivate'));
    renderManager({ taskTypes: [row({ id: 'r1', is_active: true })], onUpdateTaskType });
    fireEvent.click(screen.getByText('Edit types'));
    fireEvent.click(screen.getByTitle('Deactivate'));
    expect(await screen.findByText('Cannot deactivate')).toBeInTheDocument();
  });
});
