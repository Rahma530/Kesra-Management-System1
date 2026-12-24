-- Owner's 2026-12-23 request: the AM Renewal screen's transfer-screenshot/contract upload fields
-- (Record Payment, Add Installment, Renewal History edit, Payment History edit, Percentage
-- Agreement record+edit) only ever accepted exactly one file each — owner reports real "special
-- cases" need more than one (e.g. a transfer split across two screenshots, or a multi-page
-- contract scanned as separate images). This migration converts every one of these single-path
-- text columns to text[] arrays, and rewrites every RPC that reads/writes them accordingly.
--
-- Scope (confirmed with owner — applies to ALL FOUR places this pattern is reused, not just
-- Record Payment):
--   - client_renewal_payments.transfer_screenshot_path -> transfer_screenshot_paths text[]
--   - client_renewal_payments.new_contract_path         -> new_contract_paths text[]
--   - client_renewal_events.transfer_screenshot_path     -> transfer_screenshot_paths text[]
--     (this table has no contract column at all — see 20270225000000's own comment: a renewal
--     event's "contract" is only ever a read-only reference to the client's real client_contracts
--     row, never stored per-event; that part is untouched by this migration)
--   - client_percentage_agreements.transfer_screenshot_path -> transfer_screenshot_paths text[]
--
-- Data-preserving: each old column's single value is backfilled into a one-element array before
-- the old column is dropped, so no existing proof/contract is lost.
--
-- Storage/RLS note: no bucket or storage.objects policy changes needed — every existing policy
-- scopes by (storage.foldername(name))[1] (the client_id folder segment), never by filename
-- structure, so multiple files per field just live as multiple objects under the same client_id
-- folder, one upload call each, same as today.

begin;

-- ===========================================================================================
-- 1. client_renewal_payments
-- ===========================================================================================

alter table public.client_renewal_payments
  add column transfer_screenshot_paths text[],
  add column new_contract_paths text[];

update public.client_renewal_payments
set transfer_screenshot_paths = array[transfer_screenshot_path],
    new_contract_paths = case when new_contract_path is not null then array[new_contract_path] else '{}'::text[] end;

alter table public.client_renewal_payments
  alter column transfer_screenshot_paths set not null,
  alter column new_contract_paths set not null,
  alter column new_contract_paths set default '{}'::text[],
  add constraint client_renewal_payments_screenshot_paths_check
    check (array_length(transfer_screenshot_paths, 1) is not null and array_length(transfer_screenshot_paths, 1) > 0);

alter table public.client_renewal_payments
  drop column transfer_screenshot_path,
  drop column new_contract_path;

-- ===========================================================================================
-- 2. client_renewal_events
-- ===========================================================================================

alter table public.client_renewal_events
  add column transfer_screenshot_paths text[] not null default '{}'::text[];

update public.client_renewal_events
set transfer_screenshot_paths = case when transfer_screenshot_path is not null then array[transfer_screenshot_path] else '{}'::text[] end;

alter table public.client_renewal_events
  drop column transfer_screenshot_path;

-- ===========================================================================================
-- 3. client_percentage_agreements
-- ===========================================================================================

alter table public.client_percentage_agreements
  add column transfer_screenshot_paths text[];

update public.client_percentage_agreements
set transfer_screenshot_paths = array[transfer_screenshot_path];

alter table public.client_percentage_agreements
  alter column transfer_screenshot_paths set not null,
  add constraint client_percentage_agreements_screenshot_paths_check
    check (array_length(transfer_screenshot_paths, 1) is not null and array_length(transfer_screenshot_paths, 1) > 0);

alter table public.client_percentage_agreements
  drop column transfer_screenshot_path;

-- ===========================================================================================
-- 4. record_client_renewal_payment — 20270228000000's signature, array-ified.
-- ===========================================================================================

drop function if exists public.record_client_renewal_payment(text, numeric, numeric, text, integer, text, date, text);

create function public.record_client_renewal_payment(
  p_client_id text,
  p_renewal_value numeric,
  p_amount_paid numeric,
  p_payment_channel text,
  p_renewal_duration_months integer,
  p_transfer_screenshot_paths text[],
  p_next_renewal_date date,
  p_new_contract_paths text[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text;
  v_caller_role text;
  v_sequence integer;
  v_payment_id text;
  v_event_id text;
  v_old_renewal_date date;
begin
  v_caller_id := public.app_user_id();

  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to record a renewal payment.';
  end if;

  v_caller_role := public.app_user_role();

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to record a renewal payment for this client.';
  end if;

  if p_renewal_value is null or p_renewal_value <= 0 then
    raise exception 'Renewal value must be a positive amount.';
  end if;

  if p_amount_paid is null or p_amount_paid <= 0 then
    raise exception 'Amount paid must be a positive amount.';
  end if;

  if p_payment_channel not in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank') then
    raise exception 'Unknown payment channel.';
  end if;

  if p_renewal_duration_months not in (1, 3, 6, 12) then
    raise exception 'Renewal duration must be 1, 3, 6, or 12 months.';
  end if;

  if p_transfer_screenshot_paths is null or array_length(p_transfer_screenshot_paths, 1) is null or array_length(p_transfer_screenshot_paths, 1) = 0 then
    raise exception 'At least one transfer screenshot is required to record a renewal payment.';
  end if;

  if p_next_renewal_date is null then
    raise exception 'The next renewal date is required — it is never auto-calculated.';
  end if;

  v_old_renewal_date := v_client.renewal_date;
  v_sequence := coalesce(v_client.renewal_history_count, 0) + 1;
  v_payment_id := gen_random_uuid()::text;
  v_event_id := gen_random_uuid()::text;

  insert into public.client_renewal_payments (
    id, client_id, renewal_sequence, renewal_value, amount_paid, payment_channel,
    renewal_duration_months, transfer_screenshot_paths, new_contract_paths, recorded_by
  ) values (
    v_payment_id, p_client_id, v_sequence, p_renewal_value, p_amount_paid, p_payment_channel,
    p_renewal_duration_months, p_transfer_screenshot_paths, coalesce(p_new_contract_paths, '{}'), v_caller_id
  );

  insert into public.client_renewal_events (
    id, client_id, completed_target_date, actual_renewal_date, renewal_sequence, recorded_by
  ) values (
    v_event_id, p_client_id, coalesce(v_old_renewal_date, p_next_renewal_date), current_date, v_sequence, v_caller_id
  );

  update public.clients
  set renewal_value = p_renewal_value,
      contract_value = p_renewal_value,
      renewal_date = p_next_renewal_date,
      status = 'active',
      renewal_history_count = v_sequence
  where id = p_client_id;

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'renewal_sequence', v_sequence,
    'confirmed', true,
    'event_id', v_event_id
  );
end;
$$;

revoke all on function public.record_client_renewal_payment(text, numeric, numeric, text, integer, text[], date, text[]) from public, anon;
grant execute on function public.record_client_renewal_payment(text, numeric, numeric, text, integer, text[], date, text[]) to authenticated;

-- ===========================================================================================
-- 5. update_client_renewal_payment — 20270226000000's signature, array-ified. Same coalesce
-- semantics: a null array parameter leaves the existing stored array untouched.
-- ===========================================================================================

drop function if exists public.update_client_renewal_payment(text, numeric, numeric, text, integer, text, text);

create function public.update_client_renewal_payment(
  p_payment_id text,
  p_renewal_value numeric,
  p_amount_paid numeric,
  p_payment_channel text,
  p_renewal_duration_months integer,
  p_transfer_screenshot_paths text[] default null,
  p_new_contract_paths text[] default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id   text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_client_id   text;
  v_am_agent_id text;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit a renewal payment.';
  end if;

  select p.client_id into v_client_id
  from public.client_renewal_payments p
  where p.id = p_payment_id
  for update;

  if not found then
    raise exception 'Payment record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to edit this payment record.';
  end if;

  if p_renewal_value is null or p_renewal_value <= 0 then
    raise exception 'Renewal value must be a positive amount.';
  end if;
  if p_amount_paid is null or p_amount_paid <= 0 then
    raise exception 'Amount paid must be a positive amount.';
  end if;
  if p_payment_channel not in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank') then
    raise exception 'Unknown payment channel.';
  end if;
  if p_renewal_duration_months not in (1, 3, 6, 12) then
    raise exception 'Renewal duration must be 1, 3, 6, or 12 months.';
  end if;

  update public.client_renewal_payments
     set renewal_value = p_renewal_value,
         amount_paid = p_amount_paid,
         payment_channel = p_payment_channel,
         renewal_duration_months = p_renewal_duration_months,
         transfer_screenshot_paths = coalesce(p_transfer_screenshot_paths, transfer_screenshot_paths),
         new_contract_paths = coalesce(p_new_contract_paths, new_contract_paths)
   where id = p_payment_id;
end;
$$;

revoke all on function public.update_client_renewal_payment(text, numeric, numeric, text, integer, text[], text[]) from public, anon;
grant execute on function public.update_client_renewal_payment(text, numeric, numeric, text, integer, text[], text[]) to authenticated;

-- ===========================================================================================
-- 6. record_renewal_installment — 20270222000000's signature, array-ified.
-- ===========================================================================================

drop function if exists public.record_renewal_installment(text, numeric, text, text);

create function public.record_renewal_installment(
  p_client_id text,
  p_amount_paid numeric,
  p_payment_channel text,
  p_transfer_screenshot_paths text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text;
  v_caller_role text;
  v_sequence integer;
  v_latest public.client_renewal_payments;
  v_payment_id text;
begin
  v_caller_id := public.app_user_id();

  if auth.uid() is null or v_caller_id is null then
    raise exception 'You must be signed in as a KMS employee to record a renewal payment.';
  end if;

  v_caller_role := public.app_user_role();

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to record a renewal payment for this client.';
  end if;

  if p_amount_paid is null or p_amount_paid <= 0 then
    raise exception 'Amount paid must be a positive amount.';
  end if;

  if p_payment_channel not in ('mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank') then
    raise exception 'Unknown payment channel.';
  end if;

  if p_transfer_screenshot_paths is null or array_length(p_transfer_screenshot_paths, 1) is null or array_length(p_transfer_screenshot_paths, 1) = 0 then
    raise exception 'At least one transfer screenshot is required to record a renewal payment.';
  end if;

  if v_client.renewal_history_count is null or v_client.renewal_history_count < 1 then
    raise exception 'This client has no confirmed renewal yet — use Record Payment first, then add further installments here.';
  end if;

  v_sequence := v_client.renewal_history_count;

  select * into v_latest
  from public.client_renewal_payments
  where client_id = p_client_id and renewal_sequence = v_sequence
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'No payment record found for this client''s current renewal cycle.';
  end if;

  v_payment_id := gen_random_uuid()::text;

  insert into public.client_renewal_payments (
    id, client_id, renewal_sequence, renewal_value, amount_paid, payment_channel,
    renewal_duration_months, transfer_screenshot_paths, new_contract_paths, recorded_by
  ) values (
    v_payment_id, p_client_id, v_sequence, v_latest.renewal_value, p_amount_paid, p_payment_channel,
    v_latest.renewal_duration_months, p_transfer_screenshot_paths, '{}', v_caller_id
  );

  return jsonb_build_object('payment_id', v_payment_id, 'renewal_sequence', v_sequence);
end;
$$;

revoke all on function public.record_renewal_installment(text, numeric, text, text[]) from public;
revoke all on function public.record_renewal_installment(text, numeric, text, text[]) from anon;
grant execute on function public.record_renewal_installment(text, numeric, text, text[]) to authenticated;

-- ===========================================================================================
-- 7. update_client_renewal_event — 20270225000000's signature, array-ified. Contract remains
-- untouched (never stored per-event — see this migration's header comment).
-- ===========================================================================================

drop function if exists public.update_client_renewal_event(text, date, date, text);

create function public.update_client_renewal_event(
  p_event_id text,
  p_completed_target_date date,
  p_actual_renewal_date date,
  p_transfer_screenshot_paths text[] default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id   text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_client_id   text;
  v_am_agent_id text;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit a renewal record.';
  end if;

  select e.client_id into v_client_id
  from public.client_renewal_events e
  where e.id = p_event_id
  for update;

  if not found then
    raise exception 'Renewal record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to edit this renewal record.';
  end if;

  if p_completed_target_date is null then
    raise exception 'The target date is required.';
  end if;
  if p_actual_renewal_date is null then
    raise exception 'The confirmed date is required.';
  end if;

  update public.client_renewal_events
     set completed_target_date = p_completed_target_date,
         actual_renewal_date = p_actual_renewal_date,
         transfer_screenshot_paths = coalesce(p_transfer_screenshot_paths, transfer_screenshot_paths)
   where id = p_event_id;
end;
$$;

revoke all on function public.update_client_renewal_event(text, date, date, text[]) from public, anon;
grant execute on function public.update_client_renewal_event(text, date, date, text[]) to authenticated;

-- ===========================================================================================
-- 8. delete_client_renewal_event — 20270227000000's signature. Internal aggregation flattened to
-- read the (now-array) transfer_screenshot_paths/new_contract_paths columns via unnest. Returned
-- jsonb shape ('removed_payment_paths') is unchanged — still a flat array of Storage paths.
-- ===========================================================================================

create or replace function public.delete_client_renewal_event(p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id        text := public.app_user_id();
  v_caller_role      text := public.app_user_role();
  v_client_id        text;
  v_sequence         integer;
  v_am_agent_id      text;
  v_new_max          integer;
  v_removed_paths    text[];
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to delete a renewal record.';
  end if;

  select e.client_id, e.renewal_sequence into v_client_id, v_sequence
  from public.client_renewal_events e
  where e.id = p_event_id
  for update;

  if not found then
    raise exception 'Renewal record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id for update;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to delete this renewal record.';
  end if;

  -- Flatten every payment row's two path arrays into one list before deleting the rows — this
  -- RPC can delete the metadata rows, but Storage cleanup itself is the frontend's job.
  select array_remove(array_agg(elem), null)
  into v_removed_paths
  from public.client_renewal_payments p,
       lateral unnest(p.transfer_screenshot_paths || coalesce(p.new_contract_paths, '{}')) as elem
  where p.client_id = v_client_id and p.renewal_sequence = v_sequence;

  delete from public.client_renewal_payments
  where client_id = v_client_id and renewal_sequence = v_sequence;

  delete from public.client_renewal_events where id = p_event_id;

  select max(renewal_sequence) into v_new_max
  from public.client_renewal_events
  where client_id = v_client_id;

  update public.clients
     set renewal_history_count = coalesce(v_new_max, 0)
   where id = v_client_id;

  return jsonb_build_object('removed_payment_paths', coalesce(to_jsonb(v_removed_paths), '[]'::jsonb));
end;
$$;

-- ===========================================================================================
-- 9. delete_client_renewal_payment — same flattening fix for the cascade-delete branch.
-- ===========================================================================================

create or replace function public.delete_client_renewal_payment(p_payment_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id            text := public.app_user_id();
  v_caller_role          text := public.app_user_role();
  v_client_id            text;
  v_sequence             integer;
  v_created_at           timestamptz;
  v_am_agent_id          text;
  v_earliest_created_at  timestamptz;
  v_is_first_payment     boolean;
  v_event_deleted        boolean := false;
  v_new_max              integer;
  v_new_history_count    integer;
  v_removed_paths        text[];
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to delete a renewal payment.';
  end if;

  select p.client_id, p.renewal_sequence, p.created_at into v_client_id, v_sequence, v_created_at
  from public.client_renewal_payments p
  where p.id = p_payment_id
  for update;

  if not found then
    raise exception 'Payment record not found.';
  end if;

  select c.am_agent_id into v_am_agent_id from public.clients c where c.id = v_client_id for update;

  if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead')
    and not (v_caller_role = 'am_agent' and v_am_agent_id is not distinct from v_caller_id) then
    raise exception 'You do not have permission to delete this payment record.';
  end if;

  select min(p.created_at) into v_earliest_created_at
  from public.client_renewal_payments p
  where p.client_id = v_client_id and p.renewal_sequence = v_sequence;

  v_is_first_payment := (v_earliest_created_at = v_created_at);

  if v_is_first_payment then
    select array_remove(array_agg(elem), null)
    into v_removed_paths
    from public.client_renewal_payments p,
         lateral unnest(p.transfer_screenshot_paths || coalesce(p.new_contract_paths, '{}')) as elem
    where p.client_id = v_client_id and p.renewal_sequence = v_sequence;

    delete from public.client_renewal_payments
    where client_id = v_client_id and renewal_sequence = v_sequence;

    delete from public.client_renewal_events
    where client_id = v_client_id and renewal_sequence = v_sequence;
    if found then
      v_event_deleted := true;
    end if;

    select max(renewal_sequence) into v_new_max
    from public.client_renewal_events
    where client_id = v_client_id;

    v_new_history_count := coalesce(v_new_max, 0);

    update public.clients
       set renewal_history_count = v_new_history_count
     where id = v_client_id;
  else
    delete from public.client_renewal_payments where id = p_payment_id;
  end if;

  return jsonb_build_object(
    'event_deleted', v_event_deleted,
    'new_renewal_history_count', v_new_history_count,
    'removed_payment_paths', coalesce(to_jsonb(v_removed_paths), '[]'::jsonb)
  );
end;
$$;

-- ===========================================================================================
-- 10. record_client_percentage_agreement — 20270260000000's signature, array-ified.
-- ===========================================================================================

drop function if exists public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
);

create function public.record_client_percentage_agreement(
  p_client_id text,
  p_target_value numeric,
  p_agreement_start_date date,
  p_agreement_end_date date,
  p_duration_months smallint,
  p_calculation_mode text,
  p_percentage_rate numeric,
  p_commission_amount numeric,
  p_payment_channel text,
  p_transfer_screenshot_paths text[],
  p_contract_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_event_id text;
  v_end_date date;
  v_commission numeric;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to record a Percentage Agreement.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if not (
    v_caller_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id)
  ) then
    raise exception 'You do not have permission to record a Percentage Agreement for this client.';
  end if;

  if p_target_value is null or p_target_value <= 0 then
    raise exception 'The target value must be a positive amount.';
  end if;

  if p_agreement_start_date is null then
    raise exception 'The agreement start date is required.';
  end if;

  if p_agreement_end_date is not null then
    v_end_date := p_agreement_end_date;
  elsif p_duration_months is not null and p_duration_months > 0 then
    v_end_date := p_agreement_start_date + (p_duration_months || ' months')::interval;
  else
    raise exception 'Either an agreement end date or a duration in months must be provided.';
  end if;

  if v_end_date < p_agreement_start_date then
    raise exception 'The agreement end date cannot be before the start date.';
  end if;

  if p_calculation_mode = 'percentage' then
    if p_percentage_rate is null or p_percentage_rate <= 0 or p_percentage_rate > 100 then
      raise exception 'The percentage rate must be between 0 and 100.';
    end if;
    v_commission := round(p_target_value * p_percentage_rate / 100, 2);
  elsif p_calculation_mode = 'fixed_amount' then
    if p_commission_amount is null or p_commission_amount <= 0 then
      raise exception 'The commission amount must be a positive amount.';
    end if;
    v_commission := p_commission_amount;
  else
    raise exception 'calculation_mode must be percentage or fixed_amount.';
  end if;

  if p_transfer_screenshot_paths is null or array_length(p_transfer_screenshot_paths, 1) is null or array_length(p_transfer_screenshot_paths, 1) = 0 then
    raise exception 'At least one transfer proof screenshot is required.';
  end if;

  if p_payment_channel is null then
    raise exception 'A payment channel (جهة التحويل) is required.';
  end if;

  if p_contract_id is not null and not exists (
    select 1 from public.client_contracts where id = p_contract_id and client_id = p_client_id
  ) then
    raise exception 'The referenced contract does not belong to this client.';
  end if;

  v_event_id := gen_random_uuid()::text;

  insert into public.client_percentage_agreements (
    id, client_id, target_value, agreement_start_date, agreement_end_date, duration_months,
    calculation_mode, percentage_rate, commission_amount, payment_channel,
    transfer_screenshot_paths, contract_id, recorded_by
  ) values (
    v_event_id, p_client_id, p_target_value, p_agreement_start_date, v_end_date, p_duration_months,
    p_calculation_mode, p_percentage_rate, v_commission, p_payment_channel,
    p_transfer_screenshot_paths, p_contract_id, v_caller_id
  );

  return jsonb_build_object(
    'event_id', v_event_id,
    'commission_amount', v_commission,
    'agreement_end_date', v_end_date
  );
end;
$$;

revoke all on function public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text[], text
) from public, anon;
grant execute on function public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text[], text
) to authenticated;

-- ===========================================================================================
-- 11. update_client_percentage_agreement — 20270261000000's signature, array-ified.
-- ===========================================================================================

drop function if exists public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
);

create function public.update_client_percentage_agreement(
  p_event_id text,
  p_target_value numeric,
  p_agreement_start_date date,
  p_agreement_end_date date,
  p_duration_months smallint,
  p_calculation_mode text,
  p_percentage_rate numeric,
  p_commission_amount numeric,
  p_payment_channel text,
  p_transfer_screenshot_paths text[],
  p_contract_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_event public.client_percentage_agreements;
  v_client public.clients;
  v_end_date date;
  v_commission numeric;
  v_screenshot_paths text[];
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to edit a Percentage Agreement.';
  end if;

  select * into v_event from public.client_percentage_agreements where id = p_event_id for update;
  if not found then
    raise exception 'Percentage Agreement record not found.';
  end if;

  select * into v_client from public.clients where id = v_event.client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if not (
    v_caller_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id)
  ) then
    raise exception 'You do not have permission to edit this Percentage Agreement.';
  end if;

  if p_target_value is null or p_target_value <= 0 then
    raise exception 'The target value must be a positive amount.';
  end if;

  if p_agreement_start_date is null then
    raise exception 'The agreement start date is required.';
  end if;

  if p_agreement_end_date is not null then
    v_end_date := p_agreement_end_date;
  elsif p_duration_months is not null and p_duration_months > 0 then
    v_end_date := p_agreement_start_date + (p_duration_months || ' months')::interval;
  else
    raise exception 'Either an agreement end date or a duration in months must be provided.';
  end if;

  if v_end_date < p_agreement_start_date then
    raise exception 'The agreement end date cannot be before the start date.';
  end if;

  if p_calculation_mode = 'percentage' then
    if p_percentage_rate is null or p_percentage_rate <= 0 or p_percentage_rate > 100 then
      raise exception 'The percentage rate must be between 0 and 100.';
    end if;
    v_commission := round(p_target_value * p_percentage_rate / 100, 2);
  elsif p_calculation_mode = 'fixed_amount' then
    if p_commission_amount is null or p_commission_amount <= 0 then
      raise exception 'The commission amount must be a positive amount.';
    end if;
    v_commission := p_commission_amount;
  else
    raise exception 'calculation_mode must be percentage or fixed_amount.';
  end if;

  if p_payment_channel is null then
    raise exception 'A payment channel (جهة التحويل) is required.';
  end if;

  if p_contract_id is not null and not exists (
    select 1 from public.client_contracts where id = p_contract_id and client_id = v_event.client_id
  ) then
    raise exception 'The referenced contract does not belong to this client.';
  end if;

  v_screenshot_paths := coalesce(p_transfer_screenshot_paths, v_event.transfer_screenshot_paths);

  update public.client_percentage_agreements
  set target_value = p_target_value,
      agreement_start_date = p_agreement_start_date,
      agreement_end_date = v_end_date,
      duration_months = p_duration_months,
      calculation_mode = p_calculation_mode,
      percentage_rate = case when p_calculation_mode = 'percentage' then p_percentage_rate else null end,
      commission_amount = v_commission,
      payment_channel = p_payment_channel,
      transfer_screenshot_paths = v_screenshot_paths,
      contract_id = p_contract_id
  where id = p_event_id;

  return jsonb_build_object(
    'event_id', p_event_id,
    'commission_amount', v_commission,
    'agreement_end_date', v_end_date,
    -- Paths that were on the OLD array but are no longer on the new one — lets the frontend clean
    -- up exactly the orphaned storage objects (same purpose as the old single-path version's
    -- 'old_transfer_screenshot_path', generalized to arrays).
    'removed_screenshot_paths',
    case when p_transfer_screenshot_paths is not null
      then coalesce(to_jsonb(array(select unnest(v_event.transfer_screenshot_paths) except select unnest(p_transfer_screenshot_paths))), '[]'::jsonb)
      else '[]'::jsonb
    end
  );
end;
$$;

revoke all on function public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text[], text
) from public, anon;
grant execute on function public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text[], text
) to authenticated;

-- ===========================================================================================
-- 12. delete_client_percentage_agreement — return shape generalized to the array column.
-- ===========================================================================================

create or replace function public.delete_client_percentage_agreement(p_event_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_caller_id text := public.app_user_id();
  v_caller_role text := public.app_user_role();
  v_event public.client_percentage_agreements;
  v_client public.clients;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to delete a Percentage Agreement.';
  end if;

  select * into v_event from public.client_percentage_agreements where id = p_event_id for update;
  if not found then
    raise exception 'Percentage Agreement record not found.';
  end if;

  select * into v_client from public.clients where id = v_event.client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if not (
    v_caller_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id)
  ) then
    raise exception 'You do not have permission to delete this Percentage Agreement.';
  end if;

  delete from public.client_percentage_agreements where id = p_event_id;

  return jsonb_build_object('client_id', v_event.client_id, 'transfer_screenshot_paths', to_jsonb(v_event.transfer_screenshot_paths));
end;
$$;

commit;
