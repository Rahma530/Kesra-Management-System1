// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TaskAttachmentList } from './TaskAttachmentList';
import type { TaskAttachmentRecord, UserRecord } from '../types/database';

// New test file: TaskAttachmentList.tsx (177 lines) — next-largest untested file after
// OnlineUsersWidget.tsx finished. Confirmed standalone (mocked as a no-op stub in
// CrossTeamTaskBoard.test.tsx). Mocks `../lib/supabase` for supabase.storage.from(...).
// createSignedUrl, same pattern as ClientAccessAttachmentsPanel.test.tsx earlier this session.
const createSignedUrlMock = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({ createSignedUrl: createSignedUrlMock }),
    },
  },
}));

function attachment(overrides: Partial<TaskAttachmentRecord> = {}): TaskAttachmentRecord {
  return {
    id: 'a1',
    task_id: 't1',
    filename: 'spec.pdf',
    mime_type: 'application/pdf',
    storage_path: 't1/spec.pdf',
    file_size: 2048,
    uploaded_by: 'u1',
    uploaded_at: '2026-06-10T10:00:00Z',
    ...overrides,
  } as TaskAttachmentRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof TaskAttachmentList>[0]> = {}) {
  return {
    taskId: 't1',
    attachments: [] as TaskAttachmentRecord[],
    users: [] as UserRecord[],
    currentUserId: 'u1',
    onUpload: vi.fn(),
    onDelete: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  createSignedUrlMock.mockReset();
  createSignedUrlMock.mockResolvedValue({ data: { signedUrl: 'https://signed.example/file' } });
});

describe('TaskAttachmentList — list and scoping', () => {
  it('shows the empty-state message when there are no attachments for this task', () => {
    render(<TaskAttachmentList {...baseProps()} />);
    expect(screen.getByText('No attachments yet.')).toBeInTheDocument();
  });

  it('scopes attachments to the given taskId only', () => {
    const attachments = [attachment({ id: 'a1', task_id: 't1', filename: 'own.pdf' }), attachment({ id: 'a2', task_id: 't2', filename: 'other.pdf' })];
    render(<TaskAttachmentList {...baseProps({ attachments })} />);
    expect(screen.getByText('own.pdf')).toBeInTheDocument();
    expect(screen.queryByText('other.pdf')).not.toBeInTheDocument();
  });

  it('shows the uploader name, "Unknown employee" when the uploader record is missing, and the file size', async () => {
    const attachments = [
      attachment({ id: 'a1', uploaded_by: 'u1', file_size: 2048 }),
      attachment({ id: 'a2', uploaded_by: 'ghost-user', filename: 'ghost.pdf', file_size: 1024 }),
    ];
    render(<TaskAttachmentList {...baseProps({ attachments, users: [user({ id: 'u1', name: 'Sara Agent' })] })} />);
    expect(screen.getByText('Sara Agent • 2.0 KB')).toBeInTheDocument();
    expect(screen.getByText('Unknown employee • 1.0 KB')).toBeInTheDocument();
  });

  it('shows "Unknown" when uploaded_by itself is null', () => {
    const attachments = [attachment({ uploaded_by: null as any })];
    render(<TaskAttachmentList {...baseProps({ attachments })} />);
    expect(screen.getByText(/^Unknown •/)).toBeInTheDocument();
  });
});

describe('TaskAttachmentList — signed download links and image previews', () => {
  it('wires the signed URL into the Download link once resolved', async () => {
    const attachments = [attachment()];
    render(<TaskAttachmentList {...baseProps({ attachments })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href', 'https://signed.example/file'));
    expect(createSignedUrlMock).toHaveBeenCalledWith('t1/spec.pdf', 300);
  });

  it('prevents navigation on the Download link when no signed URL has resolved yet', async () => {
    createSignedUrlMock.mockReturnValue(new Promise(() => {})); // never resolves
    render(<TaskAttachmentList {...baseProps({ attachments: [attachment()] })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toBeInTheDocument());
    const link = screen.getByTitle('Download');
    expect(link).not.toHaveAttribute('href');
    const clickEvent = fireEvent.click(link);
    expect(clickEvent).toBe(false); // preventDefault called -> event considered cancelled
  });

  it('renders an <img> preview for an image attachment once its signed URL resolves', async () => {
    const attachments = [attachment({ mime_type: 'image/png', filename: 'photo.png' })];
    render(<TaskAttachmentList {...baseProps({ attachments })} />);
    await waitFor(() => expect(screen.getByAltText('photo.png')).toHaveAttribute('src', 'https://signed.example/file'));
  });

  it('falls back to a generic file icon (no <img>) for a non-image attachment', async () => {
    const attachments = [attachment({ mime_type: 'application/pdf', filename: 'doc.pdf' })];
    render(<TaskAttachmentList {...baseProps({ attachments })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href'));
    expect(screen.queryByAltText('doc.pdf')).not.toBeInTheDocument();
  });
});

describe('TaskAttachmentList — delete gating', () => {
  it('shows a Delete button only for the current user\'s own attachment', async () => {
    const attachments = [attachment({ id: 'a1', uploaded_by: 'u1' }), attachment({ id: 'a2', uploaded_by: 'someone-else', filename: 'theirs.pdf' })];
    render(<TaskAttachmentList {...baseProps({ attachments, currentUserId: 'u1' })} />);
    await waitFor(() => expect(screen.getAllByTitle('Download')).toHaveLength(2));
    expect(screen.getAllByTitle('Delete')).toHaveLength(1);
  });

  it('calls onDelete with the attachment id when Delete is clicked', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(<TaskAttachmentList {...baseProps({ attachments: [attachment({ id: 'a1', uploaded_by: 'u1' })], onDelete })} />);
    await waitFor(() => expect(screen.getByTitle('Delete')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle('Delete'));
    expect(onDelete).toHaveBeenCalledWith('a1');
  });
});

describe('TaskAttachmentList — upload validation and flow', () => {
  function getFileInput(container: HTMLElement) {
    return container.querySelector('input[type="file"]') as HTMLInputElement;
  }

  it('rejects a disallowed file type, showing the rejected MIME type in the message', async () => {
    const onUpload = vi.fn();
    const { container } = render(<TaskAttachmentList {...baseProps({ onUpload })} />);
    const file = new File(['data'], 'script.exe', { type: 'application/x-msdownload' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });
    expect(await screen.findByText(/File type not allowed \(application\/x-msdownload\)/)).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('rejects a file over the 50MB size limit', async () => {
    const onUpload = vi.fn();
    const { container } = render(<TaskAttachmentList {...baseProps({ onUpload })} />);
    const bigFile = new File(['data'], 'video.mp4', { type: 'video/mp4' });
    Object.defineProperty(bigFile, 'size', { value: 51 * 1024 * 1024 });
    fireEvent.change(getFileInput(container), { target: { files: [bigFile] } });
    expect(await screen.findByText('File too large (51.0 MB) — the limit is 50MB.')).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('uploads a valid file, showing the uploading state meanwhile', async () => {
    let resolveUpload: () => void;
    const onUpload = vi.fn(() => new Promise<void>((resolve) => { resolveUpload = resolve; }));
    const { container } = render(<TaskAttachmentList {...baseProps({ onUpload })} />);
    const file = new File(['data'], 'brief.pdf', { type: 'application/pdf' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });

    expect(await screen.findByText('Uploading...')).toBeInTheDocument();
    expect(onUpload).toHaveBeenCalledWith('t1', file);

    resolveUpload!();
    await waitFor(() => expect(screen.getByText('Attach File')).toBeInTheDocument());
  });

  it('shows "Upload failed." when onUpload rejects', async () => {
    const onUpload = vi.fn().mockRejectedValue(new Error('network error'));
    const { container } = render(<TaskAttachmentList {...baseProps({ onUpload })} />);
    const file = new File(['data'], 'brief.pdf', { type: 'application/pdf' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });
    expect(await screen.findByText('Upload failed.')).toBeInTheDocument();
  });

  it('does nothing when the file input fires with no file selected', () => {
    const onUpload = vi.fn();
    const { container } = render(<TaskAttachmentList {...baseProps({ onUpload })} />);
    fireEvent.change(getFileInput(container), { target: { files: [] } });
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('clears a previous error once a valid file is selected afterwards', async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const { container } = render(<TaskAttachmentList {...baseProps({ onUpload })} />);
    const badFile = new File(['data'], 'script.exe', { type: 'application/x-msdownload' });
    fireEvent.change(getFileInput(container), { target: { files: [badFile] } });
    expect(await screen.findByText(/File type not allowed/)).toBeInTheDocument();

    const goodFile = new File(['data'], 'brief.pdf', { type: 'application/pdf' });
    fireEvent.change(getFileInput(container), { target: { files: [goodFile] } });
    await waitFor(() => expect(screen.queryByText(/File type not allowed/)).not.toBeInTheDocument());
  });
});
