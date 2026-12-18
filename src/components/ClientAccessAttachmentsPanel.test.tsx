// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ClientAccessAttachmentsPanel } from './ClientAccessAttachmentsPanel';
import type { ClientAccessAttachmentRecord } from '../types/database';

// New test file: ClientAccessAttachmentsPanel.tsx (208 lines) — next-largest untested file
// after ImportDataModal.tsx finished. Confirmed standalone (mocked as a stub child in
// ClientDashboard.test.tsx). Mocks `../lib/supabase` for supabase.storage.from(...).createSignedUrl,
// same pattern as ClientMeetingsPanel.test.tsx from earlier this session.
const createSignedUrlMock = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({ createSignedUrl: createSignedUrlMock }),
    },
  },
}));

function attachment(overrides: Partial<ClientAccessAttachmentRecord> = {}): ClientAccessAttachmentRecord {
  return {
    id: 'a1',
    client_id: 'c1',
    filename: 'national-id.pdf',
    label: null,
    storage_path: 'c1/national-id.pdf',
    file_size: 2048,
    uploaded_at: '2026-06-10T10:00:00Z',
    uploaded_by: 'u1',
    ...overrides,
  } as ClientAccessAttachmentRecord;
}

function baseProps(overrides: Partial<Parameters<typeof ClientAccessAttachmentsPanel>[0]> = {}) {
  return {
    clientId: 'c1',
    canUpload: true,
    onFetch: vi.fn().mockResolvedValue([]),
    onUpload: vi.fn(),
    onDelete: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  createSignedUrlMock.mockReset();
  createSignedUrlMock.mockResolvedValue({ data: { signedUrl: 'https://signed.example/file' } });
});

describe('ClientAccessAttachmentsPanel — loading and list', () => {
  it('shows a loading state, then the empty-state message when there are no attachments', async () => {
    render(<ClientAccessAttachmentsPanel {...baseProps()} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());
  });

  it('shows an error message when onFetch rejects', async () => {
    const onFetch = vi.fn().mockRejectedValue(new Error('boom'));
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch })} />);
    await waitFor(() => expect(screen.getByText('Unable to load attachments.')).toBeInTheDocument());
  });

  it('lists attachments newest-first, with label-or-filename and size/date caption', async () => {
    const onFetch = vi.fn().mockResolvedValue([
      attachment({ id: 'a1', filename: 'old.pdf', uploaded_at: '2026-06-01T00:00:00Z', file_size: 1024 }),
      attachment({ id: 'a2', label: 'Passport', filename: 'new.pdf', uploaded_at: '2026-06-15T00:00:00Z', file_size: 2048 }),
    ]);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch })} />);
    await waitFor(() => expect(screen.getByText('Passport')).toBeInTheDocument());

    const rows = screen.getAllByText(/Passport|old\.pdf/);
    expect(rows[0]).toHaveTextContent('Passport'); // newest-first
    expect(screen.getByText('1.0 KB • 2026-06-01')).toBeInTheDocument();
    expect(screen.getByText('2.0 KB • 2026-06-15')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument(); // count badge
  });

  it('refreshes the list when the Refresh button is clicked', async () => {
    const onFetch = vi.fn().mockResolvedValue([]);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch })} />);
    await waitFor(() => expect(onFetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTitle('Refresh'));
    await waitFor(() => expect(onFetch).toHaveBeenCalledTimes(2));
  });
});

describe('ClientAccessAttachmentsPanel — signed download links', () => {
  it('wires the signed URL into the Download link once resolved', async () => {
    const onFetch = vi.fn().mockResolvedValue([attachment()]);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href', 'https://signed.example/file'));
    expect(createSignedUrlMock).toHaveBeenCalledWith('c1/national-id.pdf', 300);
  });

  it('prevents navigation on the Download link when no signed URL has resolved yet', async () => {
    createSignedUrlMock.mockReturnValue(new Promise(() => {})); // never resolves
    const onFetch = vi.fn().mockResolvedValue([attachment()]);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toBeInTheDocument());
    const link = screen.getByTitle('Download');
    expect(link).not.toHaveAttribute('href');
    const clickEvent = fireEvent.click(link);
    expect(clickEvent).toBe(false); // preventDefault called -> event considered cancelled
  });
});

describe('ClientAccessAttachmentsPanel — upload gating (canUpload)', () => {
  it('hides the Add Attachment button and Delete buttons when canUpload is false', async () => {
    const onFetch = vi.fn().mockResolvedValue([attachment()]);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, canUpload: false })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toBeInTheDocument());
    expect(screen.queryByText('Add Attachment')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
  });

  it('shows the Add Attachment button and a Delete button per row when canUpload is true', async () => {
    const onFetch = vi.fn().mockResolvedValue([attachment()]);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch })} />);
    await waitFor(() => expect(screen.getByText('Add Attachment')).toBeInTheDocument());
    expect(screen.getByTitle('Delete')).toBeInTheDocument();
  });
});

describe('ClientAccessAttachmentsPanel — upload validation and flow', () => {
  function getFileInput(container: HTMLElement) {
    return container.querySelector('input[type="file"]') as HTMLInputElement;
  }

  it('rejects a disallowed file type and shows the rejected MIME type in the message', async () => {
    const onFetch = vi.fn().mockResolvedValue([]);
    const onUpload = vi.fn();
    const { container } = render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onUpload })} />);
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());

    const file = new File(['data'], 'resume.docx', { type: 'application/msword' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });

    expect(await screen.findByText('File type not allowed (application/msword). Allowed: PDF, JPEG, PNG, WEBP.')).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('rejects a file over the 10MB size limit', async () => {
    const onFetch = vi.fn().mockResolvedValue([]);
    const onUpload = vi.fn();
    const { container } = render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onUpload })} />);
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());

    const bigFile = new File(['data'], 'id.png', { type: 'image/png' });
    Object.defineProperty(bigFile, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.change(getFileInput(container), { target: { files: [bigFile] } });

    expect(await screen.findByText('File too large (11.0 MB) — the limit is 10MB.')).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('uploads a valid file, appends it to the list, and shows the uploading state meanwhile', async () => {
    const onFetch = vi.fn().mockResolvedValue([]);
    let resolveUpload: (v: ClientAccessAttachmentRecord) => void;
    const onUpload = vi.fn(
      () => new Promise<ClientAccessAttachmentRecord>((resolve) => { resolveUpload = resolve; })
    );
    const { container } = render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onUpload })} />);
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());

    const file = new File(['data'], 'id.png', { type: 'image/png' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });

    expect(await screen.findByText('Uploading...')).toBeInTheDocument();
    expect(onUpload).toHaveBeenCalledWith('c1', file, null);

    resolveUpload!(attachment({ id: 'new-1', filename: 'id.png' }));
    await waitFor(() => expect(screen.getByText('id.png')).toBeInTheDocument());
    expect(screen.getByText('Add Attachment')).toBeInTheDocument(); // back to idle label
  });

  it('shows "Upload failed." when onUpload rejects', async () => {
    const onFetch = vi.fn().mockResolvedValue([]);
    const onUpload = vi.fn().mockRejectedValue(new Error('network error'));
    const { container } = render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onUpload })} />);
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());

    const file = new File(['data'], 'id.jpg', { type: 'image/jpeg' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });

    expect(await screen.findByText('Upload failed.')).toBeInTheDocument();
  });

  it('does nothing when the file input fires with no file selected', async () => {
    const onFetch = vi.fn().mockResolvedValue([]);
    const onUpload = vi.fn();
    const { container } = render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onUpload })} />);
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());

    fireEvent.change(getFileInput(container), { target: { files: [] } });
    expect(onUpload).not.toHaveBeenCalled();
  });
});

describe('ClientAccessAttachmentsPanel — delete', () => {
  it('removes an attachment from the list on successful delete', async () => {
    const onFetch = vi.fn().mockResolvedValue([attachment({ id: 'a1', filename: 'id.pdf' })]);
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onDelete })} />);
    await waitFor(() => expect(screen.getByText('id.pdf')).toBeInTheDocument());

    fireEvent.click(screen.getByTitle('Delete'));
    expect(onDelete).toHaveBeenCalledWith('c1', 'a1', 'c1/national-id.pdf');
    await waitFor(() => expect(screen.getByText('No files attached yet.')).toBeInTheDocument());
  });

  it('shows an error message and keeps the attachment when delete rejects', async () => {
    const onFetch = vi.fn().mockResolvedValue([attachment({ id: 'a1', filename: 'id.pdf' })]);
    const onDelete = vi.fn().mockRejectedValue(new Error('denied'));
    render(<ClientAccessAttachmentsPanel {...baseProps({ onFetch, onDelete })} />);
    await waitFor(() => expect(screen.getByText('id.pdf')).toBeInTheDocument());

    fireEvent.click(screen.getByTitle('Delete'));
    expect(await screen.findByText('Unable to remove this attachment.')).toBeInTheDocument();
    expect(screen.getByText('id.pdf')).toBeInTheDocument();
  });
});
