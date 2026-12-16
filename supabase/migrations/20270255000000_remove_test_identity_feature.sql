-- Owner request (2026-12-16): the Testing Portal / Test Identity feature is no longer needed --
-- a separate staging project now covers that use case -- and its machinery (test_sessions table,
-- the app_user_is_test_identity() guard threaded through ~20 RLS policies/functions across
-- users/clients/tasks/briefs/daily_logs/reports/extra_notes, the per-row is_test columns, the
-- force_is_test_from_caller trigger, and the cleanup_test_identity_session sweep function) is
-- removed completely, both to simplify the schema and to shave the per-row/per-query cost of
-- evaluating is_test/app_user_is_test_identity() out of several of the app's hottest, already
-- performance-tuned RLS paths (tasks, task_platform_links, daily_logs).
--
-- Frontend removal (companion change, same PR): TestIdentityLauncher.tsx, OpenTestSessionsPanel.tsx,
-- the test-identity-service Edge Function, and every App.tsx/src/lib/supabase.ts reference to them
-- are deleted outright. This migration is the database half.
--
-- Every function rewritten below is CREATE (OR REPLACE where the signature is unchanged) with the
-- exact same body it had as of 20270254000000 (the latest migration touching each), minus only the
-- is_test/app_user_is_test_identity() guard clause -- no other logic changed. Two functions
-- (task_ancestors_raw, direct_report_visible_cached) drop a column/parameter that only existed to
-- carry is_test data, which Postgres requires as a DROP + CREATE (not CREATE OR REPLACE) since
-- their signature/return shape changes; each is dropped and recreated in dependency order, with the
-- handful of RLS policies that call them dropped first and recreated immediately after.
--
-- NOT touched: employee-test-account Edge Function (EMPLOYEE_TEST_ACCOUNT_SETUP_ENABLED) and the
-- testHandoff/EMPLOYEE_TESTING_MODE_ENABLED "Employee Testing Mode" login-as feature -- both are
-- unrelated features that happen to share the word "test" in their name; neither references
-- test_sessions, is_test, or app_user_is_test_identity() anywhere.
begin;

-- ============================================================================
-- 1. Tasks / task_platform_links: drop the 3 policies that depend on
--    task_ancestors_raw(text) so its return shape can change (DROP+CREATE, not OR REPLACE).
-- ============================================================================
drop policy if exists tasks_select_rls on public.tasks;
drop policy if exists tasks_update_rls on public.tasks;
drop policy if exists "task_platform_links_select_rls" on public.task_platform_links;

drop function if exists public.task_ancestors_raw(text);

create function public.task_ancestors_raw(p_task_id text)
returns table (
  self_created_by text, self_client_id text, self_is_inhouse boolean,
  p_id text, p_created_by text, p_client_id text, p_is_inhouse boolean,
  gp_id text, gp_created_by text, gp_client_id text, gp_is_inhouse boolean
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    tk.created_by, tk.client_id, coalesce(c.is_inhouse, false),
    p.id, p.created_by, p.client_id, coalesce(pc.is_inhouse, false),
    gp.id, gp.created_by, gp.client_id, coalesce(gpc.is_inhouse, false)
  from public.tasks tk
  left join public.clients c on c.id = tk.client_id
  left join public.tasks p on p.id = tk.parent_task_id
  left join public.clients pc on pc.id = p.client_id
  left join public.tasks gp on gp.id = p.parent_task_id
  left join public.clients gpc on gpc.id = gp.client_id
  where tk.id = p_task_id;
$$;

revoke all on function public.task_ancestors_raw(text) from public, anon;
grant execute on function public.task_ancestors_raw(text) to authenticated;

create policy tasks_select_rls on public.tasks for select to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or exists (
    select 1 from public.task_ancestors_raw(tasks.id) a
    where (select public.app_user_role()) <> 'sales'
      and (
        public.task_visible_level(tasks.id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
        or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
      )
  )
);

create policy tasks_update_rls on public.tasks for update to authenticated
using (
  (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
  or exists (
    select 1 from public.task_ancestors_raw(tasks.id) a
    where (select public.app_user_role()) <> 'sales'
      and (
        public.task_visible_level(tasks.id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
        or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
      )
  )
)
with check (
  (
    (created_by = (select public.app_user_id()) and (select public.app_user_role()) <> 'sales')
    or exists (
      select 1 from public.task_ancestors_raw(tasks.id) a
      where (select public.app_user_role()) <> 'sales'
        and (
          public.task_visible_level(tasks.id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
          or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
          or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
            (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        )
    )
  )
  and (
    status <> 'closed'
    or public.task_closable(id)
    or created_by = (select public.app_user_id())
  )
);

create policy "task_platform_links_select_rls" on public.task_platform_links
for select to authenticated
using (
  exists (
    select 1 from public.task_ancestors_raw(task_platform_links.task_id) a
    where (select public.app_user_role()) <> 'sales'
      and (
        public.task_visible_level(task_platform_links.task_id, a.self_created_by, a.self_client_id, a.self_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team()))
        or (a.p_id is not null and public.task_visible_level(a.p_id, a.p_created_by, a.p_client_id, a.p_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
        or (a.gp_id is not null and public.task_visible_level(a.gp_id, a.gp_created_by, a.gp_client_id, a.gp_is_inhouse,
          (select public.app_user_role()), (select public.app_user_id()), (select public.app_user_team())))
      )
  )
);

-- ============================================================================
-- 2. daily_logs: direct_report_visible_cached loses its is_test_identity parameter (signature
--    change -- DROP+CREATE), so its one caller (daily_logs_select_rls) is dropped first too.
-- ============================================================================
drop policy if exists "daily_logs_select_rls" on public.daily_logs;
drop function if exists public.direct_report_visible_cached(text, text, text, boolean);

create function public.direct_report_visible_cached(
  target_id text,
  p_role text,
  p_uid text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    target_id = p_uid
    or p_role in ('executive', 'head_of_technical')
    or exists (
      select 1 from public.users u where u.id = target_id and (
        (p_role = 'am_team_lead' and u.role = 'am_agent')
        or (p_role = 'media_buying_team_lead' and u.role = 'media_buying_agent')
        or (p_role = 'seo_team_lead' and u.role in ('seo_agent', 'programming_agent'))
        or (p_role = 'social_media_team_lead' and u.role = 'social_media_agent')
      )
    );
$$;

revoke all on function public.direct_report_visible_cached(text, text, text) from public, anon;
grant execute on function public.direct_report_visible_cached(text, text, text) to authenticated;

create policy "daily_logs_select_rls" on public.daily_logs
for select to authenticated
using (
  public.direct_report_visible_cached(
    user_id,
    (select public.app_user_role()),
    (select public.app_user_id())
  )
  or (client_id is not null and (
    (select public.app_user_role()) in ('executive', 'head_of_technical', 'am_team_lead')
    or ((select public.app_user_role()) = 'am_agent' and public.client_am_agent_is_caller(client_id))
  ))
);

-- ============================================================================
-- 3. Same-signature functions: CREATE OR REPLACE with only the is_test/app_user_is_test_identity()
--    guard removed. Every other line is unchanged from its 20270201/20270202/20270208 body.
-- ============================================================================

create or replace function public.task_closable(p_task_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ctx as (select public.app_user_id() as uid)
  select
    (
      public.app_user_role() in ('executive', 'head_of_technical')
      or exists (select 1 from public.tasks t where t.id = p_task_id and t.created_by = ctx.uid)
      or exists (
        select 1 from public.task_assignees ta
        where ta.task_id = p_task_id and ta.user_id = ctx.uid
      )
    )
  from ctx;
$$;

create or replace function public.task_visible_v2(p_task_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid, public.app_user_team() as team
  ),
  t as (
    select
      tk.id, tk.created_by, tk.client_id,
      coalesce(c.is_inhouse, false) as is_inhouse,
      p.id as p_id, p.created_by as p_created_by, p.client_id as p_client_id,
      coalesce(pc.is_inhouse, false) as p_is_inhouse,
      gp.id as gp_id, gp.created_by as gp_created_by, gp.client_id as gp_client_id,
      coalesce(gpc.is_inhouse, false) as gp_is_inhouse
    from public.tasks tk
    left join public.clients c on c.id = tk.client_id
    left join public.tasks p on p.id = tk.parent_task_id
    left join public.clients pc on pc.id = p.client_id
    left join public.tasks gp on gp.id = p.parent_task_id
    left join public.clients gpc on gpc.id = gp.client_id
    where tk.id = p_task_id
  )
  select
    ctx.role <> 'sales'
    and exists (select 1 from t)
    and (
      exists (
        select 1 from t
        where public.task_visible_level(t.id, t.created_by, t.client_id, t.is_inhouse, ctx.role, ctx.uid, ctx.team)
      )
      or exists (
        select 1 from t
        where t.p_id is not null
          and public.task_visible_level(t.p_id, t.p_created_by, t.p_client_id, t.p_is_inhouse, ctx.role, ctx.uid, ctx.team)
      )
      or exists (
        select 1 from t
        where t.gp_id is not null
          and public.task_visible_level(t.gp_id, t.gp_created_by, t.gp_client_id, t.gp_is_inhouse, ctx.role, ctx.uid, ctx.team)
      )
    )
  from ctx;
$$;

create or replace function public.task_visible_v2_cached(
  p_task_id text,
  p_role text,
  p_uid text,
  p_team text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with t as (
    select
      tk.id, tk.created_by, tk.client_id,
      coalesce(c.is_inhouse, false) as is_inhouse,
      p.id as p_id, p.created_by as p_created_by, p.client_id as p_client_id,
      coalesce(pc.is_inhouse, false) as p_is_inhouse,
      gp.id as gp_id, gp.created_by as gp_created_by, gp.client_id as gp_client_id,
      coalesce(gpc.is_inhouse, false) as gp_is_inhouse
    from public.tasks tk
    left join public.clients c on c.id = tk.client_id
    left join public.tasks p on p.id = tk.parent_task_id
    left join public.clients pc on pc.id = p.client_id
    left join public.tasks gp on gp.id = p.parent_task_id
    left join public.clients gpc on gpc.id = gp.client_id
    where tk.id = p_task_id
  )
  select
    p_role <> 'sales'
    and exists (select 1 from t)
    and (
      exists (
        select 1 from t
        where public.task_visible_level(t.id, t.created_by, t.client_id, t.is_inhouse, p_role, p_uid, p_team)
      )
      or exists (
        select 1 from t
        where t.p_id is not null
          and public.task_visible_level(t.p_id, t.p_created_by, t.p_client_id, t.p_is_inhouse, p_role, p_uid, p_team)
      )
      or exists (
        select 1 from t
        where t.gp_id is not null
          and public.task_visible_level(t.gp_id, t.gp_created_by, t.gp_client_id, t.gp_is_inhouse, p_role, p_uid, p_team)
      )
    );
$$;

create or replace function public.get_client_access(p_client_id text)
returns table (
  general_email text,
  general_email_password text,
  store_platform_username text,
  store_platform_password text,
  social_media_username text,
  social_media_password text,
  ad_account_username text,
  ad_account_password text,
  ad_account_setup_type text,
  payment_card_details text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients; v_cached_role text; v_cached_uid text;
begin
  v_cached_role:=public.app_user_role();
  v_cached_uid:=public.app_user_id();

  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  if not (
    v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = v_cached_uid)
  ) then
    raise exception 'You do not have permission to view this client''s access details.';
  end if;

  insert into public.client_access_log (client_id, accessed_by)
  values (p_client_id, v_cached_uid);

  return query select
    v_client.general_email,
    v_client.general_email_password,
    v_client.store_platform_username,
    v_client.store_platform_password,
    v_client.social_media_username,
    v_client.social_media_password,
    v_client.ad_account_username,
    v_client.ad_account_password,
    v_client.ad_account_setup_type,
    v_client.payment_card_details;
end;
$$;

create or replace function public.get_client_access_attachments(p_client_id text)
returns table (
  id text,
  storage_path text,
  filename text,
  file_size bigint,
  mime_type text,
  label text,
  uploaded_by text,
  uploaded_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients; v_cached_role text; v_cached_uid text;
begin
  v_cached_role:=public.app_user_role();
  v_cached_uid:=public.app_user_id();

  select * into v_client from public.clients c where c.id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  if not (
    v_cached_role = 'ai_engineer'
    or v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = v_cached_uid)
  ) then
    raise exception 'You do not have permission to view this client''s access attachments.';
  end if;

  insert into public.client_access_log (client_id, accessed_by)
  values (p_client_id, v_cached_uid);

  return query
    select caa.id, caa.storage_path, caa.filename, caa.file_size, caa.mime_type, caa.label,
           caa.uploaded_by, caa.uploaded_at
    from public.client_access_attachments caa
    where caa.client_id = p_client_id
    order by caa.uploaded_at desc;
end;
$$;

create or replace function public.insert_client_access_attachment(
  p_client_id text,
  p_storage_path text,
  p_filename text,
  p_file_size bigint,
  p_mime_type text,
  p_label text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_id text; v_cached_role text; v_cached_uid text;
begin
  v_cached_role:=public.app_user_role();
  v_cached_uid:=public.app_user_id();

  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  if not (
    v_cached_role = 'ai_engineer'
    or v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = v_cached_uid)
  ) then
    raise exception 'You do not have permission to upload an access attachment for this client.';
  end if;

  v_id := 'cxa-' || replace(gen_random_uuid()::text, '-', '');

  insert into public.client_access_attachments
    (id, client_id, storage_path, filename, file_size, mime_type, label, uploaded_by)
  values
    (v_id, p_client_id, p_storage_path, p_filename, p_file_size, p_mime_type, p_label, v_cached_uid);

  return v_id;
end;
$$;

create or replace function public.delete_client_access_attachment(p_attachment_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.client_access_attachments;
  v_client public.clients; v_cached_role text;
begin
  v_cached_role:=public.app_user_role();

  select * into v_row from public.client_access_attachments where id = p_attachment_id;
  if not found then
    raise exception 'Attachment not found';
  end if;

  select * into v_client from public.clients where id = v_row.client_id;

  if not (
    v_cached_role = 'ai_engineer'
    or v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = public.app_user_id())
  ) then
    raise exception 'You do not have permission to delete this client''s access attachment.';
  end if;

  delete from public.client_access_attachments where id = p_attachment_id;
end;
$$;

create or replace function public.update_client_access(
  p_client_id text,
  p_general_email text,
  p_general_email_password text,
  p_store_platform_username text,
  p_store_platform_password text,
  p_social_media_username text,
  p_social_media_password text,
  p_ad_account_username text,
  p_ad_account_password text,
  p_ad_account_setup_type text,
  p_payment_card_details text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients; v_cached_role text;
begin
  v_cached_role:=public.app_user_role();

  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  if not (
    v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = public.app_user_id())
  ) then
    raise exception 'You do not have permission to edit this client''s access details.';
  end if;

  update public.clients
  set
    general_email = p_general_email,
    general_email_password = p_general_email_password,
    store_platform_username = p_store_platform_username,
    store_platform_password = p_store_platform_password,
    social_media_username = p_social_media_username,
    social_media_password = p_social_media_password,
    ad_account_username = p_ad_account_username,
    ad_account_password = p_ad_account_password,
    ad_account_setup_type = p_ad_account_setup_type,
    payment_card_details = p_payment_card_details
  where id = p_client_id;
end;
$$;

create or replace function public.update_client_dates(
  p_client_id text,
  p_start_date date,
  p_renewal_date date
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients; v_cached_role text; v_cached_uid text;
begin
  v_cached_role:=public.app_user_role();
  v_cached_uid:=public.app_user_id();

  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  if not (
    v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = v_cached_uid)
    or (v_cached_role = 'sales' and v_client.sales_owner_id = v_cached_uid)
  ) then
    raise exception 'You do not have permission to edit this client''s dates.';
  end if;

  update public.clients
  set start_date = p_start_date, renewal_date = p_renewal_date
  where id = p_client_id;
end;
$$;

create or replace function public.update_client_details(p_client_id text, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_key text;
  v_patch_keys text[];
  v_margin_only boolean;
  v_allowed_keys text[] := array[
    'name', 'client_contact_name', 'phone_number', 'website_or_social_link', 'sector', 'industry',
    'company', 'services', 'other_services', 'sales_brief', 'contract_value', 'due_value',
    'remaining_value', 'contract_duration_months', 'start_date', 'renewal_date', 'profit_margin_pct',
    'renewal_value'
  ];
  v_name text;
  v_sector text;
  v_company text;
  v_services text[];
  v_other_services text[];
  v_contract_value numeric;
  v_due_value numeric;
  v_remaining_value numeric;
  v_contract_duration_months integer;
  v_start_date date;
  v_renewal_date date;
  v_profit_margin_pct numeric;
  v_renewal_value numeric; v_cached_role text; v_cached_uid text;
begin
  v_cached_role:=public.app_user_role();
  v_cached_uid:=public.app_user_id();

  select * into v_client from public.clients where id = p_client_id;
  if not found then
    raise exception 'Client not found';
  end if;

  select coalesce(array_agg(key), array[]::text[]) into v_patch_keys from jsonb_object_keys(p_patch) as key;
  v_margin_only := v_patch_keys <@ array['profit_margin_pct'];

  if not (
    v_cached_role in ('executive', 'head_of_technical', 'am_team_lead')
    or (v_cached_role = 'am_agent' and v_client.am_agent_id = v_cached_uid)
    or (v_cached_role = 'sales' and v_client.sales_owner_id = v_cached_uid)
    or (v_cached_role = 'media_buying_team_lead' and v_margin_only)
    or (
      v_cached_role = 'media_buying_agent' and v_margin_only
      and exists (
        select 1 from public.assignments a
        where a.client_id = p_client_id
          and a.service_type = 'media_buying'
          and a.agent_id = v_cached_uid
      )
    )
  ) then
    raise exception 'You do not have permission to edit this client.';
  end if;

  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any(v_allowed_keys)) then
      raise exception 'Unknown or disallowed field: %', v_key;
    end if;
  end loop;

  if p_patch ? 'name' then
    v_name := p_patch ->> 'name';
    if v_name is null or btrim(v_name) = '' then
      raise exception 'name cannot be blank';
    end if;
  end if;

  if p_patch ? 'sector' then
    v_sector := nullif(p_patch ->> 'sector', '');
    if v_sector is not null and v_sector not in ('E-Commerce', 'Service') then
      raise exception 'sector must be E-Commerce, Service, or null';
    end if;
  end if;

  if p_patch ? 'company' then
    v_company := nullif(p_patch ->> 'company', '');
    if v_company is not null and v_company not in ('kesra', 'fast_growth', 'top_rate') then
      raise exception 'company must be kesra, fast_growth, top_rate, or null';
    end if;
  end if;

  if p_patch ? 'services' then
    select coalesce(array_agg(value), array[]::text[]) into v_services
    from jsonb_array_elements_text(p_patch -> 'services');
    if not (v_services <@ array['seo', 'social_media', 'media_buying']) then
      raise exception 'services must only contain seo, social_media, media_buying';
    end if;
  end if;

  if p_patch ? 'other_services' then
    select coalesce(array_agg(value), array[]::text[]) into v_other_services
    from jsonb_array_elements_text(p_patch -> 'other_services');
  end if;

  if p_patch ? 'services' or p_patch ? 'other_services' then
    if coalesce(v_services, v_client.services) && coalesce(v_other_services, v_client.other_services) then
      raise exception 'services and other_services must not overlap';
    end if;
  end if;

  if p_patch ? 'contract_value' then
    v_contract_value := nullif(p_patch ->> 'contract_value', '')::numeric;
    if v_contract_value is not null and v_contract_value < 0 then
      raise exception 'contract_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'due_value' then
    v_due_value := nullif(p_patch ->> 'due_value', '')::numeric;
    if v_due_value is not null and v_due_value < 0 then
      raise exception 'due_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'remaining_value' then
    v_remaining_value := nullif(p_patch ->> 'remaining_value', '')::numeric;
    if v_remaining_value is not null and v_remaining_value < 0 then
      raise exception 'remaining_value must be >= 0';
    end if;
  end if;

  if p_patch ? 'contract_duration_months' then
    v_contract_duration_months := nullif(p_patch ->> 'contract_duration_months', '')::integer;
    if v_contract_duration_months is not null and v_contract_duration_months < 0 then
      raise exception 'contract_duration_months must be >= 0';
    end if;
  end if;

  if p_patch ? 'start_date' then
    v_start_date := nullif(p_patch ->> 'start_date', '')::date;
  end if;

  if p_patch ? 'renewal_date' then
    v_renewal_date := nullif(p_patch ->> 'renewal_date', '')::date;
  end if;

  if p_patch ? 'profit_margin_pct' then
    v_profit_margin_pct := nullif(p_patch ->> 'profit_margin_pct', '')::numeric;
    if v_profit_margin_pct is not null and (v_profit_margin_pct < 0 or v_profit_margin_pct > 1) then
      raise exception 'profit_margin_pct must be between 0 and 1 (a fraction, e.g. 0.3 for 30%%)';
    end if;
  end if;

  if p_patch ? 'renewal_value' then
    v_renewal_value := nullif(p_patch ->> 'renewal_value', '')::numeric;
    if v_renewal_value is not null and v_renewal_value < 0 then
      raise exception 'renewal_value must be >= 0';
    end if;
  end if;

  update public.clients set
    name = case when p_patch ? 'name' then v_name else name end,
    client_contact_name = case when p_patch ? 'client_contact_name' then nullif(p_patch ->> 'client_contact_name', '') else client_contact_name end,
    phone_number = case when p_patch ? 'phone_number' then nullif(p_patch ->> 'phone_number', '') else phone_number end,
    website_or_social_link = case when p_patch ? 'website_or_social_link' then nullif(p_patch ->> 'website_or_social_link', '') else website_or_social_link end,
    sector = case when p_patch ? 'sector' then v_sector else sector end,
    industry = case when p_patch ? 'industry' then nullif(p_patch ->> 'industry', '') else industry end,
    company = case when p_patch ? 'company' then v_company else company end,
    services = case when p_patch ? 'services' then v_services else services end,
    other_services = case when p_patch ? 'other_services' then v_other_services else other_services end,
    sales_brief = case when p_patch ? 'sales_brief' then nullif(p_patch ->> 'sales_brief', '') else sales_brief end,
    contract_value = case when p_patch ? 'contract_value' then v_contract_value else contract_value end,
    due_value = case when p_patch ? 'due_value' then v_due_value else due_value end,
    remaining_value = case when p_patch ? 'remaining_value' then v_remaining_value else remaining_value end,
    contract_duration_months = case when p_patch ? 'contract_duration_months' then v_contract_duration_months else contract_duration_months end,
    start_date = case when p_patch ? 'start_date' then v_start_date else start_date end,
    renewal_date = case when p_patch ? 'renewal_date' then v_renewal_date else renewal_date end,
    profit_margin_pct = case when p_patch ? 'profit_margin_pct' then v_profit_margin_pct else profit_margin_pct end,
    renewal_value = case when p_patch ? 'renewal_value' then v_renewal_value else renewal_value end
  where id = p_client_id;
end;
$$;

create or replace function public.close_client(
  p_client_id text,
  p_stop_date date,
  p_closure_reason text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text;
  v_caller_role text;
  v_open_period_id text;
  v_open_period_started_on date;
  v_closure_reason text;
begin
  if auth.role() is distinct from 'service_role' then
    v_caller_id := public.app_user_id();
    v_caller_role := public.app_user_role();

    if auth.uid() is null or v_caller_id is null or v_caller_role is null then
      raise exception 'You must be signed in as a KMS employee to close a client.';
    end if;

    if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead', 'am_agent') then
      raise exception 'You do not have permission to close this client.';
    end if;
  end if;

  select *
  into v_client
  from public.clients
  where id = p_client_id
  for update;

  if not found then
    raise exception 'Client not found.';
  end if;

  if auth.role() is distinct from 'service_role'
    and v_caller_role = 'am_agent'
    and v_client.am_agent_id is distinct from v_caller_id then
    raise exception 'You do not have permission to close this client.';
  end if;

  if v_client.status = 'closed' then
    raise exception 'This client is already closed.';
  end if;

  if p_stop_date is null then
    raise exception 'Stop / Loss Date is required.';
  end if;

  if p_stop_date > current_date then
    raise exception 'Stop / Loss Date cannot be in the future.';
  end if;

  if v_client.start_date is not null and p_stop_date < v_client.start_date then
    raise exception 'Stop / Loss Date cannot be earlier than the Start Date.';
  end if;

  v_closure_reason := nullif(btrim(p_closure_reason), '');
  if v_closure_reason is null then
    raise exception 'Closure Reason is required.';
  end if;

  select id, started_on
  into v_open_period_id, v_open_period_started_on
  from public.client_lifecycle_periods
  where client_id = p_client_id
    and ended_on is null
  for update;

  if v_open_period_id is not null then
    if p_stop_date < v_open_period_started_on then
      raise exception 'Stop / Loss Date cannot be earlier than the current lifecycle period start date.';
    end if;

    update public.client_lifecycle_periods
    set ended_on = p_stop_date,
        closure_reason = v_closure_reason,
        updated_at = now()
    where id = v_open_period_id;
  elsif v_client.start_date is not null then
    insert into public.client_lifecycle_periods (
      id,
      client_id,
      started_on,
      ended_on,
      closure_reason
    ) values (
      gen_random_uuid()::text,
      p_client_id,
      v_client.start_date,
      p_stop_date,
      v_closure_reason
    );
  end if;

  update public.clients
  set status = 'closed',
      churned_at = p_stop_date::timestamp at time zone 'UTC',
      churn_reason = v_closure_reason
  where id = p_client_id;
end;
$$;

create or replace function public.reopen_client(
  p_client_id text,
  p_reopen_date date
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client public.clients;
  v_caller_id text;
  v_caller_role text;
  v_existing_open_period_id text;
  v_has_lifecycle_history boolean;
  v_latest_ended_on date;
  v_legacy_ended_on date;
begin
  if auth.role() is distinct from 'service_role' then
    v_caller_id := public.app_user_id();
    v_caller_role := public.app_user_role();

    if auth.uid() is null or v_caller_id is null or v_caller_role is null then
      raise exception 'You must be signed in as a KMS employee to reopen a client.';
    end if;

    if v_caller_role not in ('executive', 'head_of_technical', 'am_team_lead', 'am_agent') then
      raise exception 'You do not have permission to reopen this client.';
    end if;
  end if;

  select *
  into v_client
  from public.clients
  where id = p_client_id
  for update;

  if not found then
    raise exception 'Client not found.';
  end if;

  if auth.role() is distinct from 'service_role'
    and v_caller_role = 'am_agent'
    and v_client.am_agent_id is distinct from v_caller_id then
    raise exception 'You do not have permission to reopen this client.';
  end if;

  if v_client.status <> 'closed' then
    raise exception 'Only a closed client can be reopened.';
  end if;

  if p_reopen_date is null then
    raise exception 'Reopen Date is required.';
  end if;

  if p_reopen_date > current_date then
    raise exception 'Reopen Date cannot be in the future.';
  end if;

  select id
  into v_existing_open_period_id
  from public.client_lifecycle_periods
  where client_id = p_client_id
    and ended_on is null
  for update;

  if v_existing_open_period_id is not null then
    raise exception 'This client already has an open lifecycle period.';
  end if;

  select exists (
    select 1
    from public.client_lifecycle_periods
    where client_id = p_client_id
  ) into v_has_lifecycle_history;

  select max(ended_on)
  into v_latest_ended_on
  from public.client_lifecycle_periods
  where client_id = p_client_id;

  if not v_has_lifecycle_history
    and v_client.start_date is not null
    and p_reopen_date < v_client.start_date then
    raise exception 'Reopen Date cannot be earlier than the original Start Date.';
  end if;

  if not v_has_lifecycle_history
    and v_client.start_date is not null
    and v_client.churned_at is not null then
    v_legacy_ended_on := (v_client.churned_at at time zone 'UTC')::date;

    if v_legacy_ended_on >= v_client.start_date
      and v_legacy_ended_on <= current_date then
      v_latest_ended_on := v_legacy_ended_on;
    end if;
  end if;

  if v_latest_ended_on is not null and p_reopen_date < v_latest_ended_on then
    raise exception 'Reopen Date cannot be earlier than the latest lifecycle period end date.';
  end if;

  if not v_has_lifecycle_history
    and v_legacy_ended_on is not null
    and v_legacy_ended_on >= v_client.start_date
    and v_legacy_ended_on <= current_date then
    insert into public.client_lifecycle_periods (
      id,
      client_id,
      started_on,
      ended_on,
      closure_reason
    ) values (
      gen_random_uuid()::text,
      p_client_id,
      v_client.start_date,
      v_legacy_ended_on,
      v_client.churn_reason
    );
  end if;

  insert into public.client_lifecycle_periods (
    id,
    client_id,
    started_on,
    ended_on,
    closure_reason
  ) values (
    gen_random_uuid()::text,
    p_client_id,
    p_reopen_date,
    null,
    null
  );

  update public.clients
  set status = 'active',
      churned_at = null,
      churn_reason = null
  where id = p_client_id;
end;
$$;

create or replace function public.report_scope_accessible(p_client_id text, p_agent_id text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid
  )
  select case
    when p_client_id is not null then (
      ctx.role in ('executive','head_of_technical','am_team_lead')
      or (ctx.role='am_agent' and public.client_am_agent_is_caller(p_client_id))
      or (ctx.role='media_buying_team_lead' and public.client_has_service(p_client_id,'media_buying'))
      or (ctx.role='media_buying_agent' and public.agent_assigned(p_client_id,'media_buying'))
      or (ctx.role='seo_team_lead' and public.client_has_service(p_client_id,'seo'))
      or (ctx.role in ('seo_agent','store_manager','seo_content_agent','seo_backlink_agent') and public.agent_assigned(p_client_id,'seo'))
      or (ctx.role='social_media_team_lead' and public.client_has_service(p_client_id,'social_media'))
      or (ctx.role='social_media_agent' and public.agent_assigned(p_client_id,'social_media'))
      or (exists(
        select 1 from public.custom_roles cr
        join public.custom_role_modules crm on crm.role_id=cr.id and crm.module_id='reports'
        join public.assignments a on a.agent_id=ctx.uid and a.client_id=p_client_id
        where cr.id=ctx.role and cr.is_active
      ))
    )
    when p_agent_id is not null then public.direct_report_visible(p_agent_id)
    else false end
  from ctx;
$$;

create or replace function public.direct_report_visible(target_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid
  )
  select
    target_id = ctx.uid
    or ctx.role in ('executive', 'head_of_technical')
    or exists (
      select 1 from public.users u where u.id = target_id and (
        (ctx.role = 'am_team_lead' and u.role = 'am_agent')
        or (ctx.role = 'media_buying_team_lead' and u.role = 'media_buying_agent')
        or (ctx.role = 'seo_team_lead' and u.role in ('seo_agent', 'programming_agent'))
        or (ctx.role = 'social_media_team_lead' and u.role = 'social_media_agent')
      )
    )
  from ctx;
$$;

create or replace function public.report_subject_creatable(
  p_scope_type text,
  p_client_id text,
  p_subject_user_id text
) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_me text := public.app_user_id();
  v_role text := public.app_user_role();
  v_target_role text;
begin
  if v_me is null or not public.report_module_accessible()
    or p_scope_type not in ('client', 'employee') then
    return false;
  end if;
  if p_scope_type = 'employee' then
    if p_subject_user_id is null or p_client_id is not null then return false; end if;
    select role into v_target_role from public.users where id = p_subject_user_id and deactivated_at is null;
    if v_target_role is null or not public.report_role_is_subject(v_target_role) then return false; end if;
    if p_subject_user_id = v_me then return true; end if;
    if v_role in ('executive', 'head_of_technical') then return true; end if;
    if v_role = 'ai_engineer' then return false; end if;
    return (v_role = 'am_team_lead' and v_target_role = 'am_agent')
      or (v_role = 'media_buying_team_lead' and v_target_role = 'media_buying_agent')
      or (v_role = 'seo_team_lead' and v_target_role in ('seo_agent','store_manager','seo_content_agent','seo_backlink_agent'))
      or (v_role = 'social_media_team_lead' and v_target_role = 'social_media_agent');
  end if;
  if p_client_id is null or p_subject_user_id is not null or v_role = 'ai_engineer' then return false; end if;
  return public.report_scope_accessible(p_client_id, null);
end;
$$;

create or replace function public.report_row_editable(p_report_id text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_report public.reports%rowtype; v_cached_role text;
begin
  v_cached_role:=public.app_user_role();

  if not public.report_module_accessible() then return false; end if;
  select * into v_report from public.reports where id = p_report_id;
  if not found then return false; end if;
  if v_report.generated_by = public.app_user_id() then return true; end if;
  if v_cached_role in ('executive', 'head_of_technical') then return true; end if;
  if v_cached_role = 'ai_engineer' then return false; end if;
  if v_report.scope_type is null and v_report.comparison_id is not null then
    return public.comparison_scope_accessible(v_report.comparison_id);
  end if;
  return public.report_subject_creatable(v_report.scope_type, v_report.client_id, v_report.subject_user_id);
end;
$$;

create or replace function public.report_row_readable(p_report_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.report_module_accessible() and exists (
    select 1 from public.reports r
    where r.id = p_report_id
      and (
      r.generated_by = public.app_user_id()
      or (r.scope_type = 'employee' and public.direct_report_visible(r.subject_user_id))
      or (r.scope_type = 'client' and public.report_scope_accessible(r.client_id, null))
      or (r.scope_type is null and r.comparison_id is not null and public.comparison_scope_accessible(r.comparison_id))
    )
  );
$$;

create or replace function public.mark_brief_viewed(p_brief_id text)
returns public.briefs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_brief public.briefs; v_cached_role text;
begin
  v_cached_role:=public.app_user_role();

  select * into v_brief from public.briefs where id = p_brief_id;
  if not found then
    raise exception 'Brief not found';
  end if;
  if not (
    v_cached_role = 'head_of_technical'
    or (v_cached_role = 'seo_team_lead' and v_brief.service_type = 'seo' and public.client_has_service(v_brief.client_id, 'seo'))
    or (v_cached_role = 'media_buying_team_lead' and v_brief.service_type = 'media_buying' and public.client_has_service(v_brief.client_id, 'media_buying'))
    or (v_cached_role = 'social_media_team_lead' and v_brief.service_type = 'social_media' and public.client_has_service(v_brief.client_id, 'social_media'))
  ) then
    raise exception 'You do not have permission to mark this brief as viewed.';
  end if;
  update public.briefs set team_lead_viewed_at = now()
  where id = p_brief_id returning * into v_brief;
  return v_brief;
end;
$$;

create or replace function public.delete_clients(p_client_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_role text := public.app_user_role();
  v_actor_id text := public.app_user_id();
  v_client_id text;
  v_client public.clients;
  v_task_ids text[];
  v_report_ids text[];
  v_tasks_count integer;
  v_reports_count integer;
  v_briefs_count integer;
  v_daily_logs_count integer;
  v_deleted_count integer;
  v_all_client_ids text[] := array[]::text[];
begin
  if v_actor_role not in ('executive', 'head_of_technical') then
    raise exception 'Only executive or head_of_technical may permanently delete a client and its data.';
  end if;

  if p_client_ids is null or array_length(p_client_ids, 1) is null then
    raise exception 'p_client_ids must not be empty.';
  end if;

  if array_length(p_client_ids, 1) > 25 then
    raise exception 'Cannot delete more than 25 clients in a single call (got %).', array_length(p_client_ids, 1);
  end if;

  foreach v_client_id in array p_client_ids loop
    select * into v_client from public.clients where id = v_client_id;
    if v_client.id is null then
      continue;
    end if;

    with recursive subtree as (
      select t.id from public.tasks t where t.client_id = v_client_id
      union all
      select c.id from public.tasks c join subtree s on c.parent_task_id = s.id
    )
    select array_agg(id) into v_task_ids from subtree;

    select array_agg(id) into v_report_ids from public.reports where client_id = v_client_id;

    select count(*) into v_tasks_count from unnest(coalesce(v_task_ids, array[]::text[])) x;
    select count(*) into v_reports_count from unnest(coalesce(v_report_ids, array[]::text[])) x;
    select count(*) into v_briefs_count from public.briefs where client_id = v_client_id;
    select count(*) into v_daily_logs_count from public.daily_logs where client_id = v_client_id;

    insert into public.deletion_log (entity_type, entity_id, entity_name, deleted_by, snapshot, related_counts)
    values (
      'client',
      v_client.id,
      v_client.name,
      v_actor_id,
      to_jsonb(v_client),
      jsonb_build_object(
        'tasks', v_tasks_count,
        'reports', v_reports_count,
        'briefs', v_briefs_count,
        'daily_logs', v_daily_logs_count
      )
    );

    if v_task_ids is not null then
      delete from public.task_comments where task_id = any(v_task_ids);
      delete from public.task_attachments where task_id = any(v_task_ids);
      delete from public.task_assignee_log where task_id = any(v_task_ids);
      delete from public.tasks where id = any(v_task_ids);
    end if;

    if v_report_ids is not null then
      delete from public.report_ai_suggestions where report_id = any(v_report_ids);
      delete from public.report_audit_events where report_id = any(v_report_ids);
      delete from public.report_source_items where report_id = any(v_report_ids);
      delete from public.report_content_versions where report_id = any(v_report_ids);
      delete from public.reports where id = any(v_report_ids);
    end if;
    delete from public.report_source_items where client_id = v_client_id;

    delete from public.briefs where client_id = v_client_id;

    delete from public.assignments where client_id = v_client_id;
    delete from public.client_contracts where client_id = v_client_id;
    delete from public.client_portal_users where client_id = v_client_id;
    delete from public.meetings where client_id = v_client_id;
    delete from public.social_insights where client_id = v_client_id;
    delete from public.analytics_insights where client_id = v_client_id;
    delete from public.platform_connections where client_id = v_client_id;
    delete from public.client_comparisons where client_id = v_client_id;
    delete from public.daily_logs where client_id = v_client_id;
    delete from public.seo_insights where client_id = v_client_id;
    delete from public.media_buying_insights where client_id = v_client_id;
    delete from public.client_lifecycle_periods where client_id = v_client_id;
    delete from public.client_renewal_events where client_id = v_client_id;
    delete from public.client_access_attachments where client_id = v_client_id;

    v_all_client_ids := v_all_client_ids || v_client_id;
  end loop;

  if array_length(v_all_client_ids, 1) is null then
    return jsonb_build_object(
      'requested_count', array_length(p_client_ids, 1),
      'deleted_client_ids', '[]'::jsonb,
      'total_deleted_count', 0
    );
  end if;

  delete from public.clients where id = any(v_all_client_ids);
  get diagnostics v_deleted_count = row_count;

  return jsonb_build_object(
    'requested_count', array_length(p_client_ids, 1),
    'deleted_client_ids', to_jsonb(v_all_client_ids),
    'total_deleted_count', v_deleted_count
  );
end;
$$;

-- ============================================================================
-- 4. Drop every RESTRICTIVE cross-contamination policy (no replacement needed -- a RESTRICTIVE
--    policy only ever subtracts access, so dropping it just removes that subtraction).
-- ============================================================================
drop policy if exists "deny_test_identity_cross_contamination_users" on public.users;
drop policy if exists "deny_test_identity_cross_contamination_clients" on public.clients;
drop policy if exists "deny_test_identity_cross_contamination_tasks" on public.tasks;
drop policy if exists "deny_test_identity_cross_contamination_briefs" on public.briefs;
drop policy if exists "deny_test_identity_cross_contamination_daily_logs" on public.daily_logs;
drop policy if exists "deny_test_identity_cross_contamination_reports" on public.reports;
drop policy if exists "deny_test_identity_cross_contamination_extra_notes" on public.extra_notes;

-- ============================================================================
-- 5. Drop the auto-stamp triggers + their shared function, the sweep/cleanup function, the
--    identity-check function, the audit table, and finally every is_test(_identity) column.
-- ============================================================================
drop trigger if exists force_is_test_briefs on public.briefs;
drop trigger if exists force_is_test_daily_logs on public.daily_logs;
drop trigger if exists force_is_test_reports on public.reports;
drop trigger if exists force_is_test_extra_notes on public.extra_notes;
drop function if exists public.force_is_test_from_caller();

drop function if exists public.cleanup_test_identity_session(text, text, text);

drop function if exists public.app_user_is_test_identity();

drop table if exists public.test_sessions;

alter table public.users        drop column if exists is_test_identity;
alter table public.clients      drop column if exists is_test;
alter table public.tasks        drop column if exists is_test;
alter table public.briefs       drop column if exists is_test;
alter table public.daily_logs   drop column if exists is_test;
alter table public.reports      drop column if exists is_test;
alter table public.extra_notes  drop column if exists is_test;

commit;
