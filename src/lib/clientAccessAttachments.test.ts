import { describe, expect, it } from 'vitest';
import {
  CLIENT_ACCESS_ATTACHMENT_ALLOWED_MIME_TYPES,
  CLIENT_ACCESS_ATTACHMENT_MAX_FILE_SIZE_BYTES,
  formatClientAccessAttachmentFileSize,
} from './clientAccessAttachments';

describe('CLIENT_ACCESS_ATTACHMENT_ALLOWED_MIME_TYPES / MAX_FILE_SIZE', () => {
  it('allows only PDF and a plain image set — no Word documents (unlike brief-attachments/client-contracts)', () => {
    expect(CLIENT_ACCESS_ATTACHMENT_ALLOWED_MIME_TYPES).toEqual(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
  });

  it('caps at 10MB (smaller than brief-attachments\' 20MB, since this is ID/visa photos)', () => {
    expect(CLIENT_ACCESS_ATTACHMENT_MAX_FILE_SIZE_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe('formatClientAccessAttachmentFileSize', () => {
  it('formats bytes, KB, and MB', () => {
    expect(formatClientAccessAttachmentFileSize(100)).toBe('100 B');
    expect(formatClientAccessAttachmentFileSize(4096)).toBe('4.0 KB');
    expect(formatClientAccessAttachmentFileSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});
