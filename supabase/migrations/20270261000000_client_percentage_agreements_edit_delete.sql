-- Owner's 2026-12-16 follow-up: Edit/Delete on a recorded Percentage agreement, same as every
-- other row type on this page already has.
--
-- Permission: client_percentage_agreements is financial/commission data with payment proof,
-- same category as client_renewal_payments (not the looser "anyone who can see the client" rule
-- client_upsell_events uses) — so edit/delete here follow the SAME role check the INSERT path
-- (record_client_percentage_agreement, 20270260000000) already uses: executive/head_of_technical/
-- am_team_lead, or the client's own am_agent. Matches this table's own SELECT RLS exactly.
--
-- Unlike client_upsell_events, a Percentage agreement never mutates public.clients at all (no
-- services/renewal_value/contract_value side effect to reverse-and-replay) — so, unlike
-- update_client_upsell_event/delete_client_upsell_event, there is no "still the client's current
-- state" invariant to protect here. Editing/deleting is always safe to do directly.
--
-- commission_amount is recomputed/validated server-side on edit exactly like on insert — never
-- trusted from the frontend. p_transfer_screenshot_path is optional on edit (null keeps the
-- existing proof unchanged); the frontend only uploads a new file and passes a new path when the
-- AM actually chose to replace it.

begin;

create or replace function public.update_client_percentage_agreement(
  p_event_id text,
  p_target_value numeric,
  p_agreement_start_date date,
  p_agreement_end_date date,
  p_duration_months smallint,
  p_calculation_mode text,
  p_percentage_rate numeric,
  p_commission_amount numeric,
  p_payment_channel text,
  p_transfer_screenshot_path text,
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
  v_screenshot_path text;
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

  v_screenshot_path := coalesce(p_transfer_screenshot_path, v_event.transfer_screenshot_path);

  update public.client_percentage_agreements
  set target_value = p_target_value,
      agreement_start_date = p_agreement_start_date,
      agreement_end_date = v_end_date,
      duration_months = p_duration_months,
      calculation_mode = p_calculation_mode,
      percentage_rate = case when p_calculation_mode = 'percentage' then p_percentage_rate else null end,
      commission_amount = v_commission,
      payment_channel = p_payment_channel,
      transfer_screenshot_path = v_screenshot_path,
      contract_id = p_contract_id
  where id = p_event_id;

  return jsonb_build_object(
    'event_id', p_event_id,
    'commission_amount', v_commission,
    'agreement_end_date', v_end_date,
    -- Lets the frontend know the OLD path if it changed, so it can clean up the orphaned storage
    -- object (same pattern record_client_renewal_payment's edit path leaves to the caller).
    'old_transfer_screenshot_path',
    case when p_transfer_screenshot_path is not null and p_transfer_screenshot_path <> v_event.transfer_screenshot_path
      then v_event.transfer_screenshot_path else null end
  );
end;
$$;

revoke all on function public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
) from public, anon;
grant execute on function public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
) to authenticated;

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

  return jsonb_build_object('client_id', v_event.client_id, 'transfer_screenshot_path', v_event.transfer_screenshot_path);
end;
$$;

revoke all on function public.delete_client_percentage_agreement(text) from public, anon;
grant execute on function public.delete_client_percentage_agreement(text) to authenticated;

-- Lets the frontend clean up the orphaned screenshot object after a full delete, or after an edit
-- that replaced the proof with a new upload — same policy shape as
-- client_renewal_payments_objects_delete_rls (20270213000000).
create policy "client_percentage_agreements_objects_delete_rls" on storage.objects
for delete to authenticated
using (
  bucket_id = 'client-percentage-agreements'
  and (
    public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(name))[1])
  )
);

commit;
