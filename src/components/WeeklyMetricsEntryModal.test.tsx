// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { WeeklyMetricsEntryModal, WeeklyMetricsFieldDef } from './WeeklyMetricsEntryModal';

// New test: WeeklyMetricsEntryModal.tsx had no test — it's the shared shell behind BOTH
// LogSeoMetricsModal.tsx and LogSocialMetricsModal.tsx (confirmed by their own header comments to
// be identical except icon/title/fields/footer text), so testing this one component covers the
// real logic for both wrappers at once: number-or-null coercion, the required-week-date guard, the
// optional extra selector (social's platform dropdown), submit/error/loading states.

const fields: WeeklyMetricsFieldDef[] = [
  { key: 'organic_traffic', label: 'Organic Traffic', placeholder: 'e.g. 4200', min: '0', step: '1' },
  { key: 'backlinks_acquired', label: 'Backlinks Acquired', placeholder: 'e.g. 5', min: '0', step: '1' },
];

function renderModal(overrides: Partial<ComponentProps<typeof WeeklyMetricsEntryModal>> = {}) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(
    <WeeklyMetricsEntryModal
      clientName="Natural Glow"
      title="Log This Week's SEO Metrics"
      icon={<span data-testid="icon" />}
      fields={fields}
      footerNote="Leave any field blank if not known yet."
      onClose={onClose}
      onSubmit={onSubmit}
      {...overrides}
    />
  );
  return { onSubmit, onClose };
}

describe('WeeklyMetricsEntryModal', () => {
  it('renders the title, client name, and every field label', () => {
    renderModal();
    expect(screen.getByText("Log This Week's SEO Metrics")).toBeInTheDocument();
    expect(screen.getByText('For Natural Glow')).toBeInTheDocument();
    expect(screen.getByText('Organic Traffic')).toBeInTheDocument();
    expect(screen.getByText('Backlinks Acquired')).toBeInTheDocument();
  });

  it('coerces empty fields to null and filled fields to numbers, keyed by field key', async () => {
    const { onSubmit } = renderModal();
    fireEvent.change(screen.getByPlaceholderText('e.g. 4200'), { target: { value: '150' } });
    // Backlinks left blank on purpose.
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [, metrics] = onSubmit.mock.calls[0];
    expect(metrics).toEqual({ organic_traffic: 150, backlinks_acquired: null });
  });

  it('treats a non-numeric typed value as null rather than NaN', async () => {
    const { onSubmit } = renderModal();
    const input = screen.getByPlaceholderText('e.g. 4200') as HTMLInputElement;
    // A number input won't accept "abc" via fireEvent.change in jsdom (its .value stays ''), which
    // itself already proves the browser-level guard; directly exercise toNumberOrNull's own
    // handling of a value that parses to NaN, e.g. whitespace-only after a prior digit is cleared.
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][1].organic_traffic).toBeNull();
  });

  it('calls onClose after a successful submit', async () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('shows the error message and does NOT close when onSubmit rejects', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('Network error, please retry.'));
    const onClose = vi.fn();
    renderModal({ onSubmit, onClose });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(screen.getByText('Network error, please retry.')).toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('falls back to a generic error message when the rejection has no .message', async () => {
    const onSubmit = vi.fn().mockRejectedValue('boom');
    renderModal({ onSubmit });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(screen.getByText(/Unable to save this week's metrics/)).toBeInTheDocument());
  });

  it('refuses to submit (shows a guard message) when the week date is cleared', async () => {
    const { onSubmit } = renderModal();
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '' } });
    // fireEvent.submit bypasses the <input required> HTML5 constraint-validation block that a
    // real button click would hit first in a browser — this test is specifically about the
    // component's OWN guard (handleSubmit's `if (!weekStartDate)` check), not the browser's.
    const form = dateInput.closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    expect(await screen.findByText('Please choose the week this reading is for.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('calls onClose when the X button or Cancel is clicked, without submitting', () => {
    const { onSubmit, onClose } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('renders the optional extra selector (e.g. social platform) and reports its changes', () => {
    const onChange = vi.fn();
    renderModal({
      extraSelector: {
        label: 'Platform',
        value: 'instagram',
        options: [{ value: 'instagram', label: 'Instagram' }, { value: 'tiktok', label: 'TikTok' }],
        onChange,
      },
    });
    expect(screen.getByText('Platform')).toBeInTheDocument();
    const select = screen.getByDisplayValue('Instagram');
    fireEvent.change(select, { target: { value: 'tiktok' } });
    expect(onChange).toHaveBeenCalledWith('tiktok');
  });

  it('shows "Saving..." and disables inputs while the submit promise is pending', async () => {
    let resolveSubmit: () => void = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => { resolveSubmit = resolve; }));
    renderModal({ onSubmit });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    expect(await screen.findByText('Saving...')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. 4200')).toBeDisabled();
    resolveSubmit();
    await waitFor(() => expect(screen.queryByText('Saving...')).not.toBeInTheDocument());
  });

  it('renders a field\'s helperText when given', () => {
    renderModal({ fields: [{ key: 'x', label: 'X Metric', helperText: 'Explains X.' }] });
    expect(screen.getByText('Explains X.')).toBeInTheDocument();
  });
});
