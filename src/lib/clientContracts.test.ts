import { describe, expect, it } from 'vitest';
import { CONTRACT_ALLOWED_MIME_TYPES, CONTRACT_MAX_FILE_SIZE_BYTES, formatContractFileSize } from './clientContracts';

describe('CONTRACT_ALLOWED_MIME_TYPES / MAX_FILE_SIZE', () => {
  it('allows PDF, Word documents, and a plain image set', () => {
    expect(CONTRACT_ALLOWED_MIME_TYPES).toEqual([
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  });

  it('caps at 20MB', () => {
    expect(CONTRACT_MAX_FILE_SIZE_BYTES).toBe(20 * 1024 * 1024);
  });
});

describe('formatContractFileSize', () => {
  it('formats bytes, KB, and MB', () => {
    expect(formatContractFileSize(1)).toBe('1 B');
    expect(formatContractFileSize(1500)).toBe('1.5 KB');
    expect(formatContractFileSize(15 * 1024 * 1024)).toBe('15.0 MB');
  });
});
