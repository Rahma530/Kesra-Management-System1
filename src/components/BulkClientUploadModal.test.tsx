// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BulkClientUploadModal } from './BulkClientUploadModal';
import type { UserRecord, ClientRecord } from '../types/database';

// New test file: BulkClientUploadModal.tsx (550 lines) — the next-largest untested file after
// EmployeeLogin.tsx finished. Standalone (confirmed via grep — referenced but not mocked
// elsewhere). Mocks papaparse so CSV rows can be fed in directly as JS objects instead of real
// file-parsing (the component only takes the CSV path when the uploaded file name ends .csv,
// which this mock still requires).
vi.mock('papaparse', () => ({
  default: {
    parse: (_file: File, options: any) => {
      options.complete({ data: (globalThis as any).__mockCsvRows || [] });
    },
  },
}));

function setMockRows(rows: Record<string, any>[]) {
  (globalThis as any).__mockCsvRows = rows;
}

function csvFile() {
  return new File(['x'], 'clients.csv', { type: 'text/csv' });
}

function user(overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'u1', name: 'Sara', role: 'am_agent', auth_id: 'auth-1', deactivated_at: null, ...overrides } as UserRecord;
}

function baseRow(overrides: Record<string, any> = {}) {
  return { name: 'Apex Trading', industry: 'عطور/بخور', services: 'seo', ...overrides };
}

function baseProps(overrides: Partial<Parameters<typeof BulkClientUploadModal>[0]> = {}) {
  return {
    isOpen: true,
    onClose: vi.fn(),
    currentUser: user({ role: 'am_team_lead' }),
    users: [user({ id: 'lead1', name: 'Lead One', role: 'am_team_lead' })],
    clients: [],
    onAddClientRow: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

async function upload(rows: Record<string, any>[]) {
  setMockRows(rows);
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(fileInput, { target: { files: [csvFile()] } });
  await waitFor(() => expect(screen.queryByText('Processing...')).not.toBeInTheDocument());
}

beforeEach(() => {
  setMockRows([]);
});

describe('BulkClientUploadModal — row validation', () => {
  it('skips a row with a missing name', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ name: '' })]);
    expect(screen.getByText('Missing name')).toBeInTheDocument();
    expect(screen.getByText('1 skipped')).toBeInTheDocument();
  });

  it('skips a row with no services or other_services at all', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ services: '', other_services: '' })]);
    expect(screen.getByText('Missing services')).toBeInTheDocument();
  });

  it('skips a row with an invalid sector', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ sector: 'Retail' })]);
    expect(screen.getByText('Invalid sector (valid: E-Commerce, Service)')).toBeInTheDocument();
  });

  it('skips a row with a non-numeric contract_value', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ contract_value: 'abc' })]);
    expect(screen.getByText('contract_value is not a number')).toBeInTheDocument();
  });

  it('skips a row with an invalid start_date', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ start_date: 'not-a-date' })]);
    expect(screen.getByText('start_date is not a valid date')).toBeInTheDocument();
  });

  it('skips a duplicate row (same name+phone_number as an existing client)', async () => {
    const existing = { id: 'c1', name: 'Apex Trading', phone_number: '0100000000' } as unknown as ClientRecord;
    render(<BulkClientUploadModal {...baseProps({ clients: [existing] })} />);
    await upload([baseRow({ phone_number: '0100000000' })]);
    expect(screen.getByText('Duplicate name + phone_number')).toBeInTheDocument();
  });

  it('skips the second of two duplicate rows within the same file', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ phone_number: '0111111111' }), baseRow({ phone_number: '0111111111' })]);
    expect(screen.getByText('1 added')).toBeInTheDocument();
    expect(screen.getByText('1 skipped')).toBeInTheDocument();
  });
});

describe('BulkClientUploadModal — AM Team Lead auto-assignment', () => {
  it('auto-assigns the sole active AM Team Lead when am_team_lead_name is blank', async () => {
    const onAddClientRow = vi.fn().mockResolvedValue(undefined);
    render(<BulkClientUploadModal {...baseProps({ onAddClientRow })} />);
    await upload([baseRow()]);
    await waitFor(() => expect(onAddClientRow).toHaveBeenCalledWith(expect.objectContaining({ am_team_lead_id: 'lead1' })));
    expect(screen.getByText('1 added')).toBeInTheDocument();
  });

  it('rejects the row when no active AM Team Lead exists and none is named', async () => {
    render(<BulkClientUploadModal {...baseProps({ users: [] })} />);
    await upload([baseRow()]);
    expect(screen.getByText('am_team_lead_name is required: no active AM Team Lead exists')).toBeInTheDocument();
  });

  it('rejects the row when multiple active AM Team Leads exist and none is named', async () => {
    render(
      <BulkClientUploadModal
        {...baseProps({ users: [user({ id: 'lead1', role: 'am_team_lead' }), user({ id: 'lead2', role: 'am_team_lead' })] })}
      />
    );
    await upload([baseRow()]);
    expect(screen.getByText('am_team_lead_name is required: multiple active AM Team Leads exist, specify one')).toBeInTheDocument();
  });

  it('rejects the row when a named AM Team Lead is not found among active leads', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([baseRow({ am_team_lead_name: 'Nonexistent Lead' })]);
    expect(screen.getByText('No active AM Team Lead named "Nonexistent Lead"')).toBeInTheDocument();
  });
});

describe('BulkClientUploadModal — AM Agent assignment (management uploads only)', () => {
  it('resolves am_agent_name only for a management/leadership upload', async () => {
    const onAddClientRow = vi.fn().mockResolvedValue(undefined);
    render(
      <BulkClientUploadModal
        {...baseProps({
          currentUser: user({ role: 'executive' }),
          users: [user({ id: 'lead1', role: 'am_team_lead' }), user({ id: 'agent1', name: 'Agent One', role: 'am_agent' })],
          onAddClientRow,
        })}
      />
    );
    await upload([baseRow({ am_agent_name: 'Agent One' })]);
    await waitFor(() => expect(onAddClientRow).toHaveBeenCalledWith(expect.objectContaining({ am_agent_id: 'agent1' })));
  });
});

describe('BulkClientUploadModal — successful row payload and summary', () => {
  it('builds the full payload with services split via splitClientServices', async () => {
    const onAddClientRow = vi.fn().mockResolvedValue(undefined);
    render(<BulkClientUploadModal {...baseProps({ onAddClientRow })} />);
    await upload([baseRow({ services: 'seo;media_buying', other_services: 'interface', contract_value: '5000' })]);
    await waitFor(() =>
      expect(onAddClientRow).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Apex Trading',
          services: expect.arrayContaining(['seo', 'media_buying']),
          other_services: expect.arrayContaining(['interface']),
          contract_value: 5000,
        })
      )
    );
  });

  it('reports a failed row with the thrown error message, without aborting the rest of the file', async () => {
    const onAddClientRow = vi.fn().mockRejectedValueOnce(new Error('Insert failed: duplicate key'));
    render(<BulkClientUploadModal {...baseProps({ onAddClientRow })} />);
    await upload([baseRow({ name: 'Bad Row', phone_number: '01' }), baseRow({ name: 'Good Row', phone_number: '02' })]);
    expect(screen.getByText('Insert failed: duplicate key')).toBeInTheDocument();
    expect(screen.getByText('1 added')).toBeInTheDocument();
    expect(screen.getByText('1 failed')).toBeInTheDocument();
  });

  it('shows a warning for unrecognized CSV headers without blocking valid rows', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([{ ...baseRow(), bogus_column: 'xyz' }]);
    expect(screen.getByText(/Unrecognized column.*\(ignored\): bogus_column/)).toBeInTheDocument();
    expect(screen.getByText('1 added')).toBeInTheDocument();
  });

  it('shows an error for a file with no data rows', async () => {
    render(<BulkClientUploadModal {...baseProps()} />);
    await upload([]);
    expect(screen.getByText('That file has no data rows.')).toBeInTheDocument();
  });
});

describe('BulkClientUploadModal — role-based copy and visibility', () => {
  it('renders nothing when isOpen is false', () => {
    const { container } = render(<BulkClientUploadModal {...baseProps({ isOpen: false })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the sales-specific instructional copy for a sales upload', () => {
    render(<BulkClientUploadModal {...baseProps({ currentUser: user({ role: 'sales' }) })} />);
    expect(screen.getByText(/routed to Account Management, same as a single registration/)).toBeInTheDocument();
  });

  it('includes am_agent_name in the template columns only for a management upload', () => {
    const { rerender } = render(<BulkClientUploadModal {...baseProps({ currentUser: user({ role: 'am_agent' }) })} />);
    expect(screen.queryByText(/am_agent_name/)).not.toBeInTheDocument();
    rerender(<BulkClientUploadModal {...baseProps({ currentUser: user({ role: 'executive' }) })} />);
    expect(screen.getByText(/am_agent_name/)).toBeInTheDocument();
  });
});
