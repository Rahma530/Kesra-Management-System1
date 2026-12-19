// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ClientRecord, PlatformConnectionRecord, UserRecord } from '../types/database';
import { ClientIntegrationsPanel } from './ClientIntegrationsPanel';

type PanelProps = ComponentProps<typeof ClientIntegrationsPanel>;

const client: ClientRecord = { id: 'client-1', name: 'Example Client', services: [], status: 'active' };
const user: UserRecord = { id: 'user-1', name: 'Sara', role: 'executive', auth_id: 'sara-auth' };
const metaConnection: PlatformConnectionRecord = {
  id: 'connection-1',
  client_id: client.id,
  platform_category: 'media_buying',
  platform_name: 'meta_ads',
  status: 'pending',
  notes: 'Waiting for access',
};

function renderPanel(overrides: Partial<PanelProps> = {}) {
  const onSetStatus = vi.fn<PanelProps['onSetStatus']>().mockResolvedValue(undefined);
  const props: PanelProps = {
    client,
    connections: [],
    users: [user],
    canManage: true,
    onSetStatus,
    ...overrides,
  };
  const view = render(<ClientIntegrationsPanel {...props} />);
  return { ...view, props, onSetStatus };
}

function platformControls(name: string) {
  const platformHeader = screen.getByText(name, { exact: true }).parentElement!;
  return within(platformHeader.parentElement!);
}

describe('ClientIntegrationsPanel', () => {
  it.each([
    ['Media Buying', 'Meta Ads'],
    ['Analytics & Traffic', 'Google Analytics (GA4)'],
    ['Social Media Engagement', 'Facebook Page'],
  ])('groups %s platforms under their heading', (category, platform) => {
    renderPanel();

    const heading = screen.getByRole('heading', { name: category });
    expect(within(heading.parentElement!).getByText(platform)).toBeInTheDocument();
  });

  it('disables external connection buttons even for a manager with a tracked connection', () => {
    renderPanel({ connections: [{ ...metaConnection, status: 'connected' }] });

    const connectButtons = screen.getAllByRole('button', { name: 'Connect (Coming soon)' });
    for (const button of connectButtons) expect(button).toBeDisabled();
    expect(platformControls('Meta Ads').getByText('Connected', { selector: 'span' })).toBeInTheDocument();
  });

  it('loads only the current client’s status and notes and defaults platforms with no record', () => {
    renderPanel({
      connections: [
        { ...metaConnection, id: 'other-meta', client_id: 'client-2', status: 'connected', notes: 'Other client note' },
        { ...metaConnection, id: 'other-google', client_id: 'client-2', platform_name: 'google_ads', status: 'connected' },
        metaConnection,
      ],
    });

    const meta = platformControls('Meta Ads');
    expect(meta.getByText('Pending', { selector: 'span' })).toBeInTheDocument();
    expect(meta.getByRole('textbox')).toHaveValue('Waiting for access');
    expect(meta.getByRole('button', { name: 'Save' })).toBeDisabled();
    const google = platformControls('Google Ads');
    expect(google.getByText('Not Connected', { selector: 'span' })).toBeInTheDocument();
    expect(google.getByRole('textbox')).toHaveValue('');
    expect(google.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('shows the updater and date, with an Unknown fallback for a missing user', () => {
    renderPanel({
      connections: [
        { ...metaConnection, connected_by: user.id, connected_at: '2026-12-11T10:30:00Z' },
        { ...metaConnection, id: 'google', platform_name: 'google_ads', connected_by: 'missing', connected_at: '2026-12-10T09:00:00Z' },
      ],
    });

    expect(platformControls('Meta Ads').getByText('Last updated by Sara on 2026-12-11')).toBeInTheDocument();
    expect(platformControls('Google Ads').getByText('Last updated by Unknown on 2026-12-10')).toBeInTheDocument();
    expect(platformControls('TikTok Ads').queryByText(/Last updated by/)).not.toBeInTheDocument();
  });

  it('shows status while hiding editing controls from viewers without manage access', () => {
    const { onSetStatus } = renderPanel({ connections: [metaConnection], canManage: false });

    expect(platformControls('Meta Ads').getByText('Pending', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pending' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(onSetStatus).not.toHaveBeenCalled();
  });

  it('enables Save after a status-only edit and disables it when the status is restored', () => {
    const { onSetStatus } = renderPanel({ connections: [metaConnection] });
    const meta = platformControls('Meta Ads');
    const save = meta.getByRole('button', { name: 'Save' });

    fireEvent.click(meta.getByRole('button', { name: 'Connected' }));
    expect(meta.getByText('Connected', { selector: 'span' })).toBeInTheDocument();
    expect(meta.getByRole('textbox')).toHaveValue('Waiting for access');
    expect(save).toBeEnabled();

    fireEvent.click(meta.getByRole('button', { name: 'Pending' }));
    expect(save).toBeDisabled();
    expect(onSetStatus).not.toHaveBeenCalled();
  });

  it('saves a notes-only change with the existing status', async () => {
    const { onSetStatus } = renderPanel({ connections: [metaConnection] });
    const meta = platformControls('Meta Ads');

    fireEvent.change(meta.getByRole('textbox'), { target: { value: 'Reminder sent' } });
    const save = meta.getByRole('button', { name: 'Save' });
    expect(save).toBeEnabled();
    await act(async () => { fireEvent.click(save); });

    expect(onSetStatus).toHaveBeenCalledExactlyOnceWith(client.id, 'meta_ads', 'media_buying', 'pending', 'Reminder sent');
  });

  it('saves the selected platform’s draft and retains other drafts when the saved data refreshes', async () => {
    const { props, rerender, onSetStatus } = renderPanel();
    let finishSave!: () => void;
    onSetStatus.mockReturnValueOnce(new Promise<void>((resolve) => { finishSave = resolve; }));
    const analytics = platformControls('Google Analytics (GA4)');
    const meta = platformControls('Meta Ads');

    fireEvent.change(meta.getByRole('textbox'), { target: { value: 'Separate draft' } });
    fireEvent.change(analytics.getByRole('textbox'), { target: { value: '  Access confirmed  ' } });
    fireEvent.click(analytics.getByRole('button', { name: 'Connected' }));
    fireEvent.click(analytics.getByRole('button', { name: 'Save' }));

    expect(onSetStatus).toHaveBeenCalledExactlyOnceWith(client.id, 'google_analytics', 'analytics', 'connected', '  Access confirmed  ');
    expect(analytics.getByRole('button', { name: 'Saving...' })).toBeDisabled();
    expect(meta.getByRole('button', { name: 'Save' })).toBeEnabled();

    const saved: PlatformConnectionRecord = {
      id: 'analytics-1',
      client_id: client.id,
      platform_name: 'google_analytics',
      platform_category: 'analytics',
      status: 'connected',
      notes: 'Access confirmed',
    };
    rerender(<ClientIntegrationsPanel {...props} connections={[saved]} />);
    await act(async () => { finishSave(); });

    expect(analytics.getByRole('textbox')).toHaveValue('Access confirmed');
    expect(analytics.getByText('Connected', { selector: 'span' })).toBeInTheDocument();
    expect(analytics.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(meta.getByRole('textbox')).toHaveValue('Separate draft');
    expect(meta.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});
