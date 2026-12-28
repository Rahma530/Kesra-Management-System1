-- Owner's 2026-12-28 decision (partially reverses 20270237000000_upsell_decoupled_from_client_record.sql):
-- found via a real case (client "Natural Glow") where SEO was added to the client's actual
-- record through Edit Client FIRST, and only afterward was an Upsell logged to record the
-- financial credit for it. That order makes it impossible to ever reliably tell, from an Upsell
-- event alone, whether the service it names was genuinely NEW to the client at that moment or
-- had already been there a while — by the time the Upsell is logged, the client's record has
-- already been changed by the separate, earlier Edit Client step.
--
-- Owner's fix: going forward, Upsell is the entry point for adding a new service — not Edit
-- Client. So record_client_upsell now writes the picked service straight onto the client's own
-- services/other_services, automatically, the moment the Upsell is recorded — Client Dashboard
-- reflects it immediately, with no separate manual Edit Client step needed for the service itself.
--
-- Scope is intentionally narrow: ONLY services/other_services are written here. The client's
-- actual contract_value/renewal_value/due_value/remaining_value are NOT touched by this —
-- 20270237000000's reasoning for keeping those manual-only (via Edit Client) still holds
-- unchanged; this migration does not revisit that part of the 2026-12-05 decision at all.
--
-- Practically this also makes "was this service new or already held" unambiguous again: since
-- p_services/p_other_services (computed client-side, ClientRenewalsPage.tsx's UpsellPopover) is
-- always the client's existing services merged with whatever was just picked, writing it straight
-- back is a safe no-op when the picked service was already held (the merge produces the same set
-- that's already there) and correctly adds it when it wasn't.
--
-- Same function signature as the current record_client_upsell (20270251000000) — a plain CREATE
-- OR REPLACE is safe, no DROP needed (parameter names/types/order are unchanged).
--
-- Rollback: re-apply 20270251000000_upsell_added_value_not_total.sql's record_client_upsell body
-- (identical except for the new "update public.clients" statement removed).
begin;

create or replace function public.record_client_upsell(
  p_client_id text,
  p_services text[],
  p_other_services text[],
  p_added_service text,
  p_added_other_service text,
  p_added_value numeric,
  p_payment_channel text default null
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
  v_previous_value numeric;
  v_new_renewal_value numeric;
  v_event_id text;
  v_services_added text[];
  v_other_services_added text[];
  v_cycle_start date;
begin
  if auth.uid() is null or v_caller_id is null or v_caller_role is null then
    raise exception 'You must be signed in as a KMS employee to record an Upsell.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client not found.';
  end if;

  if not (
    v_caller_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_caller_role = 'am_agent' and v_client.am_agent_id is not distinct from v_caller_id)
  ) then
    raise exception 'You do not have permission to record an Upsell for this client.';
  end if;

  if not (p_services <@ array['seo', 'social_media', 'media_buying']) then
    raise exception 'services must only contain seo, social_media, media_buying';
  end if;

  if p_services && p_other_services then
    raise exception 'services and other_services must not overlap';
  end if;

  if p_added_service is null and p_added_other_service is null then
    raise exception 'The service that was added must be specified.';
  end if;

  if p_added_value is null or p_added_value <= 0 then
    raise exception 'The added value must be a positive amount.';
  end if;

  if p_payment_channel is not null and p_payment_channel not in (
    'mahdy', 'masry', 'tabby', 'tamara', 'kesra', 'al_mashreq', 'western_union', 'saudi_bank'
  ) then
    raise exception 'Unrecognized payment channel.';
  end if;

  -- Self-contained billing-cycle reset (2026-12-12) — the 24th of one calendar month through the
  -- 23rd of the next, same rule as businessMonthKeyFor (ClientRenewalsPage.tsx). No reference to
  -- client_renewal_events/client_renewal_payments or to v_client's own renewal/contract value.
  v_cycle_start := (
    case
      when extract(day from now())::int >= 24
      then date_trunc('month', now()) + interval '23 days'
      else date_trunc('month', now()) - interval '1 month' + interval '23 days'
    end
  )::date;

  select new_renewal_value into v_previous_value
  from public.client_upsell_events
  where client_id = p_client_id
    and created_at >= v_cycle_start
  order by created_at desc
  limit 1;

  -- No prior Upsell this cycle → this cycle's running total starts at 0, never at the client's
  -- real contract/renewal value and never carried over from an earlier cycle.
  v_previous_value := coalesce(v_previous_value, 0);

  v_new_renewal_value := v_previous_value + p_added_value;

  v_services_added := array_remove(array[p_added_service], null);
  v_other_services_added := array_remove(array[p_added_other_service], null);

  v_event_id := gen_random_uuid()::text;

  insert into public.client_upsell_events (
    id, client_id, services_added, other_services_added,
    previous_renewal_value, new_renewal_value, added_value, recorded_by, payment_channel
  ) values (
    v_event_id, p_client_id, v_services_added, v_other_services_added,
    v_previous_value, v_new_renewal_value, p_added_value, v_caller_id, p_payment_channel
  );

  -- Owner's 2026-12-28 decision (see this migration's header): the picked service now lands on
  -- the client's own record immediately — Client Dashboard needs no separate manual Edit Client
  -- step for the service itself. p_services/p_other_services is always the client's prior
  -- services merged with whatever was just picked (computed client-side), so this is a no-op when
  -- the picked service was already held and an actual addition when it wasn't. Contract/renewal
  -- VALUE fields are deliberately untouched here — those stay manual via Edit Client, unchanged
  -- from 20270237000000's decision.
  update public.clients
  set services = p_services,
      other_services = p_other_services
  where id = p_client_id;

  return jsonb_build_object(
    'event_id', v_event_id,
    'added_value', p_added_value,
    'previous_value', v_previous_value,
    'new_value', v_new_renewal_value
  );
end;
$$;

revoke all on function public.record_client_upsell(text, text[], text[], text, text, numeric, text) from public, anon;
grant execute on function public.record_client_upsell(text, text[], text[], text, text, numeric, text) to authenticated;

commit;
