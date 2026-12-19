// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CreateClientPortalLoginModal } from './CreateClientPortalLoginModal';

type ModalProps = ComponentProps<typeof CreateClientPortalLoginModal>;
const validationMessage = 'Please enter a valid email address.';

function renderModal() {
  const onSubmit = vi.fn<ModalProps['onSubmit']>().mockResolvedValue(undefined);
  const onClose = vi.fn<ModalProps['onClose']>();
  render(<CreateClientPortalLoginModal clientName="Example Client" onSubmit={onSubmit} onClose={onClose} />);
  const emailInput = screen.getByPlaceholderText<HTMLInputElement>('contact@clientcompany.com');
  const submitButton = screen.getByRole('button', { name: 'Create Portal Login' });
  return { emailInput, submitButton, onSubmit, onClose };
}

describe('CreateClientPortalLoginModal', () => {
  it('shows which client the login is for and explains how the client finishes setup', () => {
    const { emailInput, submitButton } = renderModal();

    expect(screen.getByRole('heading', { name: 'Create Portal Login' })).toBeInTheDocument();
    expect(screen.getByText('For Example Client')).toBeInTheDocument();
    expect(screen.getByText(/use this email to set up their own password/)).toBeInTheDocument();
    expect(emailInput).toHaveAttribute('type', 'email');
    expect(emailInput).toBeRequired();
    expect(emailInput).toHaveValue('');
    expect(submitButton).toBeEnabled();
  });

  it.each(['Cancel', ''])('closes without submitting via the button with name %j', (name) => {
    const { onClose, onSubmit } = renderModal();

    fireEvent.click(screen.getByRole('button', { name }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(['', 'invalid-email', 'contact@example', 'invalid name@example.com'])(
    'rejects an invalid email (%j) without submitting or closing',
    (email) => {
      const { emailInput, onSubmit, onClose } = renderModal();
      fireEvent.change(emailInput, { target: { value: email } });

      // Dispatch directly so native email constraints do not intercept the React validation.
      expect(fireEvent.submit(emailInput.form!)).toBe(false);

      expect(screen.getByText(validationMessage)).toBeInTheDocument();
      expect(onSubmit).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it('submits a normalized email once, disables editing while pending and closes after success', async () => {
    const { emailInput, submitButton, onSubmit, onClose } = renderModal();
    let finishSubmit!: () => void;
    onSubmit.mockReturnValueOnce(new Promise<void>((resolve) => { finishSubmit = resolve; }));
    fireEvent.change(emailInput, { target: { value: '  CONTACT@Example.COM  ' } });

    fireEvent.click(submitButton);

    const pendingButton = screen.getByRole('button', { name: 'Creating...' });
    expect(pendingButton).toBeDisabled();
    expect(emailInput).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(pendingButton);
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('contact@example.com');

    await act(async () => { finishSubmit(); });
    expect(onClose).toHaveBeenCalledExactlyOnceWith();
  });

  it.each([
    { error: new Error('Portal login already exists.'), message: 'Portal login already exists.' },
    { error: null, message: 'Unable to create portal access. Please try again.' },
  ])('displays the submission error and allows a retry ($message)', async ({ error, message }) => {
    const { emailInput, submitButton, onSubmit, onClose } = renderModal();
    onSubmit.mockRejectedValueOnce(error);
    fireEvent.change(emailInput, { target: { value: 'contact@example.com' } });

    fireEvent.click(submitButton);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(emailInput).toBeEnabled();
    expect(emailInput).toHaveValue('contact@example.com');
    expect(screen.getByRole('button', { name: 'Create Portal Login' })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clears an old error when retrying and closes only after the retry succeeds', async () => {
    const { emailInput, submitButton, onSubmit, onClose } = renderModal();
    const oldError = 'Portal login already exists.';
    let finishRetry!: () => void;
    onSubmit
      .mockRejectedValueOnce(new Error(oldError))
      .mockReturnValueOnce(new Promise<void>((resolve) => { finishRetry = resolve; }));

    fireEvent.change(emailInput, { target: { value: 'first@example.com' } });
    fireEvent.click(submitButton);
    expect(await screen.findByText(oldError)).toBeInTheDocument();

    fireEvent.change(emailInput, { target: { value: 'other@example.com' } });
    fireEvent.click(submitButton);

    expect(screen.queryByText(oldError)).not.toBeInTheDocument();
    expect(onSubmit.mock.calls).toEqual([['first@example.com'], ['other@example.com']]);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { finishRetry(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
