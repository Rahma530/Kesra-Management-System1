-- URGENT FIX (2026-12-20, owner-reported, still unapplied as of 2026-12-24): registering a new
-- client errors with "infinite recursion detected in policy for relation 'clients'".
--
-- Root cause: 20270262000000_inline_rls_initplan_caching_users_reports.sql rewrote
-- users_select_rls to inline a direct read of public.clients (the
-- `role in ('am_agent','am_team_lead') and exists (select 1 from public.clients c where ...)`
-- branch), replacing the old SECURITY DEFINER employee_visible() wrapper that used to shield this
-- from RLS re-entry. Meanwhile clients_insert_leadership_rls (20261124000000) validates
-- am_team_lead_id/am_agent_id with a plain `exists (select 1 from public.users u where ...)` --
-- an ordinary read of public.users, still governed by users_select_rls.
--
-- Chain that now recurses: INSERT into clients -> clients_insert_leadership_rls's WITH CHECK reads
-- public.users -> users_select_rls reads public.clients -> Postgres finds clients' RLS is still
-- being evaluated for the row being inserted and raises "infinite recursion detected in policy for
-- relation 'clients'" (its cycle-detection safeguard, not an actual infinite loop).
--
-- Fix: same pattern as client_has_visible_task_link (20270210000000) -- move the
-- clients_insert_leadership_rls's two user-reference checks into a SECURITY DEFINER function.
-- A SECURITY DEFINER function executes as its owner, which bypasses RLS on tables it reads
-- internally, so its read of public.users never goes through users_select_rls and never re-enters
-- clients' RLS. Visibility/validation semantics are UNCHANGED -- same "referenced user exists, has
-- one of the allowed roles, has a real auth account, and is not deactivated" check as before, just
-- evaluated without the accidental RLS re-entry.
--
-- Rollback: drop clients_insert_leadership_rls (restoring the 20261124000000 version verbatim) and
-- drop public.client_insert_referenced_user_valid(text, text[]).

begin;

create or replace function public.client_insert_referenced_user_valid(p_user_id text, p_allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.users u
    where u.id = p_user_id
      and u.role = any(p_allowed_roles)
      and u.auth_id is not null
      and u.deactivated_at is null
  );
$$;

revoke all on function public.client_insert_referenced_user_valid(text, text[]) from public, anon;
grant execute on function public.client_insert_referenced_user_valid(text, text[]) to authenticated;

drop policy if exists "clients_insert_leadership_rls" on public.clients;
create policy "clients_insert_leadership_rls" on public.clients for insert to authenticated with check (
  public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
  and public.app_user_id() is not null and sales_owner_id is null
  and (am_team_lead_id is null or public.client_insert_referenced_user_valid(am_team_lead_id, array['am_team_lead']))
  and (am_agent_id is null or public.client_insert_referenced_user_valid(am_agent_id, array['am_agent', 'am_team_lead']))
);

commit;
