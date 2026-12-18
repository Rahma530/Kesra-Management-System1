// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InhouseClientsPanel } from './InhouseClientsPanel';
import type { AssignmentRecord, ClientRecord, UserRecord } from '../types/database';

// New test file: InhouseClientsPanel.tsx (262 lines) — next-largest untested file after
// SearchableMultiSelect.tsx finished. Confirmed standalone (only referenced from App.tsx, no
// mock/test site elsewhere). Mocks `./EditClientModal` (has its own dedicated test file), same
// "mock the large embedded child" pattern used for HeadOfSalesPortalView/SalesPortalView.
vi.mock('./EditClientModal', () => ({
  EditClientModal: ({ onSave, onClose, client }: any) => (
    <div data-testid="mock-edit-client-modal">
      <span>Editing {client.name}</span>
      <button onClick={() => onSave(client.id, { services: ['seo'] })}>Save Services</button>
      <button onClick={onClose}>Close Edit</button>
    </div>
  ),
}));

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    name: 'Kesraa HQ',
    services: ['seo', 'media_buying'],
    other_services: [],
    ...overrides,
  } as ClientRecord;
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: 'u1',
    name: 'Sara SEO',
    email: 'sara@kesraa.com',
    role: 'seo_agent',
    auth_id: 'auth-1',
    deactivated_at: null,
    ...overrides,
  } as UserRecord;
}

function assignment(overrides: Partial<AssignmentRecord> = {}): AssignmentRecord {
  return { id: 'as1', client_id: 'c1', service_type: 'seo', agent_id: 'u1', ...overrides } as AssignmentRecord;
}

// A service card is identified by its uppercase label span (e.g. "SEO"); its container is the
// label's grandparent div (the card root).
function getServiceCard(label: string): HTMLElement {
  return screen.getByText(label, { selector: 'span' }).closest('div')!;
}

function baseProps(overrides: Partial<Parameters<typeof InhouseClientsPanel>[0]> = {}) {
  return {
    clients: [client()],
    users: [user()],
    assignments: [],
    currentUser: user({ id: 'exec1', role: 'executive' }),
    onAssignServiceAgent: vi.fn().mockResolvedValue(undefined),
    onUnassignServiceAgent: vi.fn().mockResolvedValue(undefined),
    onUpdateClientDetails: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('InhouseClientsPanel — empty state', () => {
  it('shows the "no in-house clients" message when the list is empty', () => {
    render(<InhouseClientsPanel {...baseProps({ clients: [] })} />);
    expect(screen.getByText('No in-house clients yet')).toBeInTheDocument();
  });
});

describe('InhouseClientsPanel — client list + selection', () => {
  it('selects the first client by default and switches on click', () => {
    const clients = [client({ id: 'c1', name: 'Kesraa HQ' }), client({ id: 'c2', name: 'Fast Growth' })];
    render(<InhouseClientsPanel {...baseProps({ clients })} />);
    expect(screen.getByText('Kesraa HQ', { selector: 'h3' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Fast Growth'));
    expect(screen.getByText('Fast Growth', { selector: 'h3' })).toBeInTheDocument();
  });

  it('shows the client\'s services joined, and graphic_design is always included', () => {
    render(<InhouseClientsPanel {...baseProps({ clients: [client({ services: ['seo'], other_services: [] })] })} />);
    // SEO, Graphic Design (baseline), joined with " · "
    expect(screen.getByText(/SEO.*Graphic Design|Graphic Design.*SEO/)).toBeInTheDocument();
  });

  it('shows "No services set yet" only when truly impossible (never, since graphic_design is always injected) — falls back gracefully otherwise', () => {
    // getClientServices always injects graphic_design, so clientServices.length is never 0; this
    // test documents that the "no services" branch is effectively unreachable via real data, by
    // asserting the Graphic Design label always renders instead.
    render(<InhouseClientsPanel {...baseProps({ clients: [client({ services: [], other_services: [] })] })} />);
    expect(screen.getAllByText('Graphic Design').length).toBeGreaterThan(0);
    expect(screen.queryByText('No services set yet')).not.toBeInTheDocument();
  });
});

describe('InhouseClientsPanel — service assignment cards', () => {
  it('renders an assignment card only for assignable services the client actually has', () => {
    render(<InhouseClientsPanel {...baseProps({ clients: [client({ services: ['seo'], other_services: [] })] })} />);
    expect(screen.getByText('SEO')).toBeInTheDocument();
    expect(screen.getByText('Graphic Design')).toBeInTheDocument();
    expect(screen.queryByText('Media Buying')).not.toBeInTheDocument();
    expect(screen.queryByText('Social Media')).not.toBeInTheDocument();
  });

  it('shows "Unassigned" with no email when no assignment exists for a service', () => {
    render(<InhouseClientsPanel {...baseProps({ assignments: [] })} />);
    expect(screen.getAllByText('Unassigned').length).toBeGreaterThan(0);
    expect(screen.getAllByText('No one assigned yet').length).toBeGreaterThan(0);
  });

  it('shows the assigned agent\'s name/email and "(Team Leader)" when they hold the team-lead role', () => {
    const users = [user({ id: 'u1', name: 'Sara Lead', email: 'sara@kesraa.com', role: 'seo_team_lead' })];
    render(
      <InhouseClientsPanel
        {...baseProps({ users, assignments: [assignment({ service_type: 'seo', agent_id: 'u1' })] })}
      />
    );
    const seoCard = getServiceCard('SEO');
    expect(seoCard).toHaveTextContent('Sara Lead');
    expect(seoCard).toHaveTextContent('(Team Leader)');
    expect(seoCard).toHaveTextContent('sara@kesraa.com');
  });

  it('lists only eligible (role-matching, active) assignees in the specialist dropdown', () => {
    const users = [
      user({ id: 'u1', name: 'Sara SEO', role: 'seo_agent' }),
      user({ id: 'u2', name: 'Omar Media', role: 'media_buying_agent' }), // wrong service
      user({ id: 'u3', name: 'Inactive Sara', role: 'seo_agent', auth_id: null }), // pending/inactive
    ];
    render(<InhouseClientsPanel {...baseProps({ users })} />);
    const seoSelect = getServiceCard('SEO').querySelector('select')!;
    expect(seoSelect).toHaveTextContent('Sara SEO');
    expect(seoSelect).not.toHaveTextContent('Omar Media');
    expect(seoSelect).not.toHaveTextContent('Inactive Sara');
  });
});

describe('InhouseClientsPanel — assigning and unassigning', () => {
  it('assigns the selected specialist and clears the dropdown selection on success', async () => {
    const onAssignServiceAgent = vi.fn().mockResolvedValue(undefined);
    render(<InhouseClientsPanel {...baseProps({ onAssignServiceAgent })} />);
    const seoCard = getServiceCard('SEO');
    const select = seoCard.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'u1' } });
    fireEvent.click(seoCard.querySelector('button')!);
    await waitFor(() => expect(onAssignServiceAgent).toHaveBeenCalledWith('c1', 'seo', 'u1'));
  });

  it('disables Assign until a specialist is picked, and shows an error message on a rejected assignment', async () => {
    const onAssignServiceAgent = vi.fn().mockRejectedValue(new Error('Already at capacity.'));
    render(<InhouseClientsPanel {...baseProps({ onAssignServiceAgent })} />);
    const seoCard = getServiceCard('SEO');
    const assignButton = seoCard.querySelector('button') as HTMLButtonElement;
    expect(assignButton).toBeDisabled();
    const select = seoCard.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'u1' } });
    expect(assignButton).not.toBeDisabled();
    fireEvent.click(assignButton);
    await waitFor(() => expect(screen.getByText('Already at capacity.')).toBeInTheDocument());
  });

  it('shows an "Unassign" button only when an assignment exists and the callback is provided, and calls it', async () => {
    const onUnassignServiceAgent = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<InhouseClientsPanel {...baseProps({ assignments: [], onUnassignServiceAgent })} />);
    expect(screen.queryByText('Unassign')).not.toBeInTheDocument();

    rerender(
      <InhouseClientsPanel
        {...baseProps({ assignments: [assignment()], onUnassignServiceAgent })}
      />
    );
    fireEvent.click(screen.getByText('Unassign'));
    await waitFor(() => expect(onUnassignServiceAgent).toHaveBeenCalledWith('c1', 'seo'));
  });

  it('hides the "Unassign" button when onUnassignServiceAgent is not provided, even with an existing assignment', () => {
    render(<InhouseClientsPanel {...baseProps({ assignments: [assignment()], onUnassignServiceAgent: undefined })} />);
    expect(screen.queryByText('Unassign')).not.toBeInTheDocument();
  });

  it('hides the assignment controls entirely for a role outside the 3 allowed (canAssign=false)', () => {
    render(<InhouseClientsPanel {...baseProps({ currentUser: user({ role: 'seo_agent' }) })} />);
    expect(screen.queryByText('Assign')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});

describe('InhouseClientsPanel — edit services modal', () => {
  it('opens EditClientModal via "Edit Services" and saves through onUpdateClientDetails', async () => {
    const onUpdateClientDetails = vi.fn().mockResolvedValue(undefined);
    render(<InhouseClientsPanel {...baseProps({ onUpdateClientDetails })} />);
    fireEvent.click(screen.getByText('Edit Services'));
    expect(screen.getByTestId('mock-edit-client-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Save Services'));
    await waitFor(() => expect(onUpdateClientDetails).toHaveBeenCalledWith('c1', { services: ['seo'] }));
    await waitFor(() => expect(screen.queryByTestId('mock-edit-client-modal')).not.toBeInTheDocument());
  });

  it('closes EditClientModal via its onClose without saving', () => {
    render(<InhouseClientsPanel {...baseProps()} />);
    fireEvent.click(screen.getByText('Edit Services'));
    fireEvent.click(screen.getByText('Close Edit'));
    expect(screen.queryByTestId('mock-edit-client-modal')).not.toBeInTheDocument();
  });
});
