import type { ClientRecord } from '../types/database';

// Actual amount paid/collected on a client's engagement, as opposed to contract_value (labeled
// "Monthly Retainer" in ClientRegistrationModal) — the client's recurring MONTHLY figure, i.e.
// what's EXPECTED to be collected each cycle, not a one-off payment amount at all.
//
// Real paid = due_value (ClientRegistrationModal's "Total Contract Value" field — the full signed
// engagement value, captured at registration by whoever registers the client, Sales included)
// minus remaining_value (its "Remaining Amount" field — whatever of that is still outstanding) —
// same convention as ClientDashboard's own "Fully Paid"/"Pending Payment" badge, which treats a
// null/0 remaining_value as nothing outstanding. Falls back to contract_value/renewal_value only
// for a client registered before due_value/remaining_value existed on this record (or never given
// one), so historical/incomplete rows don't suddenly read 0.
//
// Shared because this one mistake (reading contract_value where the actual paid/collected amount
// was meant) has now been found independently in three places on two different screens: the AM
// Renewal page's Achieved summary, its combined Achievements feed, its New Client tab's own list
// (all three 2026-12-28), and the Sales Portal's "Total Contract Value" KPI card (also
// 2026-12-28) — one shared function means it only needs fixing, and testing, once.
export function actualPaidAtRegistration(client: Pick<ClientRecord, 'due_value' | 'remaining_value' | 'contract_value' | 'renewal_value'>): number {
  return client.due_value != null
    ? Math.max(0, Number(client.due_value) - Number(client.remaining_value ?? 0))
    : Number(client.contract_value ?? client.renewal_value ?? 0);
}
