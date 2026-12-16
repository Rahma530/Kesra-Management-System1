import { describe, expect, it } from 'vitest';
import { formatTaskAttachmentSize, TASK_ATTACHMENT_MAX_BYTES, validateTaskAttachmentFile } from './taskAttachmentValidation';

function fakeFile(type: string, size: number): File {
  // jsdom isn't loaded for this file (plain node environment is enough — File is a real Node
  // global since Node 20), but a Blob-constructed File's .size equals the byte length of its
  // content, so pad content to hit an exact target size rather than relying on a File constructor
  // option that doesn't exist.
  return new File([new Uint8Array(size)], 'file', { type });
}

describe('formatTaskAttachmentSize', () => {
  it('formats bytes, kilobytes, and megabytes at their own thresholds', () => {
    expect(formatTaskAttachmentSize(500)).toBe('500 B');
    expect(formatTaskAttachmentSize(1024)).toBe('1.0 KB');
    expect(formatTaskAttachmentSize(1536)).toBe('1.5 KB');
    expect(formatTaskAttachmentSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatTaskAttachmentSize(5 * 1024 * 1024)).toBe('5.0 MB');
  });
});

describe('validateTaskAttachmentFile', () => {
  it('accepts an allowed type under the size limit', () => {
    expect(validateTaskAttachmentFile(fakeFile('image/png', 1024))).toBeNull();
    expect(validateTaskAttachmentFile(fakeFile('video/mp4', 1024))).toBeNull();
  });

  it('rejects a disallowed MIME type by name', () => {
    const result = validateTaskAttachmentFile(fakeFile('application/x-executable', 1024));
    expect(result).toContain('File type not allowed');
    expect(result).toContain('application/x-executable');
  });

  it('labels a missing/empty MIME type as "unknown"', () => {
    expect(validateTaskAttachmentFile(fakeFile('', 1024))).toContain('unknown');
  });

  it('rejects a file over the 50MB limit even with an allowed type', () => {
    const result = validateTaskAttachmentFile(fakeFile('image/png', TASK_ATTACHMENT_MAX_BYTES + 1));
    expect(result).toContain('File too large');
    expect(result).toContain('50MB');
  });

  it('accepts a file exactly at the size limit', () => {
    expect(validateTaskAttachmentFile(fakeFile('image/png', TASK_ATTACHMENT_MAX_BYTES))).toBeNull();
  });
});
