// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlatformManager } from './PlatformManager';
import type { PlatformRecord } from '../types/database';

// New test file: PlatformManager.tsx (254 lines) — next-largest untested file after
// ClientMeetingsPanel.tsx finished. Confirmed standalone (mocked as a no-op child in
// CrossTeamTaskBoard.test.tsx). Pure props-driven (onCreate/onUpdate/onClose), no supabase calls.

function platform(overrides: Partial<PlatformRecord> = {}): PlatformRecord {
  return { id: 'p1', name: 'TikTok', sort_order: 0, active: true, ...overrides } as PlatformRecord;
}

function baseProps(overrides: Partial<Parameters<typeof PlatformManager>[0]> = {}) {
  return {
    platforms: [],
    onCreate: vi.fn().mockResolvedValue(undefined),
    onUpdate: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('PlatformManager — rendering and close', () => {
  it('renders rows sorted by sort_order, with "Inactive" shown for deactivated rows', () => {
    const platforms = [
      platform({ id: 'p1', name: 'Instagram', sort_order: 1 }),
      platform({ id: 'p2', name: 'TikTok', sort_order: 0, active: false }),
    ];
    render(<PlatformManager {...baseProps({ platforms })} />);
    const names = screen.getAllByText(/Instagram|TikTok/).map((el) => el.textContent);
    expect(names[0]).toContain('TikTok');
    expect(names[1]).toContain('Instagram');
    expect(screen.getByText('Inactive')).toBeInTheDocument();
  });

  it('calls onClose via the X button', () => {
    const onClose = vi.fn();
    render(<PlatformManager {...baseProps({ onClose })} />);
    fireEvent.click(screen.getByRole('button', { name: '' })); // the X icon button has no text
    expect(onClose).toHaveBeenCalled();
  });
});

describe('PlatformManager — creating a platform', () => {
  it('toggles the add-new panel and validates an empty name', async () => {
    const onCreate = vi.fn();
    render(<PlatformManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Platform'));
    fireEvent.click(screen.getByText('Add Platform')); // the panel's own submit button
    expect(screen.getByText('Please enter a name.')).toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('creates a platform with sort_order = current count and active=true, then closes the panel', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    const platforms = [platform({ id: 'p1', sort_order: 0 }), platform({ id: 'p2', sort_order: 1 })];
    render(<PlatformManager {...baseProps({ platforms, onCreate })} />);
    fireEvent.click(screen.getAllByText('Add Platform')[0]);
    fireEvent.change(screen.getByPlaceholderText('Platform name'), { target: { value: 'Snapchat' } });
    const submitButtons = screen.getAllByText('Add Platform');
    fireEvent.click(submitButtons[submitButtons.length - 1]); // the new panel's own submit button
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ name: 'Snapchat', sort_order: 2, active: true }));
    await waitFor(() => expect(screen.queryByPlaceholderText('Platform name')).not.toBeInTheDocument());
  });

  it('trims the name before creating', async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<PlatformManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Platform'));
    fireEvent.change(screen.getByPlaceholderText('Platform name'), { target: { value: '  Snapchat  ' } });
    const submitButtons = screen.getAllByText('Add Platform');
    fireEvent.click(submitButtons[submitButtons.length - 1]);
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ name: 'Snapchat', sort_order: 0, active: true }));
  });

  it('shows an error message on a rejected create, without closing the panel', async () => {
    const onCreate = vi.fn().mockRejectedValue(new Error('Duplicate name.'));
    render(<PlatformManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Platform'));
    fireEvent.change(screen.getByPlaceholderText('Platform name'), { target: { value: 'TikTok' } });
    const submitButtons = screen.getAllByText('Add Platform');
    fireEvent.click(submitButtons[submitButtons.length - 1]);
    await waitFor(() => expect(screen.getByText('Duplicate name.')).toBeInTheDocument());
    expect(screen.getByPlaceholderText('Platform name')).toBeInTheDocument(); // panel stays open
  });

  it('Cancel discards the new-platform panel without calling onCreate', () => {
    const onCreate = vi.fn();
    render(<PlatformManager {...baseProps({ onCreate })} />);
    fireEvent.click(screen.getByText('Add Platform'));
    fireEvent.change(screen.getByPlaceholderText('Platform name'), { target: { value: 'Snapchat' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByPlaceholderText('Platform name')).not.toBeInTheDocument();
    expect(onCreate).not.toHaveBeenCalled();
  });
});

describe('PlatformManager — renaming', () => {
  it('prefills the edit input and saves via onUpdate', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<PlatformManager {...baseProps({ platforms: [platform({ name: 'TikTok' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    const input = screen.getByDisplayValue('TikTok');
    fireEvent.change(input, { target: { value: 'TikTok Ads' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('p1', { name: 'TikTok Ads' }));
  });

  it('validates an empty name on rename without calling onUpdate', async () => {
    const onUpdate = vi.fn();
    render(<PlatformManager {...baseProps({ platforms: [platform()], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByDisplayValue('TikTok'), { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByText('Name cannot be empty.')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('Cancel discards the rename without calling onUpdate', () => {
    const onUpdate = vi.fn();
    render(<PlatformManager {...baseProps({ platforms: [platform({ name: 'TikTok' })], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByDisplayValue('TikTok'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('TikTok')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('shows an error message on a rejected rename', async () => {
    const onUpdate = vi.fn().mockRejectedValue(new Error('Save failed.'));
    render(<PlatformManager {...baseProps({ platforms: [platform()], onUpdate })} />);
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByDisplayValue('TikTok'), { target: { value: 'New Name' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByText('Save failed.')).toBeInTheDocument());
  });
});

describe('PlatformManager — activate/deactivate', () => {
  it('toggles active via the eye icon button, calling onUpdate with the flipped value', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<PlatformManager {...baseProps({ platforms: [platform({ active: true })], onUpdate })} />);
    fireEvent.click(screen.getByTitle('Deactivate'));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('p1', { active: false }));
  });

  it('reactivates an inactive platform', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    render(<PlatformManager {...baseProps({ platforms: [platform({ active: false })], onUpdate })} />);
    fireEvent.click(screen.getByTitle('Reactivate'));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith('p1', { active: true }));
  });
});

describe('PlatformManager — reordering', () => {
  it('swaps sort_order with the row above/below via the up/down arrows', async () => {
    const onUpdate = vi.fn().mockResolvedValue(undefined);
    const platforms = [
      platform({ id: 'p1', name: 'TikTok', sort_order: 0 }),
      platform({ id: 'p2', name: 'Instagram', sort_order: 1 }),
    ];
    render(<PlatformManager {...baseProps({ platforms, onUpdate })} />);
    const upButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-arrow-up'));
    fireEvent.click(upButtons[1]); // move Instagram (index 1) up
    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith('p2', { sort_order: 0 });
      expect(onUpdate).toHaveBeenCalledWith('p1', { sort_order: 1 });
    });
  });

  it('disables the up arrow on the first row and the down arrow on the last row', () => {
    const platforms = [platform({ id: 'p1', sort_order: 0 }), platform({ id: 'p2', sort_order: 1 })];
    render(<PlatformManager {...baseProps({ platforms })} />);
    const upButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-arrow-up'));
    const downButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-arrow-down'));
    expect(upButtons[0]).toBeDisabled();
    expect(downButtons[1]).toBeDisabled();
    expect(upButtons[1]).not.toBeDisabled();
    expect(downButtons[0]).not.toBeDisabled();
  });

  it('does nothing when trying to move the first row up or the last row down', () => {
    const onUpdate = vi.fn();
    const platforms = [platform({ id: 'p1', sort_order: 0 })];
    render(<PlatformManager {...baseProps({ platforms, onUpdate })} />);
    const upButton = screen.getAllByRole('button').find((b) => b.querySelector('svg.lucide-arrow-up'))!;
    fireEvent.click(upButton); // disabled, but click defensively anyway
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
