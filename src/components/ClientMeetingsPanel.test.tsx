// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ClientMeetingsPanel } from './ClientMeetingsPanel';
import type { ClientRecord, MeetingRecord, UserRecord } from '../types/database';

// New test file: ClientMeetingsPanel.tsx (255 lines) — next-largest untested file after
// ClientPortalView.tsx finished. Confirmed standalone (mocked as a no-op/stub child in
// ClientDashboard.test.tsx; ClientContractsPanel.tsx only mentions it in a comment). Mocks
// `../lib/supabase` for the signed-URL lookup (supabase.storage.from(...).createSignedUrl).

const createSignedUrlMock = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({ createSignedUrl: (...args: any[]) => createSignedUrlMock(...args) }),
    },
  },
}));

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return { id: 'c1', name: 'Kesraa HQ', ...overrides } as ClientRecord;
}

function meeting(overrides: Partial<MeetingRecord> = {}): MeetingRecord {
  return {
    id: 'm1',
    client_id: 'c1',
    meeting_date: '2026-06-01',
    am_agent_id: 'u1',
    recording_url: null,
    transcript_text: null,
    ai_summary_text: null,
    ...overrides,
  } as MeetingRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara AM', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof ClientMeetingsPanel>[0]> = {}) {
  return {
    client: client(),
    meetings: [],
    users: [user()],
    canUpload: true,
    onUploadRecording: vi.fn().mockResolvedValue(undefined),
    onSaveMeetingNotes: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeFile(name: string, type: string, sizeBytes: number): File {
  const file = new File(['x'.repeat(Math.min(sizeBytes, 10))], name, { type });
  Object.defineProperty(file, 'size', { value: sizeBytes });
  return file;
}

beforeEach(() => {
  createSignedUrlMock.mockReset();
  createSignedUrlMock.mockResolvedValue({ data: { signedUrl: 'https://signed.example/url' } });
});

describe('ClientMeetingsPanel — empty state and scoping', () => {
  it('shows the empty-state message when there are no meetings for this client', () => {
    render(<ClientMeetingsPanel {...baseProps({ meetings: [] })} />);
    expect(screen.getByText('No meetings logged yet for this client.')).toBeInTheDocument();
  });

  it('only shows meetings belonging to this client, sorted newest-first', () => {
    const meetings = [
      meeting({ id: 'm1', client_id: 'c1', meeting_date: '2026-06-01' }),
      meeting({ id: 'm2', client_id: 'other', meeting_date: '2026-06-10' }),
      meeting({ id: 'm3', client_id: 'c1', meeting_date: '2026-06-15' }),
    ];
    render(<ClientMeetingsPanel {...baseProps({ meetings })} />);
    const dates = screen.getAllByText(/2026-06-\d{2}/).map((el) => el.textContent);
    expect(dates).toEqual(['2026-06-15', '2026-06-01']);
  });

  it('shows "Logged by Unknown" when am_agent_id does not resolve to a user', () => {
    render(<ClientMeetingsPanel {...baseProps({ meetings: [meeting({ am_agent_id: 'ghost' })], users: [] })} />);
    expect(screen.getByText('Logged by Unknown')).toBeInTheDocument();
  });
});

describe('ClientMeetingsPanel — upload controls', () => {
  it('hides the upload section entirely when canUpload is false', () => {
    render(<ClientMeetingsPanel {...baseProps({ canUpload: false })} />);
    expect(screen.queryByText('Upload Meeting Recording')).not.toBeInTheDocument();
  });

  it('rejects a disallowed file type without calling onUploadRecording', async () => {
    const onUploadRecording = vi.fn();
    render(<ClientMeetingsPanel {...baseProps({ onUploadRecording })} />);
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = makeFile('doc.pdf', 'application/pdf', 1024);
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(screen.getByText(/File type not allowed \(application\/pdf\)/)).toBeInTheDocument();
    expect(onUploadRecording).not.toHaveBeenCalled();
  });

  it('rejects a file over the 200MB size limit without calling onUploadRecording', async () => {
    const onUploadRecording = vi.fn();
    render(<ClientMeetingsPanel {...baseProps({ onUploadRecording })} />);
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const bigFile = makeFile('rec.mp4', 'video/mp4', 201 * 1024 * 1024);
    fireEvent.change(fileInput, { target: { files: [bigFile] } });
    expect(screen.getByText(/File too large/)).toBeInTheDocument();
    expect(onUploadRecording).not.toHaveBeenCalled();
  });

  it('uploads a valid file with the selected meeting date, showing "Uploading..." meanwhile', async () => {
    let resolveUpload: () => void = () => {};
    const onUploadRecording = vi.fn(() => new Promise<void>((resolve) => { resolveUpload = resolve; }));
    render(<ClientMeetingsPanel {...baseProps({ onUploadRecording })} />);
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2026-05-20' } });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const goodFile = makeFile('rec.mp4', 'video/mp4', 1024);
    fireEvent.change(fileInput, { target: { files: [goodFile] } });
    expect(screen.getByText('Uploading...')).toBeInTheDocument();
    resolveUpload();
    await waitFor(() => expect(screen.getByText('Upload Recording')).toBeInTheDocument());
    expect(onUploadRecording).toHaveBeenCalledWith('c1', '2026-05-20', goodFile);
  });

  it('shows "Upload failed." when onUploadRecording rejects', async () => {
    const onUploadRecording = vi.fn().mockRejectedValue(new Error('boom'));
    render(<ClientMeetingsPanel {...baseProps({ onUploadRecording })} />);
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [makeFile('rec.mp4', 'video/mp4', 1024)] } });
    await waitFor(() => expect(screen.getByText('Upload failed.')).toBeInTheDocument());
  });
});

describe('ClientMeetingsPanel — recording download link', () => {
  it('fetches a signed URL for a meeting with a recording and wires it into the Recording link', async () => {
    render(<ClientMeetingsPanel {...baseProps({ meetings: [meeting({ recording_url: 'path/rec.mp4' })] })} />);
    await waitFor(() => expect(createSignedUrlMock).toHaveBeenCalledWith('path/rec.mp4', 300));
    await waitFor(() => expect(screen.getByText('Recording').closest('a')).toHaveAttribute('href', 'https://signed.example/url'));
  });

  it('does not show a Recording link when the meeting has no recording_url', () => {
    render(<ClientMeetingsPanel {...baseProps({ meetings: [meeting({ recording_url: null })] })} />);
    expect(screen.queryByText('Recording')).not.toBeInTheDocument();
  });
});

describe('ClientMeetingsPanel — transcript/summary notes', () => {
  it('prefills the transcript/summary textareas from the meeting record', () => {
    render(
      <ClientMeetingsPanel
        {...baseProps({ meetings: [meeting({ transcript_text: 'Said hello', ai_summary_text: 'Intro call' })] })}
      />
    );
    expect(screen.getByDisplayValue('Said hello')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Intro call')).toBeInTheDocument();
  });

  it('disables "Save Notes" until the draft differs from the saved values, then calls onSaveMeetingNotes', async () => {
    const onSaveMeetingNotes = vi.fn().mockResolvedValue(undefined);
    render(<ClientMeetingsPanel {...baseProps({ meetings: [meeting()], onSaveMeetingNotes })} />);
    const saveButton = () => screen.getByText('Save Notes').closest('button')!;
    expect(saveButton()).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Paste or type the meeting transcript...'), {
      target: { value: 'New transcript' },
    });
    expect(saveButton()).not.toBeDisabled();
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(onSaveMeetingNotes).toHaveBeenCalledWith('m1', { transcript_text: 'New transcript', ai_summary_text: '' })
    );
    // after a successful save the draft is cleared, so the button goes back to disabled
    await waitFor(() => expect(saveButton()).toBeDisabled());
  });

  it('disables both textareas and hides "Save Notes" when canUpload is false', () => {
    render(<ClientMeetingsPanel {...baseProps({ meetings: [meeting()], canUpload: false })} />);
    expect(screen.getByPlaceholderText('Paste or type the meeting transcript...')).toBeDisabled();
    expect(screen.getByPlaceholderText('Key takeaways, decisions, action items...')).toBeDisabled();
    expect(screen.queryByText('Save Notes')).not.toBeInTheDocument();
  });
});
