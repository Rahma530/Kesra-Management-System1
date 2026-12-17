// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MiniChat } from './MiniChat';
import type { UserRecord, ChatDirectoryEntry, ChatMessageRecord, ChatConversationClearRecord } from '../types/database';

// emoji-picker-react renders a heavy real widget (fetches its own emoji data/images) that isn't
// meaningful to exercise in jsdom; mock it so we can just assert MiniChat shows/hides it and wires
// its onEmojiClick callback into the input text.
vi.mock('emoji-picker-react', () => ({
  __esModule: true,
  default: ({ onEmojiClick }: any) => (
    <div data-testid="mock-emoji-picker">
      <button onClick={() => onEmojiClick({ emoji: '😀' })}>😀</button>
    </div>
  ),
  Theme: { LIGHT: 'light', DARK: 'dark' },
}));

// New test file: MiniChat.tsx (750 lines) — the next-largest untested file after
// ClientRegistrationModal.tsx finished. Only used directly in App.tsx (not mocked or embedded
// anywhere else needing its own mock), so this is a standalone test file like most others this
// session. Note: EmojiPicker (emoji-picker-react) only renders once the emoji button is clicked —
// batch 1 never clicks it, so no mock is needed yet.

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara Ahmed', email: 'sara@agency.com', role: 'am_agent', team: 'Account Management', ...overrides } as UserRecord;
}

function directoryEntry(overrides: Partial<ChatDirectoryEntry> = {}): ChatDirectoryEntry {
  return { id: 'u2', name: 'Omar Khaled', role: 'media_buying_agent', last_seen_at: null, ...overrides } as ChatDirectoryEntry;
}

function message(overrides: Partial<ChatMessageRecord> = {}): ChatMessageRecord {
  return {
    id: 'm1',
    sender_id: 'u2',
    receiver_id: 'u1',
    content: 'Hello there',
    is_read: false,
    created_at: '2026-12-10T10:00:00Z',
    attachment_url: null,
    attachment_name: null,
    attachment_type: null,
    ...overrides,
  } as ChatMessageRecord;
}

function baseProps(overrides: Partial<Parameters<typeof MiniChat>[0]> = {}) {
  return {
    currentUser: user(),
    users: [directoryEntry()],
    messages: [],
    conversationClears: [],
    onSendMessage: vi.fn().mockResolvedValue(true),
    onEditMessage: vi.fn().mockResolvedValue(true),
    onDeleteMessage: vi.fn().mockResolvedValue(true),
    onClearConversation: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

function openChat() {
  const buttons = screen.getAllByRole('button');
  fireEvent.click(buttons[buttons.length - 1]); // the FAB is the last button rendered when the panel is closed
}

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  // jsdom doesn't implement scrollIntoView (used by the auto-scroll-to-bottom effect).
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom doesn't implement createObjectURL/revokeObjectURL either (used by the attachment
  // preview flow in handleFileSelect / the preview's remove button).
  (global.URL as any).createObjectURL = vi.fn(() => 'blob:mock-url');
  (global.URL as any).revokeObjectURL = vi.fn();
});

describe('MiniChat — floating button and unread badge', () => {
  it('shows no unread badge when there are no unread messages', () => {
    render(<MiniChat {...baseProps({ messages: [message({ is_read: true })] })} />);
    expect(screen.queryByText('1')).not.toBeInTheDocument();
  });

  it('shows the unread count badge on the FAB for unread messages addressed to the current user', () => {
    render(
      <MiniChat
        {...baseProps({
          messages: [message({ id: 'm1', is_read: false }), message({ id: 'm2', is_read: false })],
        })}
      />
    );
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('caps the badge display at "9+" for more than 9 unread messages', () => {
    const messages = Array.from({ length: 10 }, (_, i) => message({ id: `m${i}`, is_read: false }));
    render(<MiniChat {...baseProps({ messages })} />);
    expect(screen.getByText('9+')).toBeInTheDocument();
  });

  it('opens the chat panel and calls onOpenChange(true) when the FAB is clicked', () => {
    const onOpenChange = vi.fn();
    render(<MiniChat {...baseProps({ onOpenChange })} />);
    openChat();
    expect(screen.getByText('المحادثة الداخلية')).toBeInTheDocument();
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
});

describe('MiniChat — colleague list', () => {
  it('lists every colleague except the current user, and filters by name search', () => {
    const colleagues = [directoryEntry({ id: 'u2', name: 'Omar Khaled' }), directoryEntry({ id: 'u3', name: 'Mona Said' })];
    render(<MiniChat {...baseProps({ users: colleagues })} />);
    openChat();
    expect(screen.getByText('Omar Khaled')).toBeInTheDocument();
    expect(screen.getByText('Mona Said')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('ابحث عن زميل...'), { target: { value: 'mona' } });
    expect(screen.getByText('Mona Said')).toBeInTheDocument();
    expect(screen.queryByText('Omar Khaled')).not.toBeInTheDocument();
  });

  it('shows a per-colleague unread count next to their name in the list', () => {
    const colleagues = [directoryEntry({ id: 'u2', name: 'Omar Khaled' })];
    render(
      <MiniChat
        {...baseProps({
          users: colleagues,
          messages: [message({ sender_id: 'u2', receiver_id: 'u1', is_read: false })],
        })}
      />
    );
    openChat();
    // Both the FAB badge and this colleague's own per-row badge show "1" here.
    expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(2);
  });

  it('calls onOpenConversation with the colleague id when selecting them from the list', () => {
    const onOpenConversation = vi.fn();
    render(<MiniChat {...baseProps({ onOpenConversation })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    expect(onOpenConversation).toHaveBeenCalledWith('u2');
  });
});

describe('MiniChat — conversation view', () => {
  it('shows only messages between the current user and the selected colleague, sorted oldest first', () => {
    const messages = [
      message({ id: 'm1', sender_id: 'u2', receiver_id: 'u1', content: 'Second', created_at: '2026-12-10T12:00:00Z' }),
      message({ id: 'm2', sender_id: 'u1', receiver_id: 'u2', content: 'First', created_at: '2026-12-10T10:00:00Z' }),
      message({ id: 'm3', sender_id: 'u1', receiver_id: 'u3', content: 'Unrelated', created_at: '2026-12-10T11:00:00Z' }),
    ];
    render(<MiniChat {...baseProps({ users: [directoryEntry({ id: 'u2' }), directoryEntry({ id: 'u3', name: 'Third' })], messages })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    const bodyText = document.body.textContent || '';
    expect(bodyText.indexOf('First')).toBeLessThan(bodyText.indexOf('Second'));
    expect(screen.queryByText('Unrelated')).not.toBeInTheDocument();
  });

  it('hides messages cleared before the clear timestamp but keeps ones sent after it', () => {
    const clears: ChatConversationClearRecord[] = [
      { user_id: 'u1', other_user_id: 'u2', cleared_at: '2026-12-10T11:00:00Z' } as ChatConversationClearRecord,
    ];
    const messages = [
      message({ id: 'old', content: 'Old message', created_at: '2026-12-10T10:00:00Z' }),
      message({ id: 'new', content: 'New message', created_at: '2026-12-10T12:00:00Z' }),
    ];
    render(<MiniChat {...baseProps({ messages, conversationClears: clears })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    expect(screen.queryByText('Old message')).not.toBeInTheDocument();
    expect(screen.getByText('New message')).toBeInTheDocument();
  });

  it('sends a message and clears the input on success', async () => {
    const onSendMessage = vi.fn().mockResolvedValue(true);
    render(<MiniChat {...baseProps({ onSendMessage })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    const input = screen.getByPlaceholderText('اكتب رسالتك هنا... و @ للمنشن') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Hi Omar' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledWith('u2', 'Hi Omar', undefined, undefined, undefined, undefined));
    expect(input.value).toBe('');
  });

  it('restores the input text when sending fails', async () => {
    const onSendMessage = vi.fn().mockResolvedValue(false);
    render(<MiniChat {...baseProps({ onSendMessage })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    const input = screen.getByPlaceholderText('اكتب رسالتك هنا... و @ للمنشن') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Will fail' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(input.value).toBe('Will fail'));
  });
});

describe('MiniChat — editing and deleting a message', () => {
  function openDropdownFor(messageText: string) {
    const bubble = screen.getByText(messageText).closest('.group') as HTMLElement;
    fireEvent.click(bubble.querySelector('button')!); // the three-dots menu button
  }

  it('edits a message and calls onEditMessage with the new text', async () => {
    const onEditMessage = vi.fn().mockResolvedValue(true);
    render(
      <MiniChat
        {...baseProps({
          onEditMessage,
          messages: [message({ id: 'm1', sender_id: 'u1', receiver_id: 'u2', content: 'Original text' })],
        })}
      />
    );
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    openDropdownFor('Original text');
    fireEvent.click(screen.getByText('تعديل'));
    const editInput = screen.getByDisplayValue('Original text');
    fireEvent.change(editInput, { target: { value: 'Edited text' } });
    fireEvent.keyDown(editInput, { key: 'Enter' });
    await waitFor(() => expect(onEditMessage).toHaveBeenCalledWith('m1', 'Edited text'));
  });

  it('deletes a message after confirmation', async () => {
    const onDeleteMessage = vi.fn().mockResolvedValue(true);
    render(
      <MiniChat
        {...baseProps({
          onDeleteMessage,
          messages: [message({ id: 'm1', sender_id: 'u1', receiver_id: 'u2', content: 'Delete me' })],
        })}
      />
    );
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    openDropdownFor('Delete me');
    fireEvent.click(screen.getByText('حذف'));
    await waitFor(() => expect(onDeleteMessage).toHaveBeenCalledWith('m1'));
  });

  it('does not delete when the confirmation dialog is declined', () => {
    (window.confirm as any).mockReturnValueOnce(false);
    const onDeleteMessage = vi.fn();
    render(
      <MiniChat
        {...baseProps({
          onDeleteMessage,
          messages: [message({ id: 'm1', sender_id: 'u1', receiver_id: 'u2', content: 'Keep me' })],
        })}
      />
    );
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    openDropdownFor('Keep me');
    fireEvent.click(screen.getByText('حذف'));
    expect(onDeleteMessage).not.toHaveBeenCalled();
  });
});

describe('MiniChat — replying to a message', () => {
  it('shows a reply preview above the input and includes replyToId when sending', async () => {
    const onSendMessage = vi.fn().mockResolvedValue(true);
    render(
      <MiniChat
        {...baseProps({
          onSendMessage,
          messages: [message({ id: 'm1', sender_id: 'u2', receiver_id: 'u1', content: 'Original question' })],
        })}
      />
    );
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    fireEvent.click(screen.getByText('رد'));
    expect(screen.getAllByText('Original question').length).toBe(2); // bubble + reply preview
    const input = screen.getByPlaceholderText('اكتب رسالتك هنا... و @ للمنشن');
    fireEvent.change(input, { target: { value: 'My reply' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledWith('u2', 'My reply', 'm1', undefined, undefined, undefined));
  });
});

describe('MiniChat — attachments', () => {
  it('rejects a file over 10MB with an alert and does not set a preview', () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    render(<MiniChat {...baseProps()} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    const bigFile = new File(['x'], 'huge.png', { type: 'image/png' });
    Object.defineProperty(bigFile, 'size', { value: 11 * 1024 * 1024 });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [bigFile] } });
    expect(alertSpy).toHaveBeenCalledWith('الملف كبير جداً. الحد الأقصى 10 ميجا.');
    expect(screen.queryByAltText('Preview')).not.toBeInTheDocument();
  });

  it('shows an attachment preview after selecting a valid file, and uploads it on send', async () => {
    const onUploadChatAttachment = vi.fn().mockResolvedValue({ url: 'https://files/x.png', name: 'photo.png', type: 'image' });
    const onSendMessage = vi.fn().mockResolvedValue(true);
    render(<MiniChat {...baseProps({ onUploadChatAttachment, onSendMessage })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    const file = new File(['img'], 'photo.png', { type: 'image/png' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(screen.getByText('photo.png')).toBeInTheDocument();
    const sendButton = Array.from(document.querySelectorAll('button')).find((b) => b.querySelector('svg.lucide-send'))!;
    fireEvent.click(sendButton);
    await waitFor(() => expect(onUploadChatAttachment).toHaveBeenCalledWith(file));
    await waitFor(() =>
      expect(onSendMessage).toHaveBeenCalledWith('u2', '', undefined, 'https://files/x.png', 'photo.png', 'image')
    );
  });

  it('removing the attachment preview clears it without sending', () => {
    render(<MiniChat {...baseProps()} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    const file = new File(['img'], 'photo.png', { type: 'image/png' });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });
    expect(screen.getByText('photo.png')).toBeInTheDocument();
    const previewRow = screen.getByText('photo.png').closest('div.flex.items-start') as HTMLElement;
    fireEvent.click(previewRow.querySelector('button')!);
    expect(screen.queryByText('photo.png')).not.toBeInTheDocument();
  });
});

describe('MiniChat — presence indicator', () => {
  it('shows "متصل الآن" for a colleague in onlineUserIds', () => {
    render(<MiniChat {...baseProps({ onlineUserIds: ['u2'] })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    expect(screen.getByText('متصل الآن')).toBeInTheDocument();
  });

  it('shows a recent relative-time string for an offline but recently-seen colleague', () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    render(
      <MiniChat
        {...baseProps({
          users: [directoryEntry({ last_seen_at: fiveMinAgo })],
          onlineUserIds: [],
        })}
      />
    );
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    expect(screen.getByText('نشط منذ 5 دقيقة')).toBeInTheDocument();
  });

  it('shows "غير متصل" for a colleague with no last_seen_at and not online', () => {
    render(<MiniChat {...baseProps({ users: [directoryEntry({ last_seen_at: null })], onlineUserIds: [] })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    expect(screen.getByText('غير متصل')).toBeInTheDocument();
  });
});

describe('MiniChat — emoji picker', () => {
  it('opens the emoji picker on click and inserts the picked emoji into the input', () => {
    render(<MiniChat {...baseProps()} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    expect(screen.queryByTestId('mock-emoji-picker')).not.toBeInTheDocument();
    const smileButton = Array.from(document.querySelectorAll('button')).find((b) => b.querySelector('svg.lucide-smile'))!;
    fireEvent.click(smileButton);
    expect(screen.getByTestId('mock-emoji-picker')).toBeInTheDocument();
    fireEvent.click(screen.getByText('😀'));
    const input = screen.getByPlaceholderText('اكتب رسالتك هنا... و @ للمنشن') as HTMLInputElement;
    expect(input.value).toBe('😀');
  });
});

describe('MiniChat — clear conversation', () => {
  it('asks for confirmation before clearing, and does nothing if declined', async () => {
    (window.confirm as any).mockReturnValueOnce(false);
    const onClearConversation = vi.fn();
    render(<MiniChat {...baseProps({ onClearConversation })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    fireEvent.click(screen.getByTitle('مسح المحادثة'));
    expect(onClearConversation).not.toHaveBeenCalled();
  });

  it('clears the conversation and returns to the colleague list on confirm', async () => {
    const onClearConversation = vi.fn().mockResolvedValue(true);
    render(<MiniChat {...baseProps({ onClearConversation })} />);
    openChat();
    fireEvent.click(screen.getByText('Omar Khaled'));
    fireEvent.click(screen.getByTitle('مسح المحادثة'));
    await waitFor(() => expect(onClearConversation).toHaveBeenCalledWith('u2'));
    await waitFor(() => expect(screen.getByText('المحادثة الداخلية')).toBeInTheDocument());
  });
});
