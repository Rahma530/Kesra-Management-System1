import { describe, expect, it } from 'vitest';
import { BRIEF_ATTACHMENT_ALLOWED_MIME_TYPES, BRIEF_ATTACHMENT_MAX_FILE_SIZE_BYTES, formatBriefAttachmentFileSize } from './briefAttachments';

describe('BRIEF_ATTACHMENT_ALLOWED_MIME_TYPES / MAX_FILE_SIZE', () => {
  it('allows PDF, Office documents, and the expanded image set (incl. HEIC/HEIF)', () => {
    expect(BRIEF_ATTACHMENT_ALLOWED_MIME_TYPES).toContain('application/pdf');
    expect(BRIEF_ATTACHMENT_ALLOWED_MIME_TYPES).toContain('application/vnd.ms-excel');
    expect(BRIEF_ATTACHMENT_ALLOWED_MIME_TYPES).toContain('image/heic');
    expect(BRIEF_ATTACHMENT_ALLOWED_MIME_TYPES).toContain('image/heif');
  });

  it('caps at 20MB', () => {
    expect(BRIEF_ATTACHMENT_MAX_FILE_SIZE_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe('formatBriefAttachmentFileSize', () => {
  it('formats bytes, KB, and MB', () => {
    expect(formatBriefAttachmentFileSize(999)).toBe('999 B');
    expect(formatBriefAttachmentFileSize(2048)).toBe('2.0 KB');
    expect(formatBriefAttachmentFileSize(10 * 1024 * 1024)).toBe('10.0 MB');
  });
});
