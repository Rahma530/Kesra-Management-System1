// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DailyLogEditModal } from './DailyLogEditModal';
import type { ClientRecord, DailyLogRecord, TaskRecord } from '../types/database';

// New test file: DailyLogEditModal.tsx (183 lines) — next-largest untested file after
// EmployeeProfileModal.tsx finished. Confirmed standalone (real render sites are
// DailyOperationsModule.tsx [mocks it], MyWorkHub.tsx, ReportsHub.tsx [uses the real one, per its
// own test file's comment] — none of those three have their own test file covering this modal's
// internals, and no dedicated DailyLogEditModal.test.tsx existed). Pure props-driven, no supabase.

function log(overrides: Partial<DailyLogRecord> = {}): DailyLogRecord {
  return {
    id: 'log1',
    user_id: 'u1',
    date: '2026-06-10',
    client_id: null,
    summary_text: 'Worked on the brief.',
    linked_task_ids: [],
    ...overrides,
  } as DailyLogRecord;
}

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Kesraa HQ', ...overrides } as ClientRecord;
}

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return { id: 't1', title: 'Prepare brief', status: 'todo', assigned_to: 'u1', ...overrides } as TaskRecord;
}

// The form's <label> elements aren't programmatically associated with their inputs (no
// htmlFor/id, no wrapping), so getByLabelText doesn't apply — query by input type/order instead.
function getDateInput() {
  return document.querySelector('input[type="date"]') as HTMLInputElement;
}
function getClientSelect() {
  return document.querySelector('select') as HTMLSelectElement;
}

function baseProps(overrides: Partial<Parameters<typeof DailyLogEditModal>[0]> = {}) {
  return {
    log: log(),
    clients: [] as ClientRecord[],
    tasks: [] as TaskRecord[],
    onSave: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('DailyLogEditModal — prefilled fields', () => {
  it('prefills date, client, and summary text from the log', () => {
    render(
      <DailyLogEditModal
        {...baseProps({
          log: log({ date: '2026-06-12', client_id: 'c1', summary_text: 'Finished the audit.' }),
          clients: [client({ id: 'c1', name: 'Kesraa HQ' })],
        })}
      />
    );
    expect(getDateInput().value).toBe('2026-06-12');
    expect(getClientSelect().value).toBe('c1');
    expect(screen.getByDisplayValue('Finished the audit.')).toBeInTheDocument();
  });

  it('defaults the client select to the "not specific" option when the log has no client_id', () => {
    render(<DailyLogEditModal {...baseProps({ log: log({ client_id: null }) })} />);
    expect(getClientSelect().value).toBe('');
  });

  it('closes via the X button and the Cancel button', () => {
    const onClose = vi.fn();
    render(<DailyLogEditModal {...baseProps({ onClose })} />);
    fireEvent.click(document.querySelectorAll('button')[0]);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // RTL/bidi fix (2026-12-27): the summary textarea had no `dir` attribute at all, so it always
  // inherited the document's dir="ltr" (index.html) regardless of the user typing Arabic — this is
  // what caused the cursor/alignment inconsistency reported for Daily Log entries specifically.
  // dir="auto" lets the browser pick RTL/LTR per the field's actual (Arabic vs English) content.
  it('the summary textarea has dir="auto" so Arabic text gets correct RTL cursor/alignment', () => {
    render(<DailyLogEditModal {...baseProps()} />);
    const summaryTextarea = screen.getByDisplayValue('Worked on the brief.');
    expect(summaryTextarea).toHaveAttribute('dir', 'auto');
  });
});

describe('DailyLogEditModal — linked tasks checklist', () => {
  it('hides the Linked tasks section when the log author has no tasks', () => {
    render(<DailyLogEditModal {...baseProps({ tasks: [] })} />);
    expect(screen.queryByText('Linked tasks:')).not.toBeInTheDocument();
  });

  it('shows only tasks assigned to the log author (assigned_to === log.user_id)', () => {
    const tasks = [
      task({ id: 't1', title: 'Own task', assigned_to: 'u1' }),
      task({ id: 't2', title: "Someone else's task", assigned_to: 'other-user' }),
    ];
    render(<DailyLogEditModal {...baseProps({ log: log({ user_id: 'u1' }), tasks })} />);
    expect(screen.getByText('Own task')).toBeInTheDocument();
    expect(screen.queryByText("Someone else's task")).not.toBeInTheDocument();
  });

  it('shows the status label for each own task, and pre-checks already-linked tasks', () => {
    const tasks = [
      task({ id: 't1', title: 'Task A', status: 'in_progress', assigned_to: 'u1' }),
      task({ id: 't2', title: 'Task B', status: 'completed', assigned_to: 'u1' }),
    ];
    render(<DailyLogEditModal {...baseProps({ log: log({ user_id: 'u1', linked_task_ids: ['t2'] }), tasks })} />);
    expect(screen.getByText('(In Progress)')).toBeInTheDocument();
    expect(screen.getByText('(Completed)')).toBeInTheDocument();
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes[0].checked).toBe(false); // Task A, not linked
    expect(checkboxes[1].checked).toBe(true); // Task B, linked
  });

  it('toggles a task in and out of linkedTaskIds via its checkbox', () => {
    const tasks = [task({ id: 't1', title: 'Task A', assigned_to: 'u1' })];
    render(<DailyLogEditModal {...baseProps({ log: log({ user_id: 'u1', linked_task_ids: [] }), tasks })} />);
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
  });
});

describe('DailyLogEditModal — save flow', () => {
  it('calls onSave with trimmed summary, date, client_id (null when unset), and linked task ids', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const tasks = [task({ id: 't1', title: 'Task A', assigned_to: 'u1' })];
    render(
      <DailyLogEditModal
        {...baseProps({ log: log({ user_id: 'u1', date: '2026-06-10', client_id: null, summary_text: '  hello  ', linked_task_ids: [] }), tasks, onSave })}
      />
    );
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.change(getDateInput(), { target: { value: '2026-06-15' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        date: '2026-06-15',
        summary_text: 'hello',
        linked_task_ids: ['t1'],
        client_id: null,
      })
    );
  });

  it('passes the selected client_id when a client is chosen', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <DailyLogEditModal
        {...baseProps({ clients: [client({ id: 'c1' }), client({ id: 'c2', name: 'Other Co' })], onSave })}
      />
    );
    fireEvent.change(getClientSelect(), { target: { value: 'c2' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'c2' })));
  });

  it('does not call onSave when the summary is only whitespace (defensive submit)', () => {
    const onSave = vi.fn();
    render(<DailyLogEditModal {...baseProps({ log: log({ summary_text: '   ' }), onSave })} />);
    fireEvent.submit(document.querySelector('form')!);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows "Saving..." while onSave is in flight, then returns to "Save Changes"', async () => {
    let resolveSave: () => void;
    const onSave = vi.fn(() => new Promise<void>((resolve) => { resolveSave = resolve; }));
    render(<DailyLogEditModal {...baseProps({ onSave })} />);
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByText('Saving...')).toBeInTheDocument();
    resolveSave!();
    expect(await screen.findByText('Save Changes')).toBeInTheDocument();
  });

  it('shows an error message when onSave rejects, dismissible via its own close button', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('Could not update.'));
    render(<DailyLogEditModal {...baseProps({ onSave })} />);
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByText('Could not update.')).toBeInTheDocument();

    const dismissButtons = document.querySelectorAll('button');
    fireEvent.click(Array.from(dismissButtons).find((b) => b.className.includes('opacity-70'))!);
    expect(screen.queryByText('Could not update.')).not.toBeInTheDocument();
  });

  it('shows a generic error message when the rejection has no message', async () => {
    const onSave = vi.fn().mockRejectedValue({});
    render(<DailyLogEditModal {...baseProps({ onSave })} />);
    fireEvent.submit(document.querySelector('form')!);
    expect(await screen.findByText('Unable to update this log.')).toBeInTheDocument();
  });
});
