// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TASK_ATTACHMENT_MAX_BYTES } from '../lib/taskAttachmentValidation';
import type { StagedTaskAttachment } from '../lib/taskOperations';
import { TaskAttachmentPicker } from './TaskAttachmentPicker';

const { sha256ForBlob } = vi.hoisted(() => ({ sha256ForBlob: vi.fn<(file: Blob) => Promise<string>>() }));
vi.mock('../lib/taskCreateRecovery', () => ({ sha256ForBlob }));

const pdf = (name: string) => new File(['PDF'], name, { type: 'application/pdf' });

function renderPicker(initialFiles: StagedTaskAttachment[] = [], disabled = false) {
  let currentFiles = initialFiles;
  function Harness({ disabled }: { disabled: boolean }) {
    const [files, setFiles] = useState(initialFiles);
    currentFiles = files;
    return (
      <>
        <input aria-label="Task title" />
        <TaskAttachmentPicker files={files} onChange={setFiles} disabled={disabled} />
      </>
    );
  }

  const view = render(<Harness disabled={disabled} />);
  const input = view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  return { ...view, input, getFiles: () => currentFiles };
}

function selectFiles(input: HTMLInputElement, ...files: File[]) {
  fireEvent.change(input, { target: { files } });
}

function clipboardFile(file: File) {
  return { kind: 'file', type: file.type, getAsFile: () => file };
}

beforeEach(() => {
  sha256ForBlob.mockReset().mockResolvedValue('verified-digest');
});

describe('TaskAttachmentPicker', () => {
  it('opens the multiple-file picker and leaves staging alone when no file is selected', () => {
    const { input, getFiles } = renderPicker();
    const onPickerClick = vi.fn();
    input.addEventListener('click', onPickerClick);

    fireEvent.click(screen.getByRole('button', { name: 'Add attachments' }));
    selectFiles(input);

    expect(input.multiple).toBe(true);
    expect(onPickerClick).toHaveBeenCalledTimes(1);
    expect(getFiles()).toEqual([]);
    expect(sha256ForBlob).not.toHaveBeenCalled();
  });

  it('displays staged filenames and sizes and removes only the selected attachment', () => {
    const original = { id: 'original', file: pdf('original.pdf'), sha256: 'original-digest' };
    const extra = { id: 'extra', file: pdf('extra.pdf'), sha256: 'extra-digest' };
    const { getFiles } = renderPicker([original, extra]);
    const row = within(screen.getByText('original.pdf').parentElement!);

    expect(row.getByText('3 B')).toBeInTheDocument();
    expect(row.queryByLabelText('Verifying file')).not.toBeInTheDocument();
    fireEvent.click(row.getByRole('button', { name: 'Remove staged attachment' }));

    expect(screen.queryByText('original.pdf')).not.toBeInTheDocument();
    expect(getFiles()).toEqual([extra]);
  });

  it('stages multiple files immediately and applies verification to the matching files as each finishes', async () => {
    const { input, getFiles } = renderPicker();
    const first = pdf('first.pdf');
    const second = pdf('second.pdf');
    let finishFirst!: (digest: string) => void;
    let finishSecond!: (digest: string) => void;
    sha256ForBlob
      .mockReturnValueOnce(new Promise<string>((resolve) => { finishFirst = resolve; }))
      .mockReturnValueOnce(new Promise<string>((resolve) => { finishSecond = resolve; }));

    selectFiles(input, first, second);

    expect(getFiles().map(({ file, sha256 }) => [file, sha256])).toEqual([[first, undefined], [second, undefined]]);
    expect(screen.getAllByLabelText('Verifying file')).toHaveLength(2);
    expect(sha256ForBlob.mock.calls).toEqual([[first], [second]]);

    await act(async () => { finishSecond('second-digest'); });
    expect(getFiles().map(({ sha256 }) => sha256)).toEqual([undefined, 'second-digest']);
    expect(screen.getAllByLabelText('Verifying file')).toHaveLength(1);

    await act(async () => { finishFirst('first-digest'); });
    expect(getFiles().map(({ sha256 }) => sha256)).toEqual(['first-digest', 'second-digest']);
    expect(screen.queryByLabelText('Verifying file')).not.toBeInTheDocument();
  });

  it('rejects the entire selection for an unsupported file and clears that error on a valid retry', async () => {
    const { input, getFiles } = renderPicker();
    const valid = pdf('valid.pdf');
    const invalid = new File([], 'archive.zip', { type: 'application/zip' });

    selectFiles(input, valid, invalid);

    expect(screen.getByText(/File type not allowed \(application\/zip\)/)).toBeInTheDocument();
    expect(getFiles()).toEqual([]);
    expect(sha256ForBlob).not.toHaveBeenCalled();

    await act(async () => { selectFiles(input, valid); });
    expect(screen.queryByText(/File type not allowed/)).not.toBeInTheDocument();
    expect(getFiles()).toEqual([{ id: expect.any(String), file: valid, sha256: 'verified-digest' }]);
  });

  it('rejects files over 50 MB and accepts a file exactly at the limit', async () => {
    const { input, getFiles } = renderPicker();
    const oversized = pdf('oversized.pdf');
    const allowed = pdf('at-limit.pdf');
    Object.defineProperty(oversized, 'size', { value: TASK_ATTACHMENT_MAX_BYTES + 1 });
    Object.defineProperty(allowed, 'size', { value: TASK_ATTACHMENT_MAX_BYTES });

    selectFiles(input, oversized);
    expect(screen.getByText(/File too large.*limit is 50MB/)).toBeInTheDocument();
    expect(sha256ForBlob).not.toHaveBeenCalled();

    await act(async () => { selectFiles(input, allowed); });
    expect(sha256ForBlob).toHaveBeenCalledExactlyOnceWith(allowed);
    expect(getFiles()[0]?.file).toBe(allowed);
    expect(screen.getByText('50.0 MB')).toBeInTheDocument();
  });

  it('drops an unreadable file and keeps the successfully verified file in the same selection', async () => {
    const { input, getFiles } = renderPicker();
    const readable = pdf('readable.pdf');
    sha256ForBlob.mockRejectedValueOnce(new Error('File is unavailable'));

    await act(async () => { selectFiles(input, pdf('unreadable.pdf'), readable); });

    expect(screen.getByText('Couldn\'t read "unreadable.pdf" — please try selecting it again.')).toBeInTheDocument();
    expect(screen.queryByText('unreadable.pdf')).not.toBeInTheDocument();
    expect(getFiles()).toEqual([{ id: expect.any(String), file: readable, sha256: 'verified-digest' }]);
  });

  it('intercepts image paste in another form field and stages distinctly named images', async () => {
    const { getFiles } = renderPicker();
    const image = new File(['screenshot'], 'image.png', { type: 'image/png' });
    const pastedDocument = clipboardFile(pdf('ignored.pdf'));

    await act(async () => {
      expect(fireEvent.paste(screen.getByRole('textbox', { name: 'Task title' }), {
        clipboardData: { items: [clipboardFile(image), pastedDocument, clipboardFile(image)] },
      })).toBe(false);
    });

    expect(getFiles().map(({ file }) => file.name)).toEqual([
      expect.stringMatching(/^pasted-image-\d+-0\.png$/),
      expect.stringMatching(/^pasted-image-\d+-1\.png$/),
    ]);
    expect(getFiles().map(({ file, sha256 }) => [file.type, sha256])).toEqual([
      ['image/png', 'verified-digest'], ['image/png', 'verified-digest'],
    ]);
    expect(sha256ForBlob).toHaveBeenCalledTimes(2);
  });

  it('allows normal paste when the clipboard has no usable image', () => {
    const { getFiles } = renderPicker();

    expect(fireEvent.paste(screen.getByRole('textbox', { name: 'Task title' }), {
      clipboardData: { items: [{ kind: 'string', type: 'text/plain' }, clipboardFile(pdf('ignored.pdf'))] },
    })).toBe(true);
    expect(getFiles()).toEqual([]);
    expect(sha256ForBlob).not.toHaveBeenCalled();
  });

  it('disables adding and removing attachments and leaves image paste alone while disabled', () => {
    const original = { id: 'original', file: pdf('original.pdf'), sha256: 'original-digest' };
    const { getFiles } = renderPicker([original], true);
    const image = new File([], 'image.png', { type: 'image/png' });

    expect(screen.getByRole('button', { name: 'Add attachments' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove staged attachment' })).toBeDisabled();
    expect(fireEvent.paste(document, { clipboardData: { items: [clipboardFile(image)] } })).toBe(true);
    expect(getFiles()).toEqual([original]);
    expect(sha256ForBlob).not.toHaveBeenCalled();
  });
});
