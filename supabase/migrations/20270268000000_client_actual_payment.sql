-- ============================================================================
-- Owner's 2026-12-28 request: a real, stored "Actual Payment" field on
-- clients — not just a live, unsaved preview (see the Client Registration
-- form's existing display-only "Actual amount paid" line).
-- ============================================================================
--
-- Manually-editable, same convention as due_value/remaining_value
-- (20260923100000_client_payment_tracking.sql) — an AM/AM Team Lead can type
-- over it later via Edit Client if the real paid amount ever needs
-- correcting (a discount applied after the fact, a different payment
-- schedule, etc.), exactly like due_value/remaining_value already work.
--
-- Nothing computes or writes this column automatically server-side: the
-- frontend fills it with a sensible default (due_value - remaining_value) at
-- registration time, same formula as lib/clientPayment.ts's
-- actualPaidAtRegistration, but the AM can override that default before
-- submitting, and the stored value — once set — always wins over the
-- derived one everywhere this figure is shown (AM Renewal's Achieved
-- summary/combined feed/New Client tab, Sales Portal's Total Contract
-- Value card). A null actual_payment (every client registered before this
-- column existed) still falls back to the due_value - remaining_value
-- derivation, so no historical row suddenly reads 0.
--
-- No RLS change needed, same reasoning as the due_value/remaining_value
-- migration: this schema has no column-level RLS, so a new column rides
-- clients_update_am_assignment_rls's existing row-level UPDATE grant.
-- ============================================================================

begin;

alter table public.clients
  add column if not exists actual_payment numeric;

commit;
