import type {
  ClientPercentageAgreementRecord,
  ClientRecord,
  ClientRenewalPaymentRecord,
  ClientUpsellEventRecord,
} from '../types/database';
import { actualPaidAtRegistration } from './clientPayment';

// Extracted 2026-12-29 from ClientRenewalsPage.tsx's employeeStats/targetAchievedSummary, which
// is where the owner's "Achieved" figure has lived (and been refined) since 2026-11-19. Moved
// here as a standalone, shared, pure function — same reasoning as clientPayment.ts's
// actualPaidAtRegistration: this exact formula (which four sources count, with which field, over
// which date range) had already drifted once (actualPaidAtRegistration's own 2026-12-28 bug fix)
// because it was duplicated rather than shared. Anything that needs "how much has the company/an
// AM actually achieved" — the AM Renewal screen itself, a future report, or an external read-only
// consumer like the KMS Executive Assistant's Edge Function — must call this, not re-derive it.
//
// IMPORTANT for the Executive Assistant Edge Function specifically: Supabase Edge Functions in
// this repo only ever import from files inside their own supabase/functions/<name>/ directory
// (see ai-router's providers/*.ts, never a ../../src/lib import) — there's no build step that
// bundles the Vite frontend's src/ tree into a Deno function. So executive-assistant-get-dashboard
// cannot literally import this file; it carries its own Deno copy of this exact formula instead,
// with a comment pointing back here. If you change the business rule below (which four sources
// count, which field each contributes, the date-range semantics), update that copy too, or the
// artifact's "real" revenue number will quietly drift from this one — the same class of bug this
// file exists to prevent in the first place.
//
// The owner's own "month" for renewal targets is a fixed, recurring 24th-to-23rd billing cycle,
// not the calendar month — named after the month the cycle ENDS in (24 Nov-23 Dec is "December").
export function businessMonthKeyFor(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  const bumped = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (date.getUTCDate() >= 24 ? 1 : 0), 1));
  return bumped.toISOString().slice(0, 7);
}

export interface AchievedRevenueInputs {
  clientRenewalPayments: Pick<ClientRenewalPaymentRecord, 'amount_paid' | 'payment_date' | 'recorded_by'>[];
  clientUpsellEvents: Pick<ClientUpsellEventRecord, 'added_value' | 'created_at' | 'recorded_by'>[];
  clientPercentageAgreements: Pick<ClientPercentageAgreementRecord, 'commission_amount' | 'created_at' | 'recorded_by'>[];
  clients: Pick<
    ClientRecord,
    'am_renewal_registered_by' | 'created_at' | 'actual_payment' | 'due_value' | 'remaining_value' | 'contract_value' | 'renewal_value'
  >[];
  // Empty/undefined bound means unrestricted on that side — same convention as every date-range
  // filter on ClientRenewalsPage.tsx (dueDateFrom/dueDateTo).
  dateFrom?: string | null;
  dateTo?: string | null;
  // Restrict to these recorded_by/am_renewal_registered_by ids only, when set (visibleAgentIds on
  // the page). Omit/undefined means every employee counts, same as that page's own convention.
  agentIds?: Set<string> | null;
}

// Sums all four of the owner's approved "Achieved" sources — renewal payments, Upsells, New
// Client registrations, and Percentage-agreement commissions — into one per-employee map, over
// the given date range. This is the exact logic employeeStats used to inline directly in
// ClientRenewalsPage.tsx; nothing about the business rule changed in this extraction.
export function computeAchievedByEmployee(inputs: AchievedRevenueInputs): Map<string, number> {
  const { clientRenewalPayments, clientUpsellEvents, clientPercentageAgreements, clients, dateFrom, dateTo, agentIds } = inputs;
  const achievedByEmployee = new Map<string, number>();

  clientRenewalPayments
    .filter(
      (p) =>
        (!dateFrom || p.payment_date >= dateFrom) &&
        (!dateTo || p.payment_date <= dateTo) &&
        (!agentIds || agentIds.has(p.recorded_by))
    )
    .forEach((p) => {
      achievedByEmployee.set(p.recorded_by, (achievedByEmployee.get(p.recorded_by) || 0) + p.amount_paid);
    });

  clientUpsellEvents
    .filter(
      (e) =>
        (!dateFrom || e.created_at.slice(0, 10) >= dateFrom) &&
        (!dateTo || e.created_at.slice(0, 10) <= dateTo) &&
        (!agentIds || agentIds.has(e.recorded_by))
    )
    .forEach((e) => {
      achievedByEmployee.set(e.recorded_by, (achievedByEmployee.get(e.recorded_by) || 0) + e.added_value);
    });

  clients
    .filter(
      (c) =>
        !!c.am_renewal_registered_by &&
        (!dateFrom || (c.created_at || '').slice(0, 10) >= dateFrom) &&
        (!dateTo || (c.created_at || '').slice(0, 10) <= dateTo) &&
        (!agentIds || agentIds.has(c.am_renewal_registered_by as string))
    )
    .forEach((c) => {
      const registeredBy = c.am_renewal_registered_by as string;
      const value = actualPaidAtRegistration(c);
      if (!Number.isNaN(value) && value > 0) {
        achievedByEmployee.set(registeredBy, (achievedByEmployee.get(registeredBy) || 0) + value);
      }
    });

  clientPercentageAgreements
    .filter(
      (e) =>
        (!dateFrom || e.created_at.slice(0, 10) >= dateFrom) &&
        (!dateTo || e.created_at.slice(0, 10) <= dateTo) &&
        (!agentIds || agentIds.has(e.recorded_by))
    )
    .forEach((e) => {
      achievedByEmployee.set(e.recorded_by, (achievedByEmployee.get(e.recorded_by) || 0) + e.commission_amount);
    });

  return achievedByEmployee;
}

// Convenience for anything that only wants the company-wide total, not the per-employee split
// (e.g. the Executive Assistant's "Total Revenue" KPI) — same sum targetAchievedSummary already
// computed from employeeStats, just without needing the per-employee map built first.
export function computeTotalAchieved(inputs: AchievedRevenueInputs): number {
  const byEmployee = computeAchievedByEmployee(inputs);
  let total = 0;
  byEmployee.forEach((value) => { total += value; });
  return total;
}
