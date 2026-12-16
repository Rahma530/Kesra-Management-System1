// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LogSeoMetricsModal } from './LogSeoMetricsModal';

// New test: LogSeoMetricsModal.tsx had no test. Thin wrapper around the already-tested
// WeeklyMetricsEntryModal shell — what's actually worth testing here is the column-name mapping
// into onSubmit(weekStartDate, { organic_traffic, keywords_top10_count, backlinks_acquired })
// that this wrapper owns, since a typo there would silently write to the wrong seo_insights column.

describe('LogSeoMetricsModal', () => {
  it('maps the three SEO fields to their exact seo_insights column names on submit', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<LogSeoMetricsModal clientName="Natural Glow" onClose={vi.fn()} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. 4200'), { target: { value: '4200' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 18'), { target: { value: '18' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 5'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [, metrics] = onSubmit.mock.calls[0];
    expect(metrics).toEqual({ organic_traffic: 4200, keywords_top10_count: 18, backlinks_acquired: 5 });
  });

  it('shows the SEO-specific title and no platform selector (unlike the social variant)', () => {
    render(<LogSeoMetricsModal clientName="Natural Glow" onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText("Log This Week's SEO Metrics")).toBeInTheDocument();
    expect(screen.queryByText('Platform')).not.toBeInTheDocument();
  });
});
