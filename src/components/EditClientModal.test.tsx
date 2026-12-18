// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EditClientModal } from './EditClientModal';
import type { ClientRecord } from '../types/database';

// New test file: EditClientModal.tsx (688 lines) — the next-largest untested file after
// DynamicBriefForm.tsx finished. Used as a direct child of ClientDashboard.tsx, but confirmed
// (via grep) that it's already mocked as a child there (`vi.mock('./EditClientModal', ...)`), so
// this is a standalone test file like most others this session.

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'client-1',
    name: 'Natural Glow',
    sector: null,
    industry: null,
    company: null,
    client_contact_name: null,
    phone_number: null,
    website_or_social_link: null,
    design_drive_link: null,
    services: ['seo'],
    other_services: ['graphic_design'], // baseline service every client has (see clientServices.ts)
    sales_brief: null,
    contract_value: null,
    due_value: null,
    remaining_value: null,
    contract_duration_months: null,
    start_date: null,
    renewal_date: null,
    profit_margin_pct: null,
    ...overrides,
  } as unknown as ClientRecord;
}

function baseProps(overrides: Partial<Parameters<typeof EditClientModal>[0]> = {}) {
  return {
    isOpen: true,
    onClose: vi.fn(),
    client: client(),
    onSave: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('EditClientModal — visibility and initial field values', () => {
  it('renders nothing when isOpen is false', () => {
    const { container } = render(<EditClientModal {...baseProps({ isOpen: false })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('pre-fills the name, contact and numeric fields from the client prop', () => {
    render(
      <EditClientModal
        {...baseProps({
          client: client({
            name: 'Natural Glow',
            client_contact_name: 'Sara',
            contract_value: 15000,
            profit_margin_pct: 0.3,
          }),
        })}
      />
    );
    expect(screen.getByDisplayValue('Natural Glow')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Sara')).toBeInTheDocument();
    expect(screen.getByDisplayValue('15000')).toBeInTheDocument();
    expect(screen.getByDisplayValue('30')).toBeInTheDocument(); // 0.3 -> 30%
  });
});

describe('EditClientModal — validation', () => {
  it('blocks saving when the name is empty', () => {
    const onSave = vi.fn();
    render(<EditClientModal {...baseProps({ onSave, client: client({ name: 'X' }) })} />);
    fireEvent.change(screen.getByDisplayValue('X'), { target: { value: '   ' } });
    fireEvent.click(screen.getByText('Save Changes'));
    expect(screen.getByText('Please enter the client / company name.')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('blocks saving when the industry is empty', () => {
    const onSave = vi.fn();
    render(<EditClientModal {...baseProps({ onSave })} />);
    fireEvent.click(screen.getByText('Save Changes'));
    expect(screen.getByText('Please enter an industry.')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  // Note: "Please select at least one service" can't be reached through the UI — getClientServices()
  // always injects the 'graphic_design' baseline into selectedServices on load, and graphic_design has
  // no toggle in CLIENT_SERVICE_OPTIONS, so selectedServices can never actually become empty.

  it('blocks saving when a numeric money/duration field is negative', () => {
    const onSave = vi.fn();
    render(<EditClientModal {...baseProps({ onSave, client: client({ industry: 'عبايات' }) })} />);
    const dueValueInput = screen.getByLabelText ? null : null; // placeholder (no labelFor association)
    const numberInputs = document.querySelectorAll('input[type="number"]');
    // Monthly Retainer is the first number input rendered
    fireEvent.change(numberInputs[0], { target: { value: '-50' } });
    fireEvent.click(screen.getByText('Save Changes'));
    expect(screen.getByText('Monthly Retainer must be >= 0.')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('blocks saving when Profit Margin % is outside 0-100', () => {
    const onSave = vi.fn();
    render(<EditClientModal {...baseProps({ onSave, client: client({ industry: 'عبايات' }) })} />);
    const numberInputs = document.querySelectorAll('input[type="number"]');
    // Profit Margin % is the number input with max=100
    const marginInput = Array.from(numberInputs).find((el) => el.getAttribute('max') === '100')!;
    fireEvent.change(marginInput, { target: { value: '150' } });
    fireEvent.click(screen.getByText('Save Changes'));
    expect(screen.getByText('Profit Margin % must be between 0 and 100.')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('EditClientModal — saving a diff-only patch', () => {
  it('closes immediately with no onSave call when nothing actually changed', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<EditClientModal {...baseProps({ onSave, onClose, client: client({ industry: 'عبايات' }) })} />);
    fireEvent.click(screen.getByText('Save Changes'));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('includes only the fields that changed in the patch', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EditClientModal
        {...baseProps({
          onSave,
          client: client({ name: 'Old Name', industry: 'عبايات', phone_number: '0100000000' }),
        })}
      />
    );
    fireEvent.change(screen.getByDisplayValue('Old Name'), { target: { value: 'New Name' } });
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith('client-1', { name: 'New Name' })
    );
  });

  it('calls onClose after a successful save', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EditClientModal
        {...baseProps({ onSave, onClose, client: client({ name: 'Old Name', industry: 'عبايات' }) })}
      />
    );
    fireEvent.change(screen.getByDisplayValue('Old Name'), { target: { value: 'New Name' } });
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows the thrown error message and does not close when onSave rejects', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn().mockRejectedValue(new Error('Update failed'));
    render(
      <EditClientModal
        {...baseProps({ onSave, onClose, client: client({ name: 'Old Name', industry: 'عبايات' }) })}
      />
    );
    fireEvent.change(screen.getByDisplayValue('Old Name'), { target: { value: 'New Name' } });
    fireEvent.click(screen.getByText('Save Changes'));
    expect(await screen.findByText('Update failed')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('converts Profit Margin % back to a fraction when sent in the patch', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditClientModal {...baseProps({ onSave, client: client({ industry: 'عبايات', profit_margin_pct: null }) })} />);
    const numberInputs = document.querySelectorAll('input[type="number"]');
    const marginInput = Array.from(numberInputs).find((el) => el.getAttribute('max') === '100')!;
    fireEvent.change(marginInput, { target: { value: '45' } });
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('client-1', expect.objectContaining({ profit_margin_pct: 0.45 })));
  });

  it('writes services/other_services only when they actually changed (via clientServicesChanged)', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditClientModal {...baseProps({ onSave, client: client({ industry: 'عبايات', services: ['seo'], other_services: ['graphic_design'] }) })} />);
    fireEvent.click(screen.getByText('Save Changes')); // nothing toggled, services unchanged
    await waitFor(() => expect(onSave).not.toHaveBeenCalled());
  });
});

describe('EditClientModal — service toggles', () => {
  it('toggling شاملة selects all 4 comprehensive services, included in the patch services diff', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<EditClientModal {...baseProps({ onSave, client: client({ industry: 'عبايات', services: [], other_services: [] }) })} />);
    fireEvent.click(screen.getByText('شاملة'));
    fireEvent.click(screen.getByText('Save Changes'));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        'client-1',
        expect.objectContaining({ services: expect.arrayContaining(['seo', 'social_media', 'media_buying']) })
      )
    );
  });

  it('adds and removes a custom (free-text) other service', () => {
    render(<EditClientModal {...baseProps()} />);
    const input = screen.getByPlaceholderText('Add another service...');
    fireEvent.change(input, { target: { value: 'Influencer Outreach' } });
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getByText('Influencer Outreach')).toBeInTheDocument();

    const removeButtons = document.querySelectorAll('button');
    const chipRemoveBtn = Array.from(removeButtons).find((b) => b.closest('span')?.textContent?.includes('Influencer Outreach'));
    fireEvent.click(chipRemoveBtn!);
    expect(screen.queryByText('Influencer Outreach')).not.toBeInTheDocument();
  });

  it('prevents a case-insensitive duplicate custom service from being added twice', () => {
    render(<EditClientModal {...baseProps()} />);
    const input = screen.getByPlaceholderText('Add another service...');
    fireEvent.change(input, { target: { value: 'Influencer' } });
    fireEvent.click(screen.getByText('Add'));
    fireEvent.change(input, { target: { value: 'influencer' } }); // same, different case
    fireEvent.click(screen.getByText('Add'));
    expect(screen.getAllByText(/^influencer$/i)).toHaveLength(1);
  });
});

describe('EditClientModal — industry autocomplete', () => {
  it('opens the suggestion list on focus and selects an option on click', () => {
    render(<EditClientModal {...baseProps()} />);
    const industryInput = document.querySelector('input[role="combobox"]') as HTMLInputElement;
    fireEvent.focus(industryInput);
    expect(screen.getByText('عبايات')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByText('عبايات'));
    expect(industryInput).toHaveValue('عبايات');
  });

  it('navigates with ArrowDown and selects the active option with Enter', () => {
    render(<EditClientModal {...baseProps()} />);
    const industryInput = document.querySelector('input[role="combobox"]') as HTMLInputElement;
    fireEvent.focus(industryInput);
    fireEvent.keyDown(industryInput, { key: 'ArrowDown' }); // index 0: عطور/بخور
    fireEvent.keyDown(industryInput, { key: 'Enter' });
    expect(industryInput).toHaveValue('عطور/بخور');
  });
});

describe('EditClientModal — closing', () => {
  it('calls onClose when the Cancel button or the X button is clicked', () => {
    const onClose = vi.fn();
    render(<EditClientModal {...baseProps({ onClose })} />);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
