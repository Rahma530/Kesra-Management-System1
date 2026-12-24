-- Rollback for 20270267000000_fix_clients_insert_users_recursion.sql: restores
-- clients_insert_leadership_rls to its pre-fix (20261124000000) form and drops the new helper
-- function. Re-applying this reintroduces the "infinite recursion detected in policy for relation
-- 'clients'" bug on client registration -- only use this if the fix itself needs to be backed out.

begin;

drop policy if exists "clients_insert_leadership_rls" on public.clients;
create policy "clients_insert_leadership_rls" on public.clients for insert to authenticated with check (
  public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
  and public.app_user_id() is not null and sales_owner_id is null
  and (am_team_lead_id is null or exists (select 1 from public.users u where u.id = am_team_lead_id and u.role = 'am_team_lead' and u.auth_id is not null and u.deactivated_at is null))
  and (am_agent_id is null or exists (select 1 from public.users u where u.id = am_agent_id and u.role in ('am_agent', 'am_team_lead') and u.auth_id is not null and u.deactivated_at is null))
);

drop function if exists public.client_insert_referenced_user_valid(text, text[]);

commit;
