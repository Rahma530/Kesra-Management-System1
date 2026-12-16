-- Owner's 2026-12-16 request: a 4th tab on ClientRenewalsPage.tsx ("Percentage"/"نسبة"), alongside
-- the existing Renewal, New Client and Upsell tabs. Distinct business event from all three: the
-- client and their AM agree on a revenue TARGET over a period (a month, 3 months, or whatever was
-- agreed) and, once that target is actually hit, the client pays a commission on it — either a %
-- of the target or a flat agreed amount (owner confirmed both calculation modes are needed, and
-- both a hand-typed end date and a duration-in-months entry are needed for the agreement period).
--
-- Modeled directly on client_upsell_events (20270229000000) and client_renewal_payments
-- (20270113000000): one row per realized commission event, written at the moment the AM manually
-- confirms the target was hit (owner's explicit call — no separate automated verification against
-- any revenue figure elsewhere in the system) and uploads payment proof, same as a renewal
-- payment. Reuses the exact same "جهة الدفع" (Paid To) channel list and transfer-screenshot
-- pattern renewal payments already have — same storage/RLS shape, new dedicated bucket.
--
-- commission_amount is always computed/validated server-side in record_client_percentage_agreement
-- below, never trusted from the client as-is: for calculation_mode = 'percentage' it's
-- round(target_value * percentage_rate / 100, 2); for 'fixed_amount' it's whatever the AM typed,
-- validated to be a positive number. contract_id is an optional pointer to whichever
-- client_contracts row was the client's latest/current contract at the moment this was recorded
-- (ClientRenewalsPage.tsx shows it for reference, same contract already visible on Client
-- Dashboard) — purely informational, never enforced.
--
-- Counts toward the same AM's "Achieved" figure in Team Performance/Achievements, alongside
-- renewal payments, Upsells and New Client registrations — see the matching frontend change in
-- ClientRenewalsPage.tsx's employeeStats.

begin;

create table public.client_percentage_agreements (
  id text primary key,
  client_id text not null references public.clients (id),
  target_value numeric not null check (target_value > 0),
  agreement_start_date date not null,
  agreement_end_date date not null,
  -- Optional — only set when the AM chose "duration in months" entry instead of hand-typing an
  -- end date directly; purely for display (so the tab can show "3 months" rather than just two
  -- dates). agreement_end_date is always the authoritative figure either way.
  duration_months smallint check (duration_months is null or duration_months > 0),
  calculation_mode text not null check (calculation_mode in ('percentage', 'fixed_amount')),
  percentage_rate numeric check (percentage_rate is null or (percentage_rate > 0 and percentage_rate <= 100)),
  commission_amount numeric not null check (commission_amount > 0),
  payment_channel text not null check (
    payment_channel in ('masry', 'al_mashreq', 'western_union', 'saudi_bank', 'mahdy', 'tabby', 'tamara', 'kesra')
  ),
  transfer_screenshot_path text not null,
  contract_id text references public.client_contracts (id),
  recorded_by text not null references public.users (id),
  created_at timestamptz not null default now(),
  constraint client_percentage_agreements_dates_check check (agreement_end_date >= agreement_start_date),
  constraint client_percentage_agreements_mode_check check (
    (calculation_mode = 'percentage' and percentage_rate is not null)
    or (calculation_mode = 'fixed_amount' and percentage_rate is null)
  )
);

create index idx_client_percentage_agreements_client_id on public.client_percentage_agreements (client_id);
create index idx_client_percentage_agreements_recorded_by on public.client_percentage_agreements (recorded_by);

alter table public.client_percentage_agreements enable row level security;

-- Same visibility scope as client_renewal_payments: this is AM collections/commission data, not
-- the general client record — executive/head_of_technical/am_team_lead, plus the client's own
-- am_agent. Deliberately excludes Sales/head_of_sales and department team leads, same reasoning.
create policy "client_percentage_agreements_select_rls" on public.client_percentage_agreements
for select to authenticated
using (
  public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
  or (public.app_user_role() = 'am_agent' and public.client_am_agent_is_caller(client_id))
);

grant select on public.client_percentage_agreements to authenticated;
revoke insert, update, delete on public.client_percentage_agreements from authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'client-percentage-agreements',
  'client-percentage-agreements',
  false,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "client_percentage_agreements_objects_select_rls" on storage.objects
for select to authenticated
using (
  bucket_id = 'client-percentage-agreements'
  and (
    public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(name))[1])
  )
);

create policy "client_percentage_agreements_objects_insert_rls" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'client-percentage-agreements'
  and (
    public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
    or public.client_am_agent_is_caller((storage.foldername(name))[1])
  )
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
  p_transfer_screenshot_path text,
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

  if p_transfer_screenshot_path is null or length(trim(p_transfer_screenshot_path)) = 0 then
    raise exception 'A transfer proof screenshot is required.';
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
    transfer_screenshot_path, contract_id, recorded_by
  ) values (
    v_event_id, p_client_id, p_target_value, p_agreement_start_date, v_end_date, p_duration_months,
    p_calculation_mode, p_percentage_rate, v_commission, p_payment_channel,
    p_transfer_screenshot_path, p_contract_id, v_caller_id
  );

  return jsonb_build_object(
    'event_id', v_event_id,
    'commission_amount', v_commission,
    'agreement_end_date', v_end_date
  );
end;
$$;

revoke all on function public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
) from public, anon;
grant execute on function public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
) to authenticated;

commit;
