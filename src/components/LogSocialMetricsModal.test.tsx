// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { LogSocialMetricsModal } from './LogSocialMetricsModal';

// New test: LogSocialMetricsModal.tsx had no test. Besides the field-to-column mapping (same
// reasoning as LogSeoMetricsModal.test.tsx), this wrapper owns its own platform `useState` that
// the shared shell doesn't know about — worth confirming it defaults to 'instagram' and that
// changing it actually reaches onSubmit's first argument.

describe('LogSocialMetricsModal', () => {
  it('defaults to Instagram and passes the selected platform as onSubmit\'s first argument', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<LogSocialMetricsModal clientName="Natural Glow" onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toBe('instagram');
  });

  it('switching the platform dropdown changes what onSubmit receives', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<LogSocialMetricsModal clientName="Natural Glow" onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByDisplayValue('Instagram'), { target: { value: 'tiktok' } });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toBe('tiktok');
  });

  it('maps reach/engagement_rate/follower_growth to the exact social_insights column names', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<LogSocialMetricsModal clientName="Natural Glow" onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. 42000'), { target: { value: '42000' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 3.4'), { target: { value: '3.4' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 150 (or -20)'), { target: { value: '-20' } });
    fireEvent.click(screen.getByRole('button', { name: /Save This Week's Metrics/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [, , metrics] = onSubmit.mock.calls[0];
    expect(metrics).toEqual({ reach: 42000, engagement_rate: 3.4, follower_growth: -20 });
  });

  it('shows the helper text explaining that negative follower growth is allowed', () => {
    render(<LogSocialMetricsModal clientName="Natural Glow" onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText(/negative values are allowed/)).toBeInTheDocument();
  });
});
