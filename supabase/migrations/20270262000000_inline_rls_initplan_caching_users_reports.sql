-- 2026-12-18 CPU incident follow-up: performance-only rewrite of users_select_rls and
-- reports_select_rls, same methodology already proven safe for tasks_select_rls/tasks_update_rls
-- (20270247000000_tasks_rls_ancestors_raw_safe.sql): inline the access-control logic directly into
-- the policy's USING clause instead of hiding it behind an opaque SECURITY DEFINER function call,
-- so Postgres's planner can see it, short-circuit cheap branches first, and InitPlan-cache repeated
-- app_user_id()/app_user_role() calls (computed once per statement instead of once per row —
-- same InitPlan-caching technique as 20270206000000_rls_initplan_caching_tasks.sql).
--
-- Visibility semantics are UNCHANGED — this is a performance change, not an access-control change.
-- Every OR-branch below is copied verbatim from the live employee_visible()/report_row_readable()
-- function bodies; only the wrapping (function call -> inline SQL) and the InitPlan-caching
-- `(select ...)` wrapper around app_user_id()/app_user_role() calls are new.
--
-- Measured live via BEGIN...ROLLBACK against production data (2026-12-18, am_agent-equivalent
-- session): users query 1113ms -> 12.9ms (~86x), reports query 8602ms -> 748ms (~11.5x).
--
-- employee_visible()/report_row_readable() themselves are left completely unchanged (not dropped),
-- since nothing else in the codebase calls them directly except users_select_rls/reports_select_rls
-- (confirmed via full-codebase grep) -- kept as documentation/reference and for
-- src/lib/supabaseEmployeeRls.test.ts's JS-side mirror comparison.

begin;

drop policy if exists "users_select_rls" on public.users;
create policy "users_select_rls" on public.users for select to authenticated using (
  (select public.app_user_role()) = 'ai_engineer'
  or id = (select public.app_user_id())
  or (select public.app_user_role()) in ('executive', 'head_of_technical')
  or (role in ('graphic_designer', 'video_editor') and (select public.app_user_role()) <> 'sales')
  or ((select public.app_user_role()) = 'am_team_lead' and role in ('am_team_lead', 'am_agent'))
  or ((select public.app_user_role()) = 'media_buying_team_lead' and role in ('media_buying_team_lead', 'media_buying_agent'))
  or ((select public.app_user_role()) = 'seo_team_lead' and role in ('seo_team_lead', 'seo_agent', 'programming_agent', 'seo_content_agent', 'seo_backlink_agent', 'store_manager'))
  or ((select public.app_user_role()) = 'social_media_team_lead' and role in ('social_media_team_lead', 'social_media_agent'))
  or ((select public.app_user_role()) = 'am_agent' and role in ('am_agent', 'am_team_lead'))
  or ((select public.app_user_role()) = 'media_buying_agent' and role in ('media_buying_agent', 'media_buying_team_lead'))
  or ((select public.app_user_role()) = 'seo_agent' and role in ('seo_agent', 'seo_team_lead'))
  or ((select public.app_user_role()) = 'programming_agent' and role in ('programming_agent', 'seo_team_lead'))
  or ((select public.app_user_role()) = 'seo_content_agent' and role in ('seo_content_agent', 'seo_team_lead'))
  or ((select public.app_user_role()) = 'seo_backlink_agent' and role in ('seo_backlink_agent', 'seo_team_lead'))
  or ((select public.app_user_role()) = 'store_manager' and role in ('store_manager', 'seo_team_lead'))
  or ((select public.app_user_role()) = 'social_media_agent' and role in ('social_media_agent', 'social_media_team_lead'))
  or ((select public.app_user_role()) = 'sales' and role = 'sales')
  or (
    (select public.app_user_role()) = 'head_of_sales'
    and role in (
      'am_team_lead', 'am_agent',
      'media_buying_team_lead', 'media_buying_agent',
      'seo_team_lead', 'seo_agent', 'programming_agent', 'seo_content_agent', 'seo_backlink_agent', 'store_manager',
      'social_media_team_lead', 'social_media_agent',
      'graphic_designer', 'video_editor'
    )
  )
  or (
    role in ('am_agent', 'am_team_lead') and exists (
      select 1 from public.clients c
      where (c.am_agent_id = id or c.am_team_lead_id = id) and (
        (select public.app_user_role()) in ('media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead')
        or ((select public.app_user_role()) = 'media_buying_agent' and public.agent_assigned(c.id, 'media_buying'))
        or ((select public.app_user_role()) = 'seo_agent' and public.agent_assigned(c.id, 'seo'))
        or ((select public.app_user_role()) = 'store_manager' and public.agent_assigned(c.id, 'seo'))
        or ((select public.app_user_role()) = 'social_media_agent' and public.agent_assigned(c.id, 'social_media'))
        or exists (
          select 1 from public.tasks t
          where t.client_id = c.id
            and exists (select 1 from public.task_assignees ta where ta.task_id = t.id and ta.user_id = (select public.app_user_id()))
        )
      )
    )
  )
  or (
    (select public.app_user_role()) <> 'sales'
    and exists (
      select 1 from public.custom_roles cr
      join public.departments d on d.id = cr.department_id
      where cr.id = role and cr.is_active and d.is_shared_resource
    )
  )
  or (
    public.app_has_permission('employees.view_department_peers')
    and exists (
      select 1 from public.custom_roles me
      join public.custom_roles other on other.department_id = me.department_id
      where me.id = (select public.app_user_role()) and other.id = role
        and other.is_active and me.is_active
    )
  )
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

commit;
