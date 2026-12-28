import type { ClientRecord } from '../types/database';

// Actual amount paid/collected on a client's engagement, as opposed to contract_value (labeled
// "Monthly Retainer" in ClientRegistrationModal) — the client's recurring MONTHLY figure, i.e.
// what's EXPECTED to be collected each cycle, not a one-off payment amount at all.
//
// Priority order (owner's 2026-12-28 request added the first one — a real, stored field, not just
// a derived number):
//  1. actual_payment, when set — a manually-editable figure (same convention as
//     due_value/remaining_value below) that always wins once an AM has actually recorded or
//     corrected it, because only a human can know the true paid amount in edge cases (partial
//     discounts, an unusual payment schedule, etc.) that due_value - remaining_value alone can't
//     capture. The registration form fills this with the derivation below as a starting
//     suggestion, but the AM can override it before submitting.
//  2. due_value (ClientRegistrationModal's "Total Contract Value" field — the full signed
//     engagement value, captured at registration by whoever registers the client, Sales included)
//     minus remaining_value (its "Remaining Amount" field — whatever of that is still
//     outstanding) — same convention as ClientDashboard's own "Fully Paid"/"Pending Payment"
//     badge, which treats a null/0 remaining_value as nothing outstanding. Used whenever
//     actual_payment hasn't been set (every client registered before that column existed, or
//     whose AM left it blank).
//  3. contract_value/renewal_value — only for a client registered before due_value/remaining_value
//     existed either, so historical/incomplete rows don't suddenly read 0.
//
// Shared because this one mistake (reading contract_value where the actual paid/collected amount
// was meant) has now been found independently in four places across two screens: the AM Renewal
// page's Achieved summary, its combined Achievements feed, its New Client tab's own list, and the
// Sales Portal's "Total Contract Value" KPI card (all 2026-12-28) — one shared function means it
// only needs fixing, and testing, once.
export function actualPaidAtRegistration(
  client: Pick<ClientRecord, 'actual_payment' | 'due_value' | 'remaining_value' | 'contract_value' | 'renewal_value'>
): number {
  if (client.actual_payment != null) return Math.max(0, Number(client.actual_payment));
  return client.due_value != null
    ? Math.max(0, Number(client.due_value) - Number(client.remaining_value ?? 0))
    : Number(client.contract_value ?? client.renewal_value ?? 0);
}
