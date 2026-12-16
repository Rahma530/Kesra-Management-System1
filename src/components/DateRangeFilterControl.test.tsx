// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DateRangeFilterControl } from './DateRangeFilterControl';
import { DATE_RANGE_PRESET_OPTIONS, DateRangeFilterState } from '../lib/dateRangePresets';

// New test: DateRangeFilterControl.tsx had no test (0% coverage) — the project's second
// component test, after AccessDenied.test.tsx. Covers the preset dropdown, the custom-range date
// inputs appearing only for the 'custom' preset, and the "seed from the resolved current range"
// behavior when switching into 'custom' from another preset.

describe('DateRangeFilterControl', () => {
  it('renders every preset option in the dropdown', () => {
    const value: DateRangeFilterState = { preset: 'today', customStart: '', customEnd: '' };
    render(<DateRangeFilterControl value={value} onChange={vi.fn()} />);
    const select = screen.getByRole('combobox');
    const optionLabels = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(optionLabels).toEqual(DATE_RANGE_PRESET_OPTIONS.map((o) => o.label));
  });

  it('does not show custom date inputs for a non-custom preset', () => {
    const value: DateRangeFilterState = { preset: 'last7', customStart: '', customEnd: '' };
    render(<DateRangeFilterControl value={value} onChange={vi.fn()} />);
    expect(screen.queryAllByDisplayValue(/^$/).filter((el) => el.tagName === 'INPUT')).toHaveLength(0);
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(0);
  });

  it('shows two date inputs when the preset is "custom"', () => {
    const value: DateRangeFilterState = { preset: 'custom', customStart: '2026-01-01', customEnd: '2026-01-31' };
    render(<DateRangeFilterControl value={value} onChange={vi.fn()} />);
    const dateInputs = document.querySelectorAll('input[type="date"]');
    expect(dateInputs).toHaveLength(2);
    expect((dateInputs[0] as HTMLInputElement).value).toBe('2026-01-01');
    expect((dateInputs[1] as HTMLInputElement).value).toBe('2026-01-31');
  });

  it('switching to a non-custom preset calls onChange with just the new preset', () => {
    const value: DateRangeFilterState = { preset: 'today', customStart: '', customEnd: '' };
    const onChange = vi.fn();
    render(<DateRangeFilterControl value={value} onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'thisWeek' } });
    expect(onChange).toHaveBeenCalledWith({ preset: 'thisWeek', customStart: '', customEnd: '' });
  });

  it('switching into "custom" seeds the inputs from the currently-resolved range, not blank', () => {
    const value: DateRangeFilterState = { preset: 'today', customStart: '', customEnd: '' };
    const onChange = vi.fn();
    render(<DateRangeFilterControl value={value} onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'custom' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    const call = onChange.mock.calls[0][0] as DateRangeFilterState;
    expect(call.preset).toBe('custom');
    expect(call.customStart).toBeTruthy();
    expect(call.customEnd).toBeTruthy();
  });

  it('editing the custom start/end date inputs calls onChange with the updated field only', () => {
    const value: DateRangeFilterState = { preset: 'custom', customStart: '2026-01-01', customEnd: '2026-01-31' };
    const onChange = vi.fn();
    render(<DateRangeFilterControl value={value} onChange={onChange} />);
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-01-05' } });
    expect(onChange).toHaveBeenCalledWith({ preset: 'custom', customStart: '2026-01-05', customEnd: '2026-01-31' });

    fireEvent.change(dateInputs[1], { target: { value: '2026-01-20' } });
    expect(onChange).toHaveBeenCalledWith({ preset: 'custom', customStart: '2026-01-01', customEnd: '2026-01-20' });
  });

  it('applies the given className to the wrapper', () => {
    const value: DateRangeFilterState = { preset: 'today', customStart: '', customEnd: '' };
    const { container } = render(<DateRangeFilterControl value={value} onChange={vi.fn()} className="my-extra-class" />);
    expect(container.firstElementChild?.className).toContain('my-extra-class');
  });
});
