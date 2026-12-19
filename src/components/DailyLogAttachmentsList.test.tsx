// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyLogAttachmentRecord, UserRecord } from '../types/database';
import { DailyLogAttachmentsList } from './DailyLogAttachmentsList';

type SignedUrlResult = { data: { signedUrl: string } | null };
const { storageFrom, createSignedUrl } = vi.hoisted(() => ({
  storageFrom: vi.fn(),
  createSignedUrl: vi.fn<(path: string, expiresIn: number) => Promise<SignedUrlResult>>(),
}));
vi.mock('../lib/supabase', () => ({ supabase: { storage: { from: storageFrom } } }));

type ListProps = ComponentProps<typeof DailyLogAttachmentsList>;
const uploader: UserRecord = { id: 'user-1', name: 'Sara', role: 'executive', auth_id: 'sara-auth' };
const older: DailyLogAttachmentRecord = {
  id: 'attachment-1',
  daily_log_id: 'log-1',
  filename: 'notes.pdf',
  storage_path: 'log-1/notes.pdf',
  file_size: 2048,
  mime_type: 'application/pdf',
  uploaded_by: uploader.id,
  uploaded_at: '2026-12-18T10:00:00Z',
};
const newer: DailyLogAttachmentRecord = {
  ...older,
  id: 'attachment-2',
  filename: 'screenshot.png',
  storage_path: 'log-1/screenshot.png',
  file_size: 512,
  mime_type: 'image/png',
  uploaded_by: 'missing-user',
  uploaded_at: '2026-12-18T11:00:00Z',
};
const unrelated: DailyLogAttachmentRecord = {
  ...older,
  id: 'attachment-3',
  daily_log_id: 'log-2',
  filename: 'other.pdf',
  storage_path: 'log-2/other.pdf',
};

function renderList(overrides: Partial<ListProps> = {}) {
  return render(<DailyLogAttachmentsList dailyLogId="log-1" attachments={[older]} {...overrides} />);
}

function signedUrl(path: string) {
  return `https://signed.example/${path}?signature=test`;
}

function pendingUrl() {
  let resolve!: (result: SignedUrlResult) => void;
  const promise = new Promise<SignedUrlResult>((finish) => { resolve = finish; });
  return { promise, resolve };
}

beforeEach(() => {
  storageFrom.mockReset().mockReturnValue({ createSignedUrl });
  createSignedUrl.mockReset().mockImplementation(async (path) => ({ data: { signedUrl: signedUrl(path) } }));
});

describe('DailyLogAttachmentsList', () => {
  it.each([{ attachments: [] }, { attachments: [unrelated] }])(
    'renders nothing and makes no storage request with no matching attachments',
    async ({ attachments }) => {
      const { container } = renderList({ attachments });
      await act(async () => {});

      expect(container).toBeEmptyDOMElement();
      expect(storageFrom).not.toHaveBeenCalled();
    },
  );

  it('filters to the selected log and displays attachments oldest first', async () => {
    renderList({ attachments: [newer, unrelated, older] });
    await screen.findAllByRole('link', { name: 'Download' });

    expect(screen.getAllByText(/^(notes\.pdf|screenshot\.png)$/).map((file) => file.textContent)).toEqual([
      older.filename, newer.filename,
    ]);
    expect(screen.queryByText(unrelated.filename)).not.toBeInTheDocument();
    expect(createSignedUrl.mock.calls).toEqual([[older.storage_path, 300], [newer.storage_path, 300]]);
  });

  it('shows size and a known uploader in the tooltip and omits the name for an unknown uploader', async () => {
    renderList({ attachments: [older, newer], users: [uploader] });
    await screen.findAllByRole('link', { name: 'Download' });

    expect(screen.getByTitle('notes.pdf • 2.0 KB • Sara')).toHaveTextContent(older.filename);
    expect(screen.getByTitle('screenshot.png • 512 B')).toHaveTextContent(newer.filename);
  });

  it('waits for a five-minute private signed URL before enabling download', async () => {
    const pending = pendingUrl();
    createSignedUrl.mockReturnValueOnce(pending.promise);
    renderList();
    const download = screen.getByTitle('Download');

    expect(download).not.toHaveAttribute('href');
    expect(fireEvent.click(download)).toBe(false);
    expect(storageFrom).toHaveBeenCalledExactlyOnceWith('daily-log-attachments');
    expect(createSignedUrl).toHaveBeenCalledExactlyOnceWith(older.storage_path, 300);

    const url = signedUrl(older.storage_path);
    await act(async () => { pending.resolve({ data: { signedUrl: url } }); });

    expect(download).toHaveAttribute('href', url);
    expect(download).toHaveAttribute('target', '_blank');
    expect(download).toHaveAttribute('rel', 'noreferrer');
  });

  it('keeps a file visible without allowing navigation if storage returns no URL', async () => {
    createSignedUrl.mockResolvedValueOnce({ data: null });
    await act(async () => { renderList(); });

    expect(screen.getByText(older.filename)).toBeInTheDocument();
    const download = screen.getByTitle('Download');
    expect(download).not.toHaveAttribute('href');
    expect(fireEvent.click(download)).toBe(false);
  });

  it('hides Delete without permission even if a delete callback is supplied', async () => {
    const onDelete = vi.fn<NonNullable<ListProps['onDelete']>>();
    renderList({ canDelete: false, onDelete });

    expect(await screen.findByRole('link', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('hides Delete when permission is granted but the handler is missing', async () => {
    renderList({ canDelete: true });

    expect(await screen.findByRole('link', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('passes only the selected attachment ID to the delete callback when allowed', async () => {
    const onDelete = vi.fn<NonNullable<ListProps['onDelete']>>().mockResolvedValue(undefined);
    renderList({ attachments: [older, newer], canDelete: true, onDelete });
    await screen.findAllByRole('link', { name: 'Download' });

    const row = within(screen.getByTitle('screenshot.png • 512 B'));
    fireEvent.click(row.getByRole('button', { name: 'Delete' }));

    expect(onDelete).toHaveBeenCalledExactlyOnceWith(newer.id);
  });

  it('keeps the current log’s URL when a stale request for the previous log completes late', async () => {
    const stale = pendingUrl();
    createSignedUrl.mockReturnValueOnce(stale.promise);
    const attachments = [older, unrelated];
    const { rerender } = renderList({ attachments });

    rerender(<DailyLogAttachmentsList dailyLogId="log-2" attachments={attachments} />);
    await screen.findByRole('link', { name: 'Download' });
    await act(async () => { stale.resolve({ data: { signedUrl: signedUrl(older.storage_path) } }); });

    expect(screen.queryByText(older.filename)).not.toBeInTheDocument();
    expect(screen.getByText(unrelated.filename)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', signedUrl(unrelated.storage_path));
  });
});
