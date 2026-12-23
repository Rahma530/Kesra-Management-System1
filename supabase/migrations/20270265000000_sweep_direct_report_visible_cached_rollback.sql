-- Rollback for 20270265000000_sweep_direct_report_visible_cached.sql.
begin;

drop policy if exists "extra_notes_select_rls" on public.extra_notes;
create policy "extra_notes_select_rls" on public.extra_notes
for select to authenticated
using (public.direct_report_visible(user_id));

drop policy if exists "kpi_scores_select_rls" on public.kpi_scores;
create policy "kpi_scores_select_rls" on public.kpi_scores
for select to authenticated
using (
  public.direct_report_visible(user_id)
  or reviewed_by = public.app_user_id()
);

drop policy if exists "kpi_scores_insert_rls" on public.kpi_scores;
create policy "kpi_scores_insert_rls" on public.kpi_scores
for insert to authenticated
with check (
  reviewed_by = public.app_user_id()
  and public.direct_report_visible(user_id)
);

drop policy if exists "kpi_scores_update_rls" on public.kpi_scores;
create policy "kpi_scores_update_rls" on public.kpi_scores
for update to authenticated
using (
  public.app_user_role() in ('executive', 'head_of_technical')
  or (reviewed_by = public.app_user_id() and public.direct_report_visible(user_id))
)
with check (
  public.app_user_role() in ('executive', 'head_of_technical')
  or (reviewed_by = public.app_user_id() and public.direct_report_visible(user_id))
);

drop policy if exists "performance_reviews_select_rls" on public.performance_reviews;
create policy "performance_reviews_select_rls" on public.performance_reviews
for select to authenticated
using (
  public.direct_report_visible(user_id)
  or reviewed_by = public.app_user_id()
);

drop policy if exists "reports_select_rls" on public.reports;
create policy reports_select_rls on public.reports for select to authenticated using (
  public.report_module_accessible() and (
    generated_by = (select public.app_user_id())
    or (scope_type = 'employee' and public.direct_report_visible(subject_user_id))
    or (scope_type = 'client' and public.report_scope_accessible(client_id, null))
    or (scope_type is null and comparison_id is not null and public.comparison_scope_accessible(comparison_id))
  )
);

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

commit;
