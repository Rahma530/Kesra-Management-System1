// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PeriodSelector } from './PeriodSelector';

// The reporting engine imports campaign helpers for metrics, outside the period selector's scope.
vi.mock('../CampaignManagementModule', () => ({ getCampaignStartDate: vi.fn(), getCampaignEndDate: vi.fn() }));

type SelectorProps = ComponentProps<typeof PeriodSelector>;
const current = { start: '2026-01-01', end: '2026-01-31' };
const previous = { start: '2025-12-01', end: '2025-12-31' };

function renderSelector(overrides: Partial<SelectorProps> = {}) {
  const onGranularityChange = vi.fn<SelectorProps['onGranularityChange']>();
  const onCustomCurrentRangeChange = vi.fn<SelectorProps['onCustomCurrentRangeChange']>();
  const onCustomPreviousRangeChange = vi.fn<NonNullable<SelectorProps['onCustomPreviousRangeChange']>>();
  const onGenerate = vi.fn<SelectorProps['onGenerate']>();
  const view = render(
    <PeriodSelector
      granularity="monthly"
      customCurrentRange={current}
      customPreviousRange={previous}
      canGenerate
      isGenerating={false}
      onGranularityChange={onGranularityChange}
      onCustomCurrentRangeChange={onCustomCurrentRangeChange}
      onCustomPreviousRangeChange={onCustomPreviousRangeChange}
      onGenerate={onGenerate}
      {...overrides}
    />,
  );
  return { ...view, onGranularityChange, onCustomCurrentRangeChange, onCustomPreviousRangeChange, onGenerate };
}

function rangeInputs(label: string) {
  return Array.from(screen.getByText(label).parentElement!.querySelectorAll<HTMLInputElement>('input[type="date"]'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 0, 15, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('PeriodSelector', () => {
  it.each([
    ['monthly', '2026-01', '2025-12'],
    ['quarterly', '2026-Q1', '2025-Q4'],
    ['yearly', '2026', '2025'],
  ] as const)('previews both %s comparison periods at the start of a year', (granularity, currentLabel, previousLabel) => {
    const { container } = renderSelector({ granularity });

    expect(screen.getByText(/^Will compare/)).toHaveTextContent(`Will compare ${currentLabel} against ${previousLabel}.`);
    expect(container.querySelector('input[type="date"]')).toBeNull();
  });

  it('exposes each granularity option and forwards the selected value', () => {
    const { onGranularityChange, onGenerate } = renderSelector();

    for (const label of ['Monthly', 'Quarterly', 'Yearly', 'Custom Range']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
    }

    expect(onGranularityChange.mock.calls).toEqual([['monthly'], ['quarterly'], ['yearly'], ['custom']]);
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it('updates each custom comparison boundary without changing the opposite boundary or period', () => {
    const { onCustomCurrentRangeChange, onCustomPreviousRangeChange } = renderSelector({ granularity: 'custom' });
    const [currentStart, currentEnd] = rangeInputs('Current Period');
    const [previousStart, previousEnd] = rangeInputs('Previous Period');

    expect([currentStart.value, currentEnd.value]).toEqual([current.start, current.end]);
    expect([previousStart.value, previousEnd.value]).toEqual([previous.start, previous.end]);
    expect(screen.queryByText(/^Will compare/)).not.toBeInTheDocument();

    fireEvent.change(currentStart, { target: { value: '2026-01-02' } });
    fireEvent.change(currentEnd, { target: { value: '2026-01-30' } });
    fireEvent.change(previousStart, { target: { value: '2025-12-02' } });
    fireEvent.change(previousEnd, { target: { value: '2025-12-30' } });

    expect(onCustomCurrentRangeChange.mock.calls).toEqual([
      [{ ...current, start: '2026-01-02' }],
      [{ ...current, end: '2026-01-30' }],
    ]);
    expect(onCustomPreviousRangeChange.mock.calls).toEqual([
      [{ ...previous, start: '2025-12-02' }],
      [{ ...previous, end: '2025-12-30' }],
    ]);
  });

  it.each(['customPreviousRange', 'onCustomPreviousRangeChange'] as const)(
    'omits the previous date fields when %s is missing',
    (missingProp) => {
      renderSelector({ granularity: 'custom', [missingProp]: undefined });

      expect(rangeInputs('Current Period')).toHaveLength(2);
      expect(screen.queryByText('Previous Period')).not.toBeInTheDocument();
    },
  );

  it('previews only the current period for a preset summary and uses the report labels', () => {
    const { onGenerate } = renderSelector({ singlePeriod: true });

    expect(screen.getByRole('heading', { name: 'Generate Period Report' })).toBeInTheDocument();
    expect(screen.getByText(/^Will summarize/)).toHaveTextContent('Will summarize 2026-01.');
    expect(screen.queryByText('2025-12')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Period Report' }));
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('shows only the current date fields for a custom summary even with previous dates supplied', () => {
    const { onCustomCurrentRangeChange, onCustomPreviousRangeChange } = renderSelector({
      granularity: 'custom',
      singlePeriod: true,
    });
    const [start, end] = rangeInputs('Period');

    expect([start.value, end.value]).toEqual([current.start, current.end]);
    expect(screen.queryByText('Previous Period')).not.toBeInTheDocument();
    fireEvent.change(end, { target: { value: '2026-01-30' } });
    expect(onCustomCurrentRangeChange).toHaveBeenCalledExactlyOnceWith({ ...current, end: '2026-01-30' });
    expect(onCustomPreviousRangeChange).not.toHaveBeenCalled();
  });

  it('uses the default comparison title and generates once per click', () => {
    const { onGenerate } = renderSelector();

    expect(screen.getByRole('heading', { name: 'Generate Period Comparison' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Generate Comparison' }));
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('uses the supplied title and generate label', () => {
    renderSelector({ title: 'Review performance', generateLabel: 'Run report' });

    expect(screen.getByRole('heading', { name: 'Review performance' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run report' })).toBeEnabled();
  });

  it('disables the generate button while the report is being generated', () => {
    const { onGenerate } = renderSelector({ isGenerating: true });
    const button = screen.getByRole('button', { name: 'Generating...' });

    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, "Generation isn't available from this screen."],
    ['Choose a client first.', 'Choose a client first.'],
  ])('explains why generation is unavailable (reason: %s)', (disabledReason, explanation) => {
    const { onGenerate } = renderSelector({ canGenerate: false, disabledReason });

    expect(screen.getByText(explanation)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate/ })).not.toBeInTheDocument();
    expect(onGenerate).not.toHaveBeenCalled();
  });
});
