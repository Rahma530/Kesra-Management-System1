// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_MAX_FILE_SIZE_BYTES } from '../lib/clientContracts';
import type { ClientContractRecord } from '../types/database';
import { ClientContractsPanel } from './ClientContractsPanel';

const { from, createSignedUrl } = vi.hoisted(() => ({ from: vi.fn(), createSignedUrl: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { storage: { from } } }));

const signedUrl = 'https://signed.example/contract.pdf';
const contract: ClientContractRecord = {
  id: 'contract-1',
  client_id: 'client-1',
  filename: 'contract.pdf',
  storage_path: 'client-1/contract.pdf',
  file_size: 2048,
  mime_type: 'application/pdf',
  uploaded_by: 'uploader-1',
  uploaded_at: '2026-12-10T09:00:00Z',
};

function renderPanel(overrides: Partial<Parameters<typeof ClientContractsPanel>[0]> = {}) {
  const onUpload = vi.fn<(clientId: string, file: File) => Promise<void>>().mockResolvedValue(undefined);
  const onDelete = vi.fn<(contractId: string) => Promise<void>>().mockResolvedValue(undefined);
  const view = render(
    <ClientContractsPanel
      clientId="client-1"
      contracts={[]}
      users={[]}
      canUpload
      onUpload={onUpload}
      onDelete={onDelete}
      {...overrides}
    />,
  );
  return { ...view, onUpload, onDelete };
}

function selectFile(container: HTMLElement, file: File) {
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
}

beforeEach(() => {
  from.mockReset().mockReturnValue({ createSignedUrl });
  createSignedUrl.mockReset().mockResolvedValue({ data: { signedUrl } });
});

describe('ClientContractsPanel', () => {
  it('shows the empty state when the client has no contracts', async () => {
    await act(async () => { renderPanel(); });

    expect(screen.getByText('No contract document uploaded yet.')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(from).not.toHaveBeenCalled();
  });

  it('lists only this client’s contracts, newest first, with their count and metadata', async () => {
    const newer = {
      ...contract,
      id: 'contract-2',
      filename: 'amendment.pdf',
      storage_path: 'client-1/amendment.pdf',
      uploaded_by: 'missing-user',
      uploaded_at: '2026-12-11T09:00:00Z',
      file_size: 1024,
    };
    await act(async () => {
      renderPanel({
        contracts: [contract, { ...contract, id: 'other', client_id: 'client-2', filename: 'other.pdf' }, newer],
        users: [{ id: 'uploader-1', name: 'Sara', role: 'executive', auth_id: 'sara-auth' }],
      });
    });

    expect(screen.getAllByText(/\.pdf$/).map((item) => item.textContent)).toEqual(['amendment.pdf', 'contract.pdf']);
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Sara • 2.0 KB • 2026-12-10')).toBeInTheDocument();
    expect(screen.getByText('Unknown • 1.0 KB • 2026-12-11')).toBeInTheDocument();
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });

  it('signs downloads from the private bucket for five minutes', async () => {
    renderPanel({ contracts: [contract] });

    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href', signedUrl));
    expect(from).toHaveBeenCalledWith('client-contracts');
    expect(createSignedUrl).toHaveBeenCalledWith(contract.storage_path, 300);
  });

  it('blocks download navigation while the signed URL is pending', () => {
    createSignedUrl.mockReturnValue(new Promise(() => {}));
    renderPanel({ contracts: [contract] });

    const link = screen.getByTitle('Download');
    expect(link).not.toHaveAttribute('href');
    expect(fireEvent.click(link)).toBe(false);
  });

  it('keeps downloads available in read-only mode and hides upload and delete controls', async () => {
    const { container } = renderPanel({ contracts: [contract], canUpload: false });

    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href', signedUrl));
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload Signed Contract' })).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });

  it('passes the selected contract ID to the delete callback when allowed', async () => {
    const { onDelete } = renderPanel({ contracts: [contract] });
    await waitFor(() => expect(screen.getByTitle('Download')).toHaveAttribute('href', signedUrl));

    fireEvent.click(screen.getByTitle('Delete'));

    expect(onDelete).toHaveBeenCalledExactlyOnceWith(contract.id);
  });

  it('opens the file picker and ignores an empty selection', async () => {
    const { container, onUpload } = renderPanel();
    const input = container.querySelector('input[type="file"]')!;
    const onPickerClick = vi.fn();
    input.addEventListener('click', onPickerClick);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload Signed Contract' }));
      fireEvent.change(input, { target: { files: [] } });
    });

    expect(onPickerClick).toHaveBeenCalledTimes(1);
    expect(onUpload).not.toHaveBeenCalled();
  });

  it.each(['text/plain', ''])('rejects unsupported file types (%j)', async (type) => {
    const { container, onUpload } = renderPanel();

    await act(async () => { selectFile(container, new File(['content'], 'file.txt', { type })); });

    expect(screen.getByText(`File type not allowed (${type || 'unknown'}). Allowed: PDF, Word documents, or scanned images.`)).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('rejects files one byte over 20 MB', async () => {
    const { container, onUpload } = renderPanel();
    const file = new File([], 'large.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: CONTRACT_MAX_FILE_SIZE_BYTES + 1 });

    await act(async () => { selectFile(container, file); });

    expect(screen.getByText(/File too large.*limit is 20MB/)).toBeInTheDocument();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('accepts a PDF at the size limit, clears validation errors, and disables upload while processing', async () => {
    const { container, onUpload } = renderPanel();
    let finishUpload!: () => void;
    onUpload.mockReturnValueOnce(new Promise<void>((resolve) => { finishUpload = resolve; }));
    const file = new File([], 'contract.pdf', { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: CONTRACT_MAX_FILE_SIZE_BYTES });

    await act(async () => { selectFile(container, new File([], 'invalid.txt')); });
    expect(screen.getByText(/File type not allowed/)).toBeInTheDocument();
    selectFile(container, file);

    expect(onUpload).toHaveBeenCalledExactlyOnceWith('client-1', file);
    expect(screen.queryByText(/File type not allowed/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Uploading...' })).toBeDisabled();

    await act(async () => { finishUpload(); });
    expect(screen.getByRole('button', { name: 'Upload Signed Contract' })).toBeEnabled();
  });

  it('shows an upload failure and enables the upload control again', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { container, onUpload } = renderPanel();
      const uploadError = new Error('Upload failed in storage');
      onUpload.mockRejectedValueOnce(uploadError);

      await act(async () => { selectFile(container, new File([], 'contract.pdf', { type: 'application/pdf' })); });

      expect(screen.getByText('Upload failed.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Upload Signed Contract' })).toBeEnabled();
      expect(errorLog).toHaveBeenCalledWith(uploadError);
    } finally {
      errorLog.mockRestore();
    }
  });
});
