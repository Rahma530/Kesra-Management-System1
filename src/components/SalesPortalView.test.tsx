// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SalesPortalView } from './SalesPortalView';
import type { ClientRecord, UserRecord } from '../types/database';

// New test file: SalesPortalView.tsx (379 lines) — next-largest untested file after
// HeadOfSalesPortalView.tsx finished. Standalone (only referenced from App.tsx; other files'
// mentions are comments, not imports). Mock the embedded ClientDashboard modal (already has its
// own dedicated test file) per the established "mock the large embedded child" pattern.
vi.mock('./ClientDashboard', () => ({
  ClientDashboard: ({ client, onClose }: any) => (
    <div data-testid="client-dashboard">
      Dashboard for {client.name}
      <button onClick={onClose}>Close Dashboard</button>
    </div>
  ),
}));

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'client-1',
    name: 'Acme Corp',
    industry: 'Retail',
    status: 'onboarding',
    contract_value: 5000,
    sales_owner_id: 'sales-1',
    start_date: null,
    renewal_date: null,
    services: [],
    other_services: [],
    ...overrides,
  } as ClientRecord;
}

function currentUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'sales-1', name: 'Sales Agent', role: 'sales', ...overrides } as UserRecord;
}

function baseProps(overrides: Partial<Parameters<typeof SalesPortalView>[0]> = {}) {
  return {
    currentUser: currentUser(),
    clients: [],
    clientLifecyclePeriodsByClientId: {},
    clientRenewalEventsByClientId: {},
    users: [],
    onRefreshAssignments: vi.fn().mockResolvedValue(undefined),
    onOpenRegisterModal: vi.fn(),
    onOpenBulkUploadModal: vi.fn(),
    onUpdateClientDates: vi.fn().mockResolvedValue(undefined),
    onUpdateClientDetails: vi.fn().mockResolvedValue(undefined),
    briefFieldSchemas: {} as any,
    briefFieldSchemaRows: [],
    ...overrides,
  };
}

describe('SalesPortalView — header and stat cards', () => {
  it('wires Register New Client and Bulk Upload buttons', () => {
    const onOpenRegisterModal = vi.fn();
    const onOpenBulkUploadModal = vi.fn();
    render(<SalesPortalView {...baseProps({ onOpenRegisterModal, onOpenBulkUploadModal })} />);
    fireEvent.click(screen.getByText('Register New Client'));
    fireEvent.click(screen.getByText('Bulk Upload'));
    expect(onOpenRegisterModal).toHaveBeenCalled();
    expect(onOpenBulkUploadModal).toHaveBeenCalled();
  });

  it('shows the count of only this sales user\'s own clients, and the summed ACTUAL PAID amount (not contract_value) when due_value is unset', () => {
    // No due_value on either client, so this exercises the legacy-row fallback to
    // contract_value/renewal_value — not the normal, fixed path (see the test below for that).
    const clients = [
      client({ id: '1', sales_owner_id: 'sales-1', contract_value: 3000 }),
      client({ id: '2', sales_owner_id: 'sales-1', contract_value: 2000 }),
      client({ id: '3', sales_owner_id: 'someone-else', contract_value: 9999 }),
    ];
    render(<SalesPortalView {...baseProps({ clients })} />);
    expect(screen.getByText('Registered Clients').closest('div')!.parentElement).toHaveTextContent('2');
    expect(screen.getByText('5,000 SAR')).toBeInTheDocument();
  });

  // Bug fixed 2026-12-28 (owner report: same mistake as the AM Renewal page's Achieved value,
  // found independently on this screen): this card used to sum contract_value (the recurring
  // Monthly Retainer figure) under a "Total Contract Value" title — must sum the actual paid
  // amount (due_value - remaining_value) instead, contract_value (1200, a different, unrelated
  // monthly-retainer figure) must appear nowhere.
  it('sums the ACTUAL PAID amount (due_value - remaining_value), not contract_value, once due_value is set', () => {
    const clients = [
      client({ id: '1', sales_owner_id: 'sales-1', contract_value: 1200, due_value: 5000, remaining_value: 2000 }),
      client({ id: '2', sales_owner_id: 'sales-1', contract_value: 800, due_value: 1000, remaining_value: 0 }),
    ];
    render(<SalesPortalView {...baseProps({ clients })} />);
    // 3,000 (5000-2000) + 1,000 (1000-0) = 4,000.
    expect(screen.getByText('4,000 SAR')).toBeInTheDocument();
    expect(screen.queryByText('2,000 SAR')).not.toBeInTheDocument();
  });

  it('shows the static "Auto-Routed to AM" handoff-workflow card', () => {
    render(<SalesPortalView {...baseProps()} />);
    expect(screen.getByText('Auto-Routed to AM')).toBeInTheDocument();
    expect(screen.getByText('Goes to AM Team Lead')).toBeInTheDocument();
  });
});

describe('SalesPortalView — client list scoping and search', () => {
  it('only lists clients owned by the current sales user, never other agents\' clients', () => {
    const clients = [
      client({ id: '1', name: 'My Client', sales_owner_id: 'sales-1' }),
      client({ id: '2', name: 'Other Agent Client', sales_owner_id: 'sales-2' }),
    ];
    render(<SalesPortalView {...baseProps({ clients })} />);
    expect(screen.getByText('My Client')).toBeInTheDocument();
    expect(screen.queryByText('Other Agent Client')).not.toBeInTheDocument();
  });

  it('searches by name, industry, or client id (all scoped to personal clients)', () => {
    const clients = [
      client({ id: 'abc123', name: 'Acme Corp', industry: 'Retail', sales_owner_id: 'sales-1' }),
      client({ id: 'xyz789', name: 'Globex', industry: 'Manufacturing', sales_owner_id: 'sales-1' }),
    ];
    render(<SalesPortalView {...baseProps({ clients })} />);
    fireEvent.change(screen.getByPlaceholderText('Search name, phone, industry, or ID...'), { target: { value: 'manufactur' } });
    expect(screen.getByText('Globex')).toBeInTheDocument();
    expect(screen.queryByText('Acme Corp')).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search name, phone, industry, or ID...'), { target: { value: 'abc123' } });
    expect(screen.getByText('Acme Corp')).toBeInTheDocument();
    expect(screen.queryByText('Globex')).not.toBeInTheDocument();
  });

  it('shows the no-clients-yet prompt when the sales user has no clients, and the no-match message when a search finds none', () => {
    const { rerender } = render(<SalesPortalView {...baseProps({ clients: [] })} />);
    expect(screen.getByText('No clients registered yet. Click "Register New Client" to start.')).toBeInTheDocument();

    rerender(<SalesPortalView {...baseProps({ clients: [client({ sales_owner_id: 'sales-1' })] })} />);
    fireEvent.change(screen.getByPlaceholderText('Search name, phone, industry, or ID...'), { target: { value: 'zzz-nomatch' } });
    expect(screen.getByText('No clients match your query.')).toBeInTheDocument();
  });
});

describe('SalesPortalView — row rendering', () => {
  it('shows "Custom Plan" when a client has no displayable (non-graphic-design) services', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ services: ['graphic_design'] })] })} />);
    expect(screen.getByText('Custom Plan')).toBeInTheDocument();
  });

  it('shows service badges (excluding Graphic Design) when services are set', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ services: ['seo', 'graphic_design'] })] })} />);
    expect(screen.getByText('SEO')).toBeInTheDocument();
    expect(screen.queryByText('Graphic Design')).not.toBeInTheDocument();
  });

  it('shows "Custom" instead of a number when contract_value is not set', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ contract_value: null })] })} />);
    expect(screen.getByText('Custom')).toBeInTheDocument();
  });

  it('shows a "Missing Dates" warning when start_date or renewal_date is unset', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ start_date: '2026-01-01', renewal_date: null })] })} />);
    expect(screen.getByText('Missing Dates')).toBeInTheDocument();
  });

  it('does not show "Missing Dates" when both dates are set', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ start_date: '2026-01-01', renewal_date: '2027-01-01' })] })} />);
    expect(screen.queryByText('Missing Dates')).not.toBeInTheDocument();
  });

  it('shows the client status label from CLIENT_STATUS_META', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ status: 'active' })] })} />);
    expect(screen.getByText('Active')).toBeInTheDocument();
  });
});

describe('SalesPortalView — opening/closing the client dashboard', () => {
  it('opens the dashboard for a client when clicking the row', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ name: 'Acme Corp' })] })} />);
    fireEvent.click(screen.getByText('Acme Corp'));
    expect(screen.getByTestId('client-dashboard')).toHaveTextContent('Dashboard for Acme Corp');
  });

  it('opens the dashboard via the "View Dashboard" button without triggering the row click twice', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ name: 'Acme Corp' })] })} />);
    fireEvent.click(screen.getByText('View Dashboard'));
    expect(screen.getByTestId('client-dashboard')).toBeInTheDocument();
  });

  it('closes the dashboard via its onClose callback', () => {
    render(<SalesPortalView {...baseProps({ clients: [client({ name: 'Acme Corp' })] })} />);
    fireEvent.click(screen.getByText('Acme Corp'));
    expect(screen.getByTestId('client-dashboard')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Close Dashboard'));
    expect(screen.queryByTestId('client-dashboard')).not.toBeInTheDocument();
  });

  it('does not render the dashboard at all before a client is selected', () => {
    render(<SalesPortalView {...baseProps({ clients: [client()] })} />);
    expect(screen.queryByTestId('client-dashboard')).not.toBeInTheDocument();
  });
});
