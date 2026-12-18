// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MergeClientsModal } from './MergeClientsModal';
import type { ClientRecord, UserRecord } from '../types/database';

// New test file: MergeClientsModal.tsx (311 lines) — next-largest untested file after
// BriefFieldSchemaEditor.tsx finished. Standalone (mocked as a no-op/stub child in
// AMQueue.test.tsx and ClientDashboard.test.tsx). Pure props-driven (onPreviewMerge/
// onMergeClients callbacks, no supabase calls of its own) — no mocking needed.

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Acme Corp',
    industry: 'Retail',
    status: 'active',
    am_agent_id: null,
    am_team_lead_id: null,
    ...overrides,
  } as ClientRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Agent Sara', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof MergeClientsModal>[0]> = {}) {
  return {
    initialCandidateIds: [],
    clients: [],
    users: [],
    onPreviewMerge: vi.fn().mockResolvedValue({}),
    onMergeClients: vi.fn().mockResolvedValue({ succeeded: [], failed: null }),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('MergeClientsModal — select step', () => {
  it('shows the prompt to search when no candidates are present, and closes via Cancel/X', () => {
    const onClose = vi.fn();
    render(<MergeClientsModal {...baseProps({ onClose })} />);
    expect(screen.getByText('Search above to add clients to merge.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pre-fills candidates from initialCandidateIds and shows AM resolution (agent, then lead, then Unassigned)', () => {
    const users = [user({ id: 'agent1', name: 'Agent A' }), user({ id: 'lead1', name: 'Lead L' })];
    const clients = [
      client({ id: 'c1', name: 'Acme', am_agent_id: 'agent1' }),
      client({ id: 'c2', name: 'Globex', am_team_lead_id: 'lead1' }),
      client({ id: 'c3', name: 'Initech' }),
    ];
    render(<MergeClientsModal {...baseProps({ initialCandidateIds: ['c1', 'c2', 'c3'], clients, users })} />);
    expect(screen.getByText(/AM: Agent A/)).toBeInTheDocument();
    expect(screen.getByText(/AM: Lead L/)).toBeInTheDocument();
    expect(screen.getByText(/AM: Unassigned/)).toBeInTheDocument();
  });

  it('searches and adds a client not already a candidate, excluding ones already added', () => {
    const clients = [client({ id: 'c1', name: 'Acme Corp' }), client({ id: 'c2', name: 'Acme Subsidiary' })];
    render(<MergeClientsModal {...baseProps({ initialCandidateIds: ['c1'], clients })} />);
    fireEvent.change(screen.getByPlaceholderText('Search by name, id, or industry to add a client...'), { target: { value: 'acme' } });
    // c1 is already a candidate, so only c2 shows in the dropdown
    expect(screen.getByText('Acme Subsidiary')).toBeInTheDocument();
    expect(screen.queryByText('Acme Corp', { selector: 'button *' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Acme Subsidiary'));
    expect(screen.getAllByText(/Acme/).length).toBeGreaterThan(0);
  });

  it('removing a candidate clears keepId if that candidate was selected as keep', () => {
    const clients = [client({ id: 'c1', name: 'Acme' }), client({ id: 'c2', name: 'Globex' })];
    render(<MergeClientsModal {...baseProps({ initialCandidateIds: ['c1', 'c2'], clients })} />);
    const radios = document.querySelectorAll('input[type="radio"]');
    fireEvent.click(radios[0]);
    expect(screen.getByText('Keep')).toBeInTheDocument();
    // remove c1 (the one marked Keep) via its row's X button — the first lucide-x button is the
    // modal's own header close button, so the candidate row's remove button is the second one.
    const removeButtons = screen.getAllByRole('button').filter((b) => b.querySelector('svg.lucide-x'));
    fireEvent.click(removeButtons[1]);
    expect(screen.queryByText('Keep')).not.toBeInTheDocument();
  });

  it('disables "Review Merge" until a keep is chosen and there is at least one duplicate', () => {
    const clients = [client({ id: 'c1', name: 'Acme' })];
    render(<MergeClientsModal {...baseProps({ initialCandidateIds: ['c1'], clients })} />);
    expect(screen.getByText(/Review Merge/)).toBeDisabled();
    fireEvent.click(document.querySelector('input[type="radio"]')!);
    // Still disabled: only one candidate total means zero duplicates once it's the keep.
    expect(screen.getByText(/Review Merge/)).toBeDisabled();
  });

  it('shows the correct duplicate count (singular/plural) on the Review Merge button', () => {
    const clients = [client({ id: 'c1' }), client({ id: 'c2' }), client({ id: 'c3' })];
    render(<MergeClientsModal {...baseProps({ initialCandidateIds: ['c1', 'c2', 'c3'], clients })} />);
    fireEvent.click(document.querySelectorAll('input[type="radio"]')[0]);
    expect(screen.getByText('Review Merge (2 duplicates)')).toBeInTheDocument();
  });
});

describe('MergeClientsModal — review step', () => {
  function setupAtReview(onPreviewMerge = vi.fn().mockResolvedValue({})) {
    const clients = [client({ id: 'keep', name: 'Keep Co' }), client({ id: 'dup', name: 'Dup Co' })];
    render(<MergeClientsModal {...baseProps({ initialCandidateIds: ['keep', 'dup'], clients, onPreviewMerge })} />);
    fireEvent.click(document.querySelector('input[type="radio"]')!);
    fireEvent.click(screen.getByText(/Review Merge/));
    return { clients };
  }

  it('fetches and shows a preview per duplicate, marking it for deletion', async () => {
    const onPreviewMerge = vi.fn().mockResolvedValue({ tasks: { moved: 3 }, invoices: { deleted_duplicates: 1 } });
    setupAtReview(onPreviewMerge);
    expect(await screen.findByText('Dup Co')).toBeInTheDocument();
    expect(screen.getByText('(will be deleted)')).toBeInTheDocument();
    expect(onPreviewMerge).toHaveBeenCalledWith('keep', 'dup');
    expect(await screen.findByText('3 will move')).toBeInTheDocument();
    expect(await screen.findByText(/1 conflicting will be deleted/)).toBeInTheDocument();
  });

  it('shows "No related records found." when the preview has nothing to report', async () => {
    setupAtReview(vi.fn().mockResolvedValue({ tasks: { moved: 0 } }));
    expect(await screen.findByText('No related records found.')).toBeInTheDocument();
  });

  it('shows an error row for a duplicate whose preview rejects', async () => {
    setupAtReview(vi.fn().mockRejectedValue(new Error('fail')));
    expect(await screen.findByText('Unable to load preview for this client.')).toBeInTheDocument();
  });

  it('requires typing MERGE before the Merge Permanently button is enabled', async () => {
    setupAtReview();
    await screen.findByText('No related records found.');
    expect(screen.getByText('Merge Permanently')).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('MERGE'), { target: { value: 'merge' } }); // wrong case
    expect(screen.getByText('Merge Permanently')).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('MERGE'), { target: { value: 'MERGE' } });
    expect(screen.getByText('Merge Permanently')).not.toBeDisabled();
  });

  it('Back returns to the select step', async () => {
    setupAtReview();
    await screen.findByText('No related records found.');
    fireEvent.click(screen.getByText('Back'));
    expect(screen.getByText(/Review Merge/)).toBeInTheDocument();
  });

  it('on confirm success, calls onMergeClients and moves to the result step', async () => {
    const onMergeClients = vi.fn().mockResolvedValue({ succeeded: ['dup'], failed: null });
    const clients = [client({ id: 'keep', name: 'Keep Co' }), client({ id: 'dup', name: 'Dup Co' })];
    render(
      <MergeClientsModal
        {...baseProps({ initialCandidateIds: ['keep', 'dup'], clients, onMergeClients, onPreviewMerge: vi.fn().mockResolvedValue({}) })}
      />
    );
    fireEvent.click(document.querySelector('input[type="radio"]')!);
    fireEvent.click(screen.getByText(/Review Merge/));
    await screen.findByText('No related records found.');
    fireEvent.change(screen.getByPlaceholderText('MERGE'), { target: { value: 'MERGE' } });
    fireEvent.click(screen.getByText('Merge Permanently'));
    expect(onMergeClients).toHaveBeenCalledWith('keep', ['dup']);
    expect(await screen.findByText(/Merged successfully: Dup Co/)).toBeInTheDocument();
  });

  it('shows a merge error message and stays on the review step when onMergeClients rejects', async () => {
    const onMergeClients = vi.fn().mockRejectedValue(new Error('Server exploded'));
    const clients = [client({ id: 'keep', name: 'Keep Co' }), client({ id: 'dup', name: 'Dup Co' })];
    render(
      <MergeClientsModal
        {...baseProps({ initialCandidateIds: ['keep', 'dup'], clients, onMergeClients, onPreviewMerge: vi.fn().mockResolvedValue({}) })}
      />
    );
    fireEvent.click(document.querySelector('input[type="radio"]')!);
    fireEvent.click(screen.getByText(/Review Merge/));
    await screen.findByText('No related records found.');
    fireEvent.change(screen.getByPlaceholderText('MERGE'), { target: { value: 'MERGE' } });
    fireEvent.click(screen.getByText('Merge Permanently'));
    expect(await screen.findByText('Server exploded')).toBeInTheDocument();
    expect(screen.getByText('Merge Permanently')).toBeInTheDocument(); // still on review step
  });
});

describe('MergeClientsModal — result step (partial failure)', () => {
  it('shows succeeded, failed, and not-attempted clients correctly', async () => {
    const clients = [
      client({ id: 'keep', name: 'Keep Co' }),
      client({ id: 'dup1', name: 'Dup One' }),
      client({ id: 'dup2', name: 'Dup Two' }),
      client({ id: 'dup3', name: 'Dup Three' }),
    ];
    const onMergeClients = vi.fn().mockResolvedValue({
      succeeded: ['dup1'],
      failed: { id: 'dup2', error: 'Conflict detected' },
    });
    render(
      <MergeClientsModal
        {...baseProps({
          initialCandidateIds: ['keep', 'dup1', 'dup2', 'dup3'],
          clients,
          onMergeClients,
          onPreviewMerge: vi.fn().mockResolvedValue({}),
        })}
      />
    );
    fireEvent.click(document.querySelector('input[type="radio"]')!);
    fireEvent.click(screen.getByText(/Review Merge/));
    await waitFor(() => expect(screen.queryAllByText('No related records found.').length).toBe(3));
    fireEvent.change(screen.getByPlaceholderText('MERGE'), { target: { value: 'MERGE' } });
    fireEvent.click(screen.getByText('Merge Permanently'));

    expect(await screen.findByText(/Merged successfully: Dup One/)).toBeInTheDocument();
    expect(screen.getByText(/Stopped at Dup Two: Conflict detected/)).toBeInTheDocument();
    expect(screen.getByText(/Not attempted: Dup Three/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Done'));
  });
});
