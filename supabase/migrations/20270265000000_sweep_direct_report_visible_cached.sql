-- Same family of bug as task_visible_v2 (see 20270264000000's header), confirmed by the user's own
-- follow-up question while reviewing that PR: "are daily_logs/capacity_logs-type tables all
-- handled?" -- they turned out to use a SEPARATE visibility-function family
-- (direct_report_visible/employee_visible), not task_visible_v2 at all.
--
-- 20270211000000 (later revised by 20270255000000 to drop its is_test_identity parameter) already
-- introduced direct_report_visible_cached(target_id, p_role, p_uid) and switched ONLY
-- daily_logs_select_rls to it, explicitly scoped ("none of which showed up as a measured
-- bottleneck" -- its own header says ~15 other call sites were deliberately left untouched).
--
-- This migration sweeps every remaining live call site, found by auditing the full migration
-- history for the LATEST definition of every policy/function (confirmed by reading each one's
-- current body directly, not guessed):
--   1. extra_notes_select_rls (public.extra_notes)
--   2. kpi_scores_select_rls / kpi_scores_insert_rls / kpi_scores_update_rls (public.kpi_scores)
--   3. performance_reviews_select_rls (public.performance_reviews)
--   4. reports_select_rls (public.reports) -- already partly optimized by 20270262000000 (its own
--      app_user_id()/app_user_role() InitPlan-cached), but the nested direct_report_visible() call
--      itself was left uncached, same gap task_visible_v2 had before 20270208000000.
--   5. report_row_readable() -- SECURITY DEFINER function, called once per report-access check.
--   6. report_scope_accessible() -- already has its own leading ctx CTE (computes role/uid once
--      per invocation); only its direct_report_visible(p_agent_id) branch is swapped to reuse that
--      same already-computed ctx instead of letting the callee recompute it internally.
--
-- employee_visible() was also audited: it has ZERO live call sites today (its one documented
-- caller, users_select_rls, was already fully inlined away by 20270262000000) -- nothing to fix
-- there.
--
-- Pure performance change everywhere below: same boolean result for the same (target, role, uid)
-- inputs, confirmed against direct_report_visible_cached's own body (20270255000000) being
-- byte-identical in logic to direct_report_visible, just parameterized instead of recomputing ctx
-- internally. No visibility/access semantics change.
--
-- direct_report_visible(text) itself is left untouched (same choice as every prior migration in
-- this family) -- dropping/changing it would need CASCADE and risk silently touching policies not
-- audited here.
begin;

-- ----------------------------------------------------------------------------
-- 1. extra_notes_select_rls
-- ----------------------------------------------------------------------------
drop policy if exists "extra_notes_select_rls" on public.extra_notes;
create policy "extra_notes_select_rls" on public.extra_notes
for select to authenticated
using (
  public.direct_report_visible_cached(
    user_id,
    (select public.app_user_role()),
    (select public.app_user_id())
  )
);

-- ----------------------------------------------------------------------------
-- 2. kpi_scores_select_rls / kpi_scores_insert_rls / kpi_scores_update_rls
-- ----------------------------------------------------------------------------
drop policy if exists "kpi_scores_select_rls" on public.kpi_scores;
create policy "kpi_scores_select_rls" on public.kpi_scores
for select to authenticated
using (
  public.direct_report_visible_cached(
    user_id,
    (select public.app_user_role()),
    (select public.app_user_id())
  )
  or reviewed_by = (select public.app_user_id())
);

drop policy if exists "kpi_scores_insert_rls" on public.kpi_scores;
create policy "kpi_scores_insert_rls" on public.kpi_scores
for insert to authenticated
with check (
  reviewed_by = (select public.app_user_id())
  and public.direct_report_visible_cached(
    user_id,
    (select public.app_user_role()),
    (select public.app_user_id())
  )
);

drop policy if exists "kpi_scores_update_rls" on public.kpi_scores;
create policy "kpi_scores_update_rls" on public.kpi_scores
for update to authenticated
using (
  (select public.app_user_role()) in ('executive', 'head_of_technical')
  or (
    reviewed_by = (select public.app_user_id())
    and public.direct_report_visible_cached(
      user_id,
      (select public.app_user_role()),
      (select public.app_user_id())
    )
  )
)
with check (
  (select public.app_user_role()) in ('executive', 'head_of_technical')
  or (
    reviewed_by = (select public.app_user_id())
    and public.direct_report_visible_cached(
      user_id,
      (select public.app_user_role()),
      (select public.app_user_id())
    )
  )
);

-- ----------------------------------------------------------------------------
-- 3. performance_reviews_select_rls
-- ----------------------------------------------------------------------------
drop policy if exists "performance_reviews_select_rls" on public.performance_reviews;
create policy "performance_reviews_select_rls" on public.performance_reviews
for select to authenticated
using (
  public.direct_report_visible_cached(
    user_id,
    (select public.app_user_role()),
    (select public.app_user_id())
  )
  or reviewed_by = (select public.app_user_id())
);

-- ----------------------------------------------------------------------------
-- 4. reports_select_rls
-- ----------------------------------------------------------------------------
drop policy if exists "reports_select_rls" on public.reports;
create policy reports_select_rls on public.reports for select to authenticated using (
  public.report_module_accessible() and (
    generated_by = (select public.app_user_id())
    or (scope_type = 'employee' and public.direct_report_visible_cached(
      subject_user_id,
      (select public.app_user_role()),
      (select public.app_user_id())
    ))
    or (scope_type = 'client' and public.report_scope_accessible(client_id, null))
    or (scope_type is null and comparison_id is not null and public.comparison_scope_accessible(comparison_id))
  )
);

-- ----------------------------------------------------------------------------
-- 5. report_row_readable() -- adds its own leading ctx CTE (same technique
--    report_scope_accessible already uses) so role/uid are computed once per invocation and
--    reused by both the direct_report_visible_cached call and nothing else needs it here.
-- ----------------------------------------------------------------------------
create or replace function public.report_row_readable(p_report_id text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  with ctx as (
    select public.app_user_role() as role, public.app_user_id() as uid
  )
  select public.report_module_accessible() and exists (
    select 1 from public.reports r, ctx
    where r.id = p_report_id
      and (
      r.generated_by = ctx.uid
      or (r.scope_type = 'employee' and public.direct_report_visible_cached(r.subject_user_id, ctx.role, ctx.uid))
      or (r.scope_type = 'client' and public.report_scope_accessible(r.client_id, null))
      or (r.scope_type is null and r.comparison_id is not null and public.comparison_scope_accessible(r.comparison_id))
    )
  );
$$;

-- ----------------------------------------------------------------------------
-- 6. report_scope_accessible() -- already has its own ctx CTE; only the p_agent_id branch
--    changes, reusing ctx.role/ctx.uid instead of calling direct_report_visible(p_agent_id)
--    (which would recompute both internally).
-- ----------------------------------------------------------------------------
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
    when p_agent_id is not null then public.direct_report_visible_cached(p_agent_id, ctx.role, ctx.uid)
    else false end
  from ctx;
$$;

commit;
