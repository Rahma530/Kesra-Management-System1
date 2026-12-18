// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BriefFieldSchemaEditor } from './BriefFieldSchemaEditor';
import type { BriefFieldSchemaRow } from '../types/database';

// New test file: BriefFieldSchemaEditor.tsx (351 lines) — next-largest untested file after
// TaskTypeInlineManager.tsx finished. Standalone (mocked as a no-op/stub child in
// ClientDashboard.test.tsx and ServiceBriefsRoutingView.test.tsx). Pure props-driven
// (onCreate/onUpdate/onDelete callbacks, no supabase calls of its own) — no mocking needed.

function row(overrides: Partial<BriefFieldSchemaRow> = {}): BriefFieldSchemaRow {
  return {
    id: 'f1',
    service_type: 'seo',
    key: 'target_keywords',
    label: 'Target Keywords',
    type: 'text',
    placeholder: '',
    span: 'half',
    rows: null,
    fallback: '',
    value_class_name: null,
    chip_class_name: null,
    required: false,
    sort_order: 0,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    ...overrides,
  } as BriefFieldSchemaRow;
}

function baseProps(overrides: Partial<Parameters<typeof BriefFieldSchemaEditor>[0]> = {}) {
  return {
    serviceType: 'seo' as const,
    rows: [],
    onCreate: vi.fn().mockResolvedValue(undefined),
    onUpdate: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('BriefFieldSchemaEditor — rendering', () => {
  it('shows the service label in the header and sorts rows by sort_order', () => {
    const rows = [
      row({ id: '1', label: 'Second', sort_order: 1 }),
      row({ id: '2', label: 'First', sort_order: 0 }),
    ];
    render(<BriefFieldSchemaEditor {...baseProps({ rows })} />);
    expect(screen.getByText('Manage Brief Questions — SEO')).toBeInTheDocument();
    const labels = screen.getAllByText(/^(First|Second)$/).map((el) => el.textContent);
    expect(labels).toEqual(['First', 'Second']);
  });

  it('shows a required-field asterisk and the key/type line', () => {
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ required: true, key: 'k1', type: 'url' })] })} />);
    expect(screen.getByText('*')).toBeInTheDocument();
    expect(screen.getByText('k1 · url')).toBeInTheDocument();
  });

  it('calls onClose via the X button', () => {
    const onClose = vi.fn();
    render(<BriefFieldSchemaEditor {...baseProps({ onClose })} />);
    fireEvent.click(document.querySelector('button')!);
    expect(onClose).toHaveBeenCalled();
  });

  it('hides the "Add Question to Global Schema" button when onCreate is not provided', () => {
    render(<BriefFieldSchemaEditor {...baseProps({ onCreate: undefined })} />);
    expect(screen.queryByText('Add Question to Global Schema')).not.toBeInTheDocument();
  });
});

describe('BriefFieldSchemaEditor — creating a question', () => {
  it('blocks an empty label and calls onCreate with a slugified key otherwise', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ onCreate, rows: [row({ id: 'x' })] })} />);
    fireEvent.click(screen.getByText('Add Question to Global Schema'));
    fireEvent.click(screen.getByText('Add Question'));
    expect(await screen.findByText('Please enter a question label.')).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('Question label'), { target: { value: 'Target URL!' } });
    fireEvent.click(screen.getByText('Add Question'));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'Target URL!', key: 'target_url', service_type: 'seo', sort_order: 1 })
    );
  });

  it('falls back to a generated key when the label slugifies to an empty string (Arabic-only label)', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Question to Global Schema'));
    fireEvent.change(screen.getByPlaceholderText('Question label'), { target: { value: 'سؤال' } });
    fireEvent.click(screen.getByText('Add Question'));
    const callArg = onCreate.mock.calls[0][0];
    expect(callArg.key).toMatch(/^field_/);
    expect(callArg.label).toBe('سؤال');
  });

  it('selecting a field type sends it through on create', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Question to Global Schema'));
    fireEvent.change(screen.getByPlaceholderText('Question label'), { target: { value: 'Notes' } });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'textarea' } });
    fireEvent.click(screen.getByText('Add Question'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ type: 'textarea' }));
  });

  it('shows an error message when onCreate rejects, and Cancel closes the add form without calling it', async () => {
    const onCreate = vi.fn().mockRejectedValueOnce(new Error('Duplicate key'));
    render(<BriefFieldSchemaEditor {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Question to Global Schema'));
    fireEvent.change(screen.getByPlaceholderText('Question label'), { target: { value: 'Dup' } });
    fireEvent.click(screen.getByText('Add Question'));
    expect(await screen.findByText('Duplicate key')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByPlaceholderText('Question label')).not.toBeInTheDocument();
  });
});

describe('BriefFieldSchemaEditor — editing a question', () => {
  it('Edit opens inline edit prefilled, and Save calls onUpdate with the full draft', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1', label: 'Old Label', placeholder: 'old ph' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Edit'));
    expect(screen.getByDisplayValue('Old Label')).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('Old Label'), { target: { value: 'New Label' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onUpdate).toHaveBeenCalledWith('r1', expect.objectContaining({ label: 'New Label', placeholder: 'old ph' }));
  });

  it('toggles Required and Full/Half width in the edit form', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1', required: false, span: 'half' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(screen.getByLabelText('Required'));
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'full' } });
    fireEvent.click(screen.getByText('Save'));
    expect(onUpdate).toHaveBeenCalledWith('r1', expect.objectContaining({ required: true, span: 'full' }));
  });

  it('shows chip-color swatches for a tag-list field and value-color swatches otherwise', () => {
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1', type: 'tag-list' })] })} />);
    fireEvent.click(screen.getByText('Edit'));
    expect(screen.getByText('Chip color:')).toBeInTheDocument();
    expect(screen.queryByText('Display color:')).not.toBeInTheDocument();
  });

  it('picking a value-color swatch updates value_class_name on save', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1', type: 'text' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Edit'));
    const swatches = document.querySelectorAll('button[title]');
    fireEvent.click(swatches[0]);
    fireEvent.click(screen.getByText('Save'));
    expect(onUpdate).toHaveBeenCalledWith('r1', expect.objectContaining({ value_class_name: expect.any(String) }));
  });

  it('Cancel discards edits without calling onUpdate', () => {
    const onUpdate = vi.fn();
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1', label: 'Old Label' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByDisplayValue('Old Label'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Old Label')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('shows an error message when onUpdate rejects', async () => {
    const onUpdate = vi.fn().mockRejectedValueOnce(new Error('Cannot save'));
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Cannot save')).toBeInTheDocument();
  });
});

describe('BriefFieldSchemaEditor — deleting a question', () => {
  it('calls onDelete only after window.confirm returns true', () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1' })], onDelete })} />);
    fireEvent.click(document.querySelectorAll('button')[2]); // trash icon button
    expect(window.confirm).toHaveBeenCalled();
    expect(onDelete).toHaveBeenCalledWith('r1');
  });

  it('does not call onDelete when the confirm dialog is declined', () => {
    (window.confirm as any).mockReturnValueOnce(false);
    const onDelete = vi.fn();
    render(<BriefFieldSchemaEditor {...baseProps({ rows: [row({ id: 'r1' })], onDelete })} />);
    fireEvent.click(document.querySelectorAll('button')[2]);
    expect(onDelete).not.toHaveBeenCalled();
  });
});
