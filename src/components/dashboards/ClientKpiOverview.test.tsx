// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ClientKpiOverview } from './ClientKpiOverview';
import type { ClientRecord } from '../../types/database';

// New test file: ClientKpiOverview.tsx (303 lines) — next-largest untested file after
// MergeClientsModal.tsx finished. Standalone (mocked as a stub child in DashboardHub.test.tsx).
// Pure props-driven (single `clients` prop, no supabase calls) — the clock is pinned with
// vi.setSystemTime so "current month"/period defaults are deterministic across runs.

function client(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: 'c1',
    status: 'active',
    contract_value: 1000,
    start_date: null,
    churned_at: null,
    created_at: '2025-01-01',
    ...overrides,
  } as ClientRecord;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ClientKpiOverview — snapshot stat tiles', () => {
  it('computes MRR from active+renewal+paused only (excludes onboarding/closed)', () => {
    const clients = [
      client({ id: '1', status: 'active', contract_value: 1000 }),
      client({ id: '2', status: 'renewal', contract_value: 2000 }),
      client({ id: '3', status: 'paused', contract_value: 500 }),
      client({ id: '4', status: 'onboarding', contract_value: 9999 }),
      client({ id: '5', status: 'closed', contract_value: 9999 }),
    ];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getByText('3,500 SAR')).toBeInTheDocument();
  });

  it('shows Active Clients count and the onboarding/paused caption breakdown', () => {
    const clients = [
      client({ id: '1', status: 'active' }),
      client({ id: '2', status: 'renewal' }),
      client({ id: '3', status: 'onboarding' }),
      client({ id: '4', status: 'paused' }),
    ];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getByText('Active Clients').parentElement!.parentElement).toHaveTextContent('2');
    expect(screen.getByText('1 onboarding, 1 paused')).toBeInTheDocument();
  });

  it('shows Total Clients and Closed Clients with its percentage caption', () => {
    const clients = [
      client({ id: '1', status: 'active' }),
      client({ id: '2', status: 'closed' }),
      client({ id: '3', status: 'closed' }),
      client({ id: '4', status: 'closed' }),
      client({ id: '5', status: 'onboarding' }),
    ];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getAllByText('Total Clients')[0].parentElement!.parentElement).toHaveTextContent('5');
    expect(screen.getByText('Closed Clients').parentElement!.parentElement).toHaveTextContent('3');
    expect(screen.getByText('60% of total, all-time')).toBeInTheDocument();
  });

  it('shows "0% of total" when there are no clients at all', () => {
    render(<ClientKpiOverview clients={[]} />);
    expect(screen.getByText('0% of total, all-time')).toBeInTheDocument();
  });
});

describe('ClientKpiOverview — Churn Rate card', () => {
  it('shows N/A when no client existed at the start of the period', () => {
    render(<ClientKpiOverview clients={[client({ created_at: '2026-06-10' })]} />); // created inside June, not before period start
    expect(screen.getByText('N/A')).toBeInTheDocument();
  });

  it('computes the churn rate from clients closed in-period over clients that existed at period start', () => {
    const clients = [
      client({ id: '1', created_at: '2025-01-01', status: 'closed', churned_at: '2026-06-05' }), // churned in June (monthly period)
      client({ id: '2', created_at: '2025-01-01', status: 'active' }),
      client({ id: '3', created_at: '2026-06-12' }), // created mid-June, doesn't count toward the base
    ];
    render(<ClientKpiOverview clients={clients} />);
    // 1 churned / 2 existed-at-start = 50%
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 clients, 2026-06')).toBeInTheDocument();
  });

  it('switching churn granularity changes the computed rate and label', () => {
    const clients = [
      client({ id: '1', created_at: '2025-01-01', status: 'closed', churned_at: '2026-04-05' }), // churned in April — outside the monthly (June) window, inside the quarterly one
      client({ id: '2', created_at: '2025-01-01', status: 'active' }),
    ];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getByText('0%')).toBeInTheDocument(); // monthly: no churn in June, but base > 0
    fireEvent.click(screen.getByText('Quarterly'));
    expect(screen.getByText('50%')).toBeInTheDocument();
  });
});

describe('ClientKpiOverview — Client Onboarding section', () => {
  it('defaults to the current month and counts new/total/active/hold as of period end', () => {
    const clients = [
      client({ id: '1', start_date: '2026-06-03', status: 'active' }), // onboarded this month
      client({ id: '2', start_date: '2026-05-01', status: 'paused' }), // onboarded before, still counted in totals
      client({ id: '3', start_date: '2026-07-01' }), // onboarded after period end — excluded
      client({ id: '4', start_date: null }), // unknown join date
    ];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getByText('Onboarded on/before 2026-06-30')).toBeInTheDocument();
    // Total as of end: clients 1 and 2 (3 excluded — after period end)
    const totalTile = screen.getAllByText('Total Clients')[1]; // second "Total Clients" tile (onboarding section)
    expect(totalTile.parentElement!.parentElement).toHaveTextContent('2');
    expect(screen.getByText('Onboarded 2026-06-01 → 2026-06-30')).toBeInTheDocument();
  });

  it('shows the "Unknown Join Date" count for clients with no start_date, unaffected by the period', () => {
    const clients = [client({ start_date: null }), client({ id: '2', start_date: null }), client({ id: '3', start_date: '2026-06-01' })];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getByText('Unknown Join Date').parentElement!.parentElement).toHaveTextContent('2');
  });

  it('shows clients closed in-period via the churned_at field', () => {
    const clients = [client({ status: 'closed', churned_at: '2026-06-10', start_date: '2025-01-01' })];
    render(<ClientKpiOverview clients={clients} />);
    expect(screen.getByText('Closed').parentElement!.parentElement).toHaveTextContent('1');
  });

  it('switching to a custom date range recomputes the onboarding stats for that range', () => {
    const clients = [client({ start_date: '2026-03-15' })];
    render(<ClientKpiOverview clients={clients} />);
    fireEvent.click(screen.getByText('Custom Range'));
    const dateInputs = document.querySelectorAll('input[type="date"]');
    fireEvent.change(dateInputs[0], { target: { value: '2026-03-01' } });
    fireEvent.change(dateInputs[1], { target: { value: '2026-03-31' } });
    expect(screen.getByText('Onboarded on/before 2026-03-31')).toBeInTheDocument();
    const newClientsTile = screen.getByText('New Clients');
    expect(newClientsTile.parentElement!.parentElement).toHaveTextContent('1');
  });
});
