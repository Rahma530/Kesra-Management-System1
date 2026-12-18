// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BriefAttachmentsPanel } from './BriefAttachmentsPanel';
import type { BriefAttachmentRecord, UserRecord } from '../types/database';

// New test file: BriefAttachmentsPanel.tsx (170 lines) — next-largest untested file after
// ClientPortalApp.tsx finished. Confirmed standalone (mocked as a stub in both
// ClientDashboard.test.tsx and ServiceBriefsRoutingView.test.tsx). Mocks `../lib/supabase` for
// supabase.storage.from(...).createSignedUrl, same pattern as ClientAccessAttachmentsPanel.test.tsx
// and TaskAttachmentList.test.tsx earlier this session.
const createSignedUrlMock = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({ createSignedUrl: createSignedUrlMock }),
    },
  },
}));

function attachment(overrides: Partial<BriefAttachmentRecord> = {}): BriefAttachmentRecord {
  return {
    id: 'a1',
    brief_id: 'b1',
    filename: 'moodboard.pdf',
    storage_path: 'b1/moodboard.pdf',
    file_size: 2048,
    uploaded_by: 'u1',
    uploaded_at: '2026-06-10T10:00:00Z',
    ...overrides,
  } as BriefAttachmentRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Agent', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof BriefAttachmentsPanel>[0]> = {}) {
  return {
    briefId: 'b1',
    attachments: [] as BriefAttachmentRecord[],
    users: [] as UserRecord[],
    canUpload: true,
    onUpload: vi.fn(),
    onDelete: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  createSignedUrlMock.mockReset();
  createSignedUrlMock.mockResolvedValue({ data: { signedUrl: 'https://signed.example/file' } });
});

describe('BriefAttachmentsPanel — list and scoping', () => {
  it('shows the empty-state message and a "0" count when there are no attachments for this brief', () => {
    render(<BriefAttachmentsPanel {...baseProps()} />);
    expect(screen.getByText('No files attached to this brief yet.')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('scopes attachments to the given briefId only', () => {
    const attachments = [attachment({ id: 'a1', brief_id: 'b1', filename: 'own.pdf' }), attachment({ id: 'a2', brief_id: 'b2', filename: 'other.pdf' })];
    render(<BriefAttachmentsPanel {...baseProps({ attachments })} />);
    expect(screen.getByText('own.pdf')).toBeInTheDocument();
    expect(screen.queryByText('other.pdf')).not.toBeInTheDocument();
  });

  it('sorts attachments newest-first and shows the count', () => {
    const attachments = [
      attachment({ id: 'a1', filename: 'old.pdf', uploaded_at: '2026-06-01T00:00:00Z' }),
      attachment({ id: 'a2', filename: 'new.pdf', uploaded_at: '2026-06-15T00:00:00Z' }),
    ];
    render(<BriefAttachmentsPanel {...baseProps({ attachments })} />);
    const names = screen.getAllByText(/old\.pdf|new\.pdf/).map((el) => el.textContent);
    expect(names[0]).toBe('new.pdf');
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows the uploader name, "Unknown" fallback, size, and date', () => {
    const attachments = [
      attachment({ id: 'a1', uploaded_by: 'u1', file_size: 2048, uploaded_at: '2026-06-10T10:00:00Z' }),
      attachment({ id: 'a2', uploaded_by: 'ghost-user', filename: 'ghost.pdf', file_size: 1024, uploaded_at: '2026-06-12T10:00:00Z' }),
    ];
    render(<BriefAttachmentsPanel {...baseProps({ attachments, users: [user({ id: 'u1', name: 'Sara Agent' })] })} />);
    expect(screen.getByText('Sara Agent • 2.0 KB • 2026-06-10')).toBeInTheDocument();
    expect(screen.getByText('Unknown • 1.0 KB • 2026-06-12')).toBeInTheDocument();
  });
});

describe('BriefAttachmentsPanel — signed download links', () => {
  it('wires the signed URL into the Download link once resolved', async () => {
    render(<BriefAttachmentsPanel {...baseProps({ attachments: [attachment()] })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href', 'https://signed.example/file'));
    expect(createSignedUrlMock).toHaveBeenCalledWith('b1/moodboard.pdf', 300);
  });

  it('prevents navigation on the Download link when no signed URL has resolved yet', async () => {
    createSignedUrlMock.mockReturnValue(new Promise(() => {})); // never resolves
    render(<BriefAttachmentsPanel {...baseProps({ attachments: [attachment()] })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toBeInTheDocument());
    const link = screen.getByTitle('Download');
    expect(link).not.toHaveAttribute('href');
    const clickEvent = fireEvent.click(link);
    expect(clickEvent).toBe(false); // preventDefault called -> event considered cancelled
  });
});

describe('BriefAttachmentsPanel — canUpload gating', () => {
  it('hides the Add Attachment button and Delete buttons when canUpload is false', async () => {
    render(<BriefAttachmentsPanel {...baseProps({ attachments: [attachment()], canUpload: false })} />);
    await waitFor(() => expect(screen.getByTitle('Download')).toBeInTheDocument());
    expect(screen.queryByText('Add Attachment')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
  });

  it('shows the Add Attachment button and a Delete button per row when canUpload is true', async () => {
    render(<BriefAttachmentsPanel {...baseProps({ attachments: [attachment()] })} />);
    await waitFor(() => expect(screen.getByText('Add Attachment')).toBeInTheDocument());
    expect(screen.getByTitle('Delete')).toBeInTheDocument();
  });

  it('calls onDelete with the attachment id when Delete is clicked', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(<BriefAttachmentsPanel {...baseProps({ attachments: [attachment({ id: 'a1' })], onDelete })} />);
    await waitFor(() => expect(screen.getByTitle('Delete')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle('Delete'));
    expect(onDelete).toHaveBeenCalledWith('a1');
  });
});

describe('BriefAttachmentsPanel — upload validation and flow', () => {
  function getFileInput(container: HTMLElement) {
    return container.querySelector('input[type="file"]') as HTMLInputElement;
  }

  it('rejects a disallowed file type, showing the rejected MIME type in the message', async () => {
    const onUpload = vi.fn();
    const { container } = render(<BriefAttachmentsPanel {...baseProps({ onUpload })} />);
    const file = new File(['data'], 'clip.mp4', { type: 'video/mp4' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });
    expect(await screen.findByText('File type not allowed (video/mp4). Allowed: PDF, Word documents, or images.')).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('rejects a file over the 20MB size limit', async () => {
    const onUpload = vi.fn();
    const { container } = render(<BriefAttachmentsPanel {...baseProps({ onUpload })} />);
    const bigFile = new File(['data'], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(bigFile, 'size', { value: 21 * 1024 * 1024 });
    fireEvent.change(getFileInput(container), { target: { files: [bigFile] } });
    expect(await screen.findByText('File too large (21.0 MB) — the limit is 20MB.')).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('uploads a valid file, showing the uploading state meanwhile', async () => {
    let resolveUpload: () => void;
    const onUpload = vi.fn(() => new Promise<void>((resolve) => { resolveUpload = resolve; }));
    const { container } = render(<BriefAttachmentsPanel {...baseProps({ onUpload })} />);
    const file = new File(['data'], 'brief.pdf', { type: 'application/pdf' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });

    expect(await screen.findByText('Uploading...')).toBeInTheDocument();
    expect(onUpload).toHaveBeenCalledWith('b1', file);

    resolveUpload!();
    await waitFor(() => expect(screen.getByText('Add Attachment')).toBeInTheDocument());
  });

  it('shows "Upload failed." when onUpload rejects', async () => {
    const onUpload = vi.fn().mockRejectedValue(new Error('network error'));
    const { container } = render(<BriefAttachmentsPanel {...baseProps({ onUpload })} />);
    const file = new File(['data'], 'brief.pdf', { type: 'application/pdf' });
    fireEvent.change(getFileInput(container), { target: { files: [file] } });
    expect(await screen.findByText('Upload failed.')).toBeInTheDocument();
  });

  it('does nothing when the file input fires with no file selected', () => {
    const onUpload = vi.fn();
    const { container } = render(<BriefAttachmentsPanel {...baseProps({ onUpload })} />);
    fireEvent.change(getFileInput(container), { target: { files: [] } });
    expect(onUpload).not.toHaveBeenCalled();
  });
});
