// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { UserRecord } from '../types/database';
import { EmployeeImpersonation } from './EmployeeImpersonation';

type ModalProps = ComponentProps<typeof EmployeeImpersonation>;
const executive: UserRecord = {
  id: 'executive', name: 'Amira', email: 'amira@example.com', role: 'executive', auth_id: 'auth-amira',
};
const engineer: UserRecord = {
  id: 'engineer', name: 'Karim', role: 'ai_engineer', auth_id: 'auth-karim',
};
const technicalLead: UserRecord = {
  id: 'technical', name: 'Ziad', email: 'ziad@example.com', role: 'head_of_technical', auth_id: 'auth-ziad',
};
const pending: UserRecord = { id: 'pending', name: 'Pending employee', role: 'seo_agent', auth_id: null };
const deactivated: UserRecord = {
  id: 'deactivated', name: 'Deactivated employee', role: 'seo_agent', auth_id: 'auth-deactivated',
  deactivated_at: '2026-12-01T10:00:00Z',
};

function renderModal(employees = [technicalLead, pending, engineer, deactivated, executive]) {
  const onStart = vi.fn<ModalProps['onStart']>().mockResolvedValue(undefined);
  const onClose = vi.fn<ModalProps['onClose']>();
  const view = render(<EmployeeImpersonation employees={employees} onStart={onStart} onClose={onClose} />);
  const selector = screen.getByRole('combobox', { name: 'Employee to impersonate' });
  const startButton = screen.getByRole('button', { name: 'Start Impersonation' });
  return { ...view, selector, startButton, onStart, onClose };
}

describe('EmployeeImpersonation', () => {
  it('lists only active employees in name order with their work email and role', () => {
    const { selector } = renderModal();

    expect(screen.getByRole('dialog', { name: 'Employee Impersonation' })).toHaveAttribute('aria-modal', 'true');
    const options = within(selector).getAllByRole('option');
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      'Select an employee',
      'Amira — amira@example.com — Executive Management (C-Level)',
      'Karim — No work email — AI Engineer',
      'Ziad — ziad@example.com — Head of Technical',
    ]);
  });

  it('requires an employee selection before enabling Start', () => {
    const { selector, startButton, onStart } = renderModal();

    expect(selector).toHaveValue('');
    expect(startButton).toBeDisabled();
    fireEvent.click(startButton);
    expect(onStart).not.toHaveBeenCalled();

    fireEvent.change(selector, { target: { value: executive.id } });
    expect(startButton).toBeEnabled();
    fireEvent.change(selector, { target: { value: '' } });
    expect(startButton).toBeDisabled();
  });

  it('keeps Start disabled when there are no active employees', () => {
    const { selector, startButton } = renderModal([pending, deactivated]);

    expect(within(selector).getAllByRole('option')).toHaveLength(1);
    expect(startButton).toBeDisabled();
  });

  it('disables Start if the selected employee becomes inactive while the dialog is open', () => {
    const { selector, startButton, onStart, onClose, rerender } = renderModal([executive]);
    fireEvent.change(selector, { target: { value: executive.id } });
    expect(startButton).toBeEnabled();

    rerender(<EmployeeImpersonation
      employees={[{ ...executive, deactivated_at: '2026-12-19T10:00:00Z' }]}
      onStart={onStart}
      onClose={onClose}
    />);

    expect(startButton).toBeDisabled();
    expect(within(selector).queryByRole('option', { name: /Amira/ })).not.toBeInTheDocument();
    fireEvent.click(startButton);
    expect(onStart).not.toHaveBeenCalled();
  });

  it.each(['Close', 'Cancel'])('closes the idle dialog via %s without starting a session', (label) => {
    const { onClose, onStart } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: label }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
  });

  it('starts once with the selected employee and locks the dialog pending the parent session transition', async () => {
    const { selector, startButton, onStart, onClose } = renderModal();
    let finishStart!: () => void;
    onStart.mockReturnValueOnce(new Promise<void>((resolve) => { finishStart = resolve; }));
    fireEvent.change(selector, { target: { value: engineer.id } });

    fireEvent.click(startButton);

    const startingButton = screen.getByRole('button', { name: 'Starting...' });
    const close = screen.getByRole('button', { name: 'Close' });
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(selector).toBeDisabled();
    for (const button of [startingButton, close, cancel]) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(onStart).toHaveBeenCalledExactlyOnceWith(engineer);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { finishStart(); });
    expect(screen.getByRole('button', { name: 'Starting...' })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    { error: new Error('The session could not start.'), message: 'The session could not start.' },
    { error: { message: 'Session start denied.' }, message: 'Session start denied.' },
    { error: null, message: 'Could not start the impersonation session.' },
  ])('shows a failure message and restores the controls ($message)', async ({ error, message }) => {
    const { selector, startButton, onStart, onClose } = renderModal();
    onStart.mockRejectedValueOnce(error);
    fireEvent.change(selector, { target: { value: executive.id } });

    fireEvent.click(startButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(selector).toBeEnabled();
    expect(selector).toHaveValue(executive.id);
    expect(screen.getByRole('button', { name: 'Start Impersonation' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clears the previous error when changing the employee and uses the new selection on retry', async () => {
    const { selector, startButton, onStart } = renderModal();
    onStart.mockRejectedValueOnce(new Error('Try again.'));
    fireEvent.change(selector, { target: { value: executive.id } });
    fireEvent.click(startButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again.');

    fireEvent.change(selector, { target: { value: technicalLead.id } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(startButton); });

    expect(onStart.mock.calls).toEqual([[executive], [technicalLead]]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
