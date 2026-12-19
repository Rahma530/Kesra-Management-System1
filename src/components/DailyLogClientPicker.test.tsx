// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ClientRecord } from '../types/database';
import { DailyLogClientPicker } from './DailyLogClientPicker';

const clients: ClientRecord[] = [
  { id: 'north', name: 'North Studio', status: 'active', services: [] },
  {
    id: 'harbor', name: 'Harbor Studio', status: 'active', services: [],
    client_contact_name: 'Mona Saad', phone_number: '202-555-0112',
  },
  { id: 'cedar', name: 'Cedar Market', status: 'active', services: [], client_contact_name: null, phone_number: null },
];

function renderPicker(initialSelection: string[] = [], availableClients = clients) {
  const onChange = vi.fn<(ids: string[]) => void>();

  function Harness() {
    const [selectedClientIds, setSelectedClientIds] = useState(initialSelection);
    return (
      <DailyLogClientPicker
        clients={availableClients}
        selectedClientIds={selectedClientIds}
        onChange={(ids) => {
          onChange(ids);
          setSelectedClientIds(ids);
        }}
      />
    );
  }

  render(<Harness />);
  return onChange;
}

function searchFor(value: string) {
  fireEvent.change(screen.getByPlaceholderText('Search clients...'), { target: { value } });
}

describe('DailyLogClientPicker', () => {
  it('shows all clients unselected and explains the no-client option', () => {
    const onChange = renderPicker();

    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.queryByRole('checkbox', { checked: true })).not.toBeInTheDocument();
    expect(screen.getByText(/No client selected.*not specific to one client/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Select all' })).toBeEnabled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    { query: '  hArBoR  ', expected: ['Harbor Studio'] },
    { query: 'mOnA', expected: ['Harbor Studio'] },
    { query: '555-0112', expected: ['Harbor Studio'] },
    { query: '   ', expected: ['North Studio', 'Harbor Studio', 'Cedar Market'] },
  ])('filters client names, contact names and phone numbers ($query)', ({ query, expected }) => {
    const onChange = renderPicker();

    searchFor(query);

    expect(screen.getAllByRole('checkbox')).toHaveLength(expected.length);
    for (const name of expected) {
      expect(screen.getByRole('checkbox', { name })).toBeInTheDocument();
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('adds and removes individual clients while updating the selection count', () => {
    const onChange = renderPicker(['north']);
    const north = screen.getByRole('checkbox', { name: 'North Studio' });
    const harbor = screen.getByRole('checkbox', { name: 'Harbor Studio' });

    expect(north).toBeChecked();
    expect(harbor).not.toBeChecked();
    expect(screen.getByText(/1 client selected/)).toBeInTheDocument();

    fireEvent.click(harbor);
    expect(harbor).toBeChecked();
    expect(screen.getByText(/2 clients selected.*one log entry will be saved for each/)).toBeInTheDocument();

    fireEvent.click(north);
    expect(north).not.toBeChecked();
    expect(harbor).toBeChecked();
    expect(screen.getByText(/1 client selected/)).toBeInTheDocument();
    expect(onChange.mock.calls).toEqual([[['north', 'harbor']], [['harbor']]]);
  });

  it('selects each visible search result once and preserves clients selected outside the search', () => {
    const onChange = renderPicker(['cedar', 'north']);

    searchFor('studio');
    expect(screen.queryByRole('checkbox', { name: 'Cedar Market' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(['cedar', 'north', 'harbor']);
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    expect(screen.getByText(/3 clients selected/)).toBeInTheDocument();
    searchFor('');
    expect(screen.getByRole('checkbox', { name: 'Cedar Market' })).toBeChecked();
  });

  it('selects the full list when there is no search filter', () => {
    const onChange = renderPicker();

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(['north', 'harbor', 'cedar']);
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(3);
  });

  it('disables Select all with no search results and still lets users clear hidden selections', () => {
    const onChange = renderPicker(['north', 'cedar']);

    searchFor('unmatched client');
    expect(screen.getByText('No clients match.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled();
    expect(screen.getByText(/2 clients selected/)).toBeInTheDocument();

    const clear = screen.getByRole('button', { name: 'Clear' });
    fireEvent.click(clear);
    expect(onChange).toHaveBeenCalledExactlyOnceWith([]);
    expect(clear).toBeDisabled();
    expect(screen.getByText(/No client selected/)).toBeInTheDocument();
    searchFor('');
    expect(screen.queryByRole('checkbox', { checked: true })).not.toBeInTheDocument();
  });

  it('shows the empty state and disables selection actions when there are no clients', () => {
    renderPicker([], []);

    expect(screen.getByText('No clients match.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select all' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
  });
});
