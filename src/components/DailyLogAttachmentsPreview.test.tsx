// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskAttachmentRecord } from '../types/database';
import { DailyLogAttachmentsPreview } from './DailyLogAttachmentsPreview';

type SignedUrlResult = { data: { signedUrl: string } | null };
const { from, createSignedUrl } = vi.hoisted(() => ({
  from: vi.fn(),
  createSignedUrl: vi.fn<(path: string, expiresIn: number) => Promise<SignedUrlResult>>(),
}));
vi.mock('../lib/supabase', () => ({ supabase: { storage: { from } } }));

function attachment(filename: string, taskId: string, mimeType: string): TaskAttachmentRecord {
  return {
    id: filename,
    filename,
    task_id: taskId,
    storage_path: `${taskId}/${filename}`,
    mime_type: mimeType,
    file_size: 2048,
    uploaded_by: 'user-1',
    uploaded_at: '2026-12-18T10:00:00Z',
  };
}

const image = attachment('screenshot.png', 'task-1', 'image/png');
const pdf = attachment('summary.pdf', 'task-2', 'application/pdf');
const video = attachment('demo.mp4', 'task-2', 'video/mp4');
const unrelated = attachment('unrelated.pdf', 'task-3', 'application/pdf');

function signedUrl(path: string) {
  return `https://signed.example/${path}?signature=test`;
}

function pendingUrl() {
  let resolve!: (value: SignedUrlResult) => void;
  const promise = new Promise<SignedUrlResult>((finish) => { resolve = finish; });
  return { promise, resolve };
}

beforeEach(() => {
  from.mockReset().mockReturnValue({ createSignedUrl });
  createSignedUrl.mockReset().mockImplementation(async (path) => ({ data: { signedUrl: signedUrl(path) } }));
});

describe('DailyLogAttachmentsPreview', () => {
  it.each([
    { taskIds: [], taskAttachments: [image] },
    { taskIds: ['task-1'], taskAttachments: [unrelated] },
  ])('renders nothing and skips storage when there are no linked attachments ($taskIds)', (props) => {
    const { container } = render(<DailyLogAttachmentsPreview {...props} />);

    expect(container).toBeEmptyDOMElement();
    expect(from).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('shows and signs only attachments from the linked tasks in the private bucket', async () => {
    render(<DailyLogAttachmentsPreview taskIds={['task-1', 'task-2']} taskAttachments={[image, unrelated, pdf, video]} />);

    const links = await screen.findAllByRole('link');
    expect(screen.getByText('Attachments from linked tasks:')).toBeInTheDocument();
    expect(links.map((link) => link.getAttribute('title'))).toEqual([image.filename, pdf.filename, video.filename]);
    expect(screen.queryByTitle(unrelated.filename)).not.toBeInTheDocument();
    expect(from.mock.calls).toEqual([['task-attachments'], ['task-attachments'], ['task-attachments']]);
    expect(createSignedUrl.mock.calls).toEqual([
      [image.storage_path, 300], [pdf.storage_path, 300], [video.storage_path, 300],
    ]);
  });

  it('keeps the image placeholder unclickable until signing finishes, then uses the signed URL for the thumbnail and link', async () => {
    const pending = pendingUrl();
    createSignedUrl.mockReturnValueOnce(pending.promise);
    render(<DailyLogAttachmentsPreview taskIds={['task-1']} taskAttachments={[image]} />);

    const link = screen.getByTitle(image.filename);
    expect(link).not.toHaveAttribute('href');
    expect(within(link).queryByRole('img')).not.toBeInTheDocument();
    expect(fireEvent.click(link)).toBe(false);

    const url = signedUrl(image.storage_path);
    await act(async () => { pending.resolve({ data: { signedUrl: url } }); });

    expect(within(link).getByRole('img', { name: image.filename })).toHaveAttribute('src', url);
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it('shows videos and documents as named download links without image thumbnails', async () => {
    render(<DailyLogAttachmentsPreview taskIds={['task-2']} taskAttachments={[pdf, video]} />);

    const documentLink = await screen.findByRole('link', { name: pdf.filename });
    const videoLink = await screen.findByRole('link', { name: video.filename });
    expect(documentLink).toHaveAttribute('href', signedUrl(pdf.storage_path));
    expect(videoLink).toHaveAttribute('href', signedUrl(video.storage_path));
    expect(documentLink.querySelector('.lucide-file-text')).toBeInTheDocument();
    expect(videoLink.querySelector('.lucide-film')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps a file visible without allowing navigation when storage returns no signed URL', async () => {
    const pending = pendingUrl();
    createSignedUrl.mockReturnValueOnce(pending.promise);
    render(<DailyLogAttachmentsPreview taskIds={['task-2']} taskAttachments={[pdf]} />);

    const link = screen.getByTitle(pdf.filename);
    expect(fireEvent.click(link)).toBe(false);
    await act(async () => { pending.resolve({ data: null }); });

    expect(link).toHaveTextContent(pdf.filename);
    expect(link).not.toHaveAttribute('href');
    expect(fireEvent.click(link)).toBe(false);
  });

  it('keeps existing URLs when the same attachments are reordered', async () => {
    const { rerender } = render(<DailyLogAttachmentsPreview taskIds={['task-2']} taskAttachments={[pdf, video]} />);
    await screen.findByRole('link', { name: pdf.filename });

    rerender(<DailyLogAttachmentsPreview taskIds={['task-2']} taskAttachments={[video, pdf]} />);

    expect(screen.getByRole('link', { name: pdf.filename })).toHaveAttribute('href', signedUrl(pdf.storage_path));
    expect(screen.getByRole('link', { name: video.filename })).toHaveAttribute('href', signedUrl(video.storage_path));
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });

  it('ignores an older signing response after the attachment set changes', async () => {
    const older = pendingUrl();
    createSignedUrl.mockReturnValueOnce(older.promise);
    const { rerender } = render(<DailyLogAttachmentsPreview taskIds={['task-1']} taskAttachments={[image, pdf]} />);

    rerender(<DailyLogAttachmentsPreview taskIds={['task-1', 'task-2']} taskAttachments={[image, pdf]} />);
    await screen.findByRole('link', { name: pdf.filename });
    await act(async () => { older.resolve({ data: { signedUrl: 'https://signed.example/stale' } }); });

    expect(screen.getByTitle(image.filename)).toHaveAttribute('href', signedUrl(image.storage_path));
    expect(screen.getByRole('link', { name: pdf.filename })).toHaveAttribute('href', signedUrl(pdf.storage_path));
    expect(createSignedUrl).toHaveBeenCalledTimes(3);
  });

  it('clears prior URLs when linked tasks are removed and signs again when restored', async () => {
    const { rerender } = render(<DailyLogAttachmentsPreview taskIds={['task-2']} taskAttachments={[pdf]} />);
    await screen.findByRole('link', { name: pdf.filename });

    rerender(<DailyLogAttachmentsPreview taskIds={[]} taskAttachments={[pdf]} />);
    expect(screen.queryByTitle(pdf.filename)).not.toBeInTheDocument();

    const renewed = pendingUrl();
    createSignedUrl.mockReturnValueOnce(renewed.promise);
    rerender(<DailyLogAttachmentsPreview taskIds={['task-2']} taskAttachments={[pdf]} />);
    expect(screen.getByTitle(pdf.filename)).not.toHaveAttribute('href');

    const newUrl = 'https://signed.example/renewed';
    await act(async () => { renewed.resolve({ data: { signedUrl: newUrl } }); });
    expect(screen.getByRole('link', { name: pdf.filename })).toHaveAttribute('href', newUrl);
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });
});
