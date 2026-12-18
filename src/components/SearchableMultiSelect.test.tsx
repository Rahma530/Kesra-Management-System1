// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SearchableMultiSelect, SearchableMultiSelectOption } from './SearchableMultiSelect';

// New test file: SearchableMultiSelect.tsx (271 lines) — next-largest untested file after
// TaskHistoryTab.tsx finished. Confirmed standalone: mocked as a no-op/stub child in both
// CrossTeamTaskBoard.test.tsx and DailyOperationsModule.test.tsx. Pure props-driven
// (options/selectedIds/onChange, no supabase calls), renders its open dropdown via a portal to
// document.body — screen queries already search the whole document, so portal content is found
// the same way as everything else.

const OPTIONS: SearchableMultiSelectOption[] = [
  { id: '1', label: 'Alice', sublabel: 'SEO' },
  { id: '2', label: 'Bob', sublabel: 'Media Buying' },
  { id: '3', label: 'Carol' },
];

function renderSelect(overrides: Partial<Parameters<typeof SearchableMultiSelect>[0]> = {}) {
  const onChange = vi.fn();
  const props = { options: OPTIONS, selectedIds: [], onChange, ...overrides };
  const utils = render(<SearchableMultiSelect {...props} />);
  return { onChange, ...utils };
}

// The trigger is the only `role="button"` element with aria-haspopup="listbox"; chip remove
// buttons are also `role="button"` (no accessible name), so `getByRole('button')` alone is
// ambiguous once chips are present — always locate the trigger this way instead.
function getTrigger(): HTMLElement {
  return document.querySelector('button[aria-haspopup="listbox"]') as HTMLElement;
}

describe('SearchableMultiSelect — closed trigger', () => {
  it('shows the placeholder when nothing is selected', () => {
    renderSelect({ placeholder: 'Pick agents…' });
    expect(screen.getByText('Pick agents…')).toBeInTheDocument();
  });

  it('shows a chip per selected option, up to maxVisibleChips, then a "+N" badge', () => {
    renderSelect({ selectedIds: ['1', '2', '3'], maxVisibleChips: 2 });
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.queryByText('Carol')).not.toBeInTheDocument();
    expect(screen.getByText('+1')).toBeInTheDocument();
  });

  it('is disabled when the disabled prop is set', () => {
    renderSelect({ disabled: true });
    expect(getTrigger()).toBeDisabled();
  });
});

describe('SearchableMultiSelect — opening the dropdown', () => {
  it('opens the dropdown on trigger click and shows every option', () => {
    renderSelect();
    fireEvent.click(getTrigger());
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByText('Carol')).toBeInTheDocument();
  });

  it('toggles closed when the trigger is clicked again', () => {
    renderSelect();
    const trigger = getTrigger();
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows the empty message when there are no options at all', () => {
    renderSelect({ options: [], emptyMessage: 'Nothing here yet.' });
    fireEvent.click(getTrigger());
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
  });

  it('closes on Escape and returns focus to the trigger', () => {
    renderSelect();
    const trigger = getTrigger();
    fireEvent.click(trigger);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('closes when a mousedown happens outside the trigger and dropdown', () => {
    renderSelect();
    fireEvent.click(getTrigger());
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

describe('SearchableMultiSelect — searching', () => {
  it('filters options by label or sublabel (case-insensitive) and resets the query on close', () => {
    renderSelect();
    fireEvent.click(getTrigger());
    const input = screen.getByPlaceholderText('Search…');
    fireEvent.change(input, { target: { value: 'media' } }); // matches Bob's sublabel
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.queryByText('Carol')).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(getTrigger());
    // reopened: query was reset, so every option shows again
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });

  it('shows "No matches." when the query matches nothing but options exist', () => {
    renderSelect();
    fireEvent.click(getTrigger());
    fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value: 'zzz' } });
    expect(screen.getByText('No matches.')).toBeInTheDocument();
  });
});

describe('SearchableMultiSelect — selecting and removing', () => {
  it('adds an id (appended to the end) when an unselected option is checked', () => {
    const { onChange } = renderSelect({ selectedIds: ['1'] });
    fireEvent.click(getTrigger());
    fireEvent.click(screen.getByRole('checkbox', { name: /Carol/ }));
    expect(onChange).toHaveBeenCalledWith(['1', '3']);
  });

  it('removes an id when an already-selected option is unchecked', () => {
    const { onChange } = renderSelect({ selectedIds: ['1', '2'] });
    fireEvent.click(getTrigger());
    fireEvent.click(screen.getByRole('checkbox', { name: /Alice/ }));
    expect(onChange).toHaveBeenCalledWith(['2']);
  });

  it('removes an id via its chip\'s X button without opening the dropdown', () => {
    const { onChange } = renderSelect({ selectedIds: ['1', '2'] });
    const aliceChip = screen.getByText('Alice').parentElement!;
    const removeButton = aliceChip.querySelector('[role="button"]')!;
    fireEvent.click(removeButton);
    expect(onChange).toHaveBeenCalledWith(['2']);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument(); // dropdown did not open
  });

  it('a locked id cannot be unchecked via the checkbox or removed via its chip', () => {
    const { onChange } = renderSelect({ selectedIds: ['1', '2'], lockedIds: ['1'] });
    // chip for a locked id has no remove (X) button
    const aliceChip = screen.getByText('Alice').parentElement!;
    expect(aliceChip.querySelector('[role="button"]')).toBeNull();

    fireEvent.click(getTrigger());
    const lockedCheckbox = screen.getByRole('checkbox', { name: /Alice/ });
    expect(lockedCheckbox).toBeDisabled();
    fireEvent.click(lockedCheckbox);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('SearchableMultiSelect — group headers', () => {
  it('draws a header above the first option of each group run, never above the top group or when ungrouped', () => {
    const grouped: SearchableMultiSelectOption[] = [
      { id: '1', label: 'Alice', group: 'Creative & Design' },
      { id: '2', label: 'Bob', group: 'Creative & Design' },
      { id: '3', label: 'Carol', group: 'Video Production' },
    ];
    renderSelect({ options: grouped });
    fireEvent.click(getTrigger());
    expect(screen.getByText('Creative & Design')).toBeInTheDocument();
    expect(screen.getByText('Video Production')).toBeInTheDocument();
    // exactly one header per group (not repeated per option within the same group)
    expect(screen.getAllByText('Creative & Design')).toHaveLength(1);
  });

  it('renders no group headers when options have no group set', () => {
    renderSelect();
    fireEvent.click(getTrigger());
    expect(screen.queryByText(/Creative|Video Production/)).not.toBeInTheDocument();
  });
});
