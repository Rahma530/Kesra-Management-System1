-- Fix: AM Team Lead's task visibility was scoped by TEAM (creator/assignee must share her team),
-- while AM Agent's is scoped by CLIENT (any task for a client she owns, regardless of which
-- department did the work). Since a real client is almost always worked on by several
-- departments (SEO, Media Buying, Social Media, plus the AM team itself), am_team_lead was
-- systematically missing every task NOT authored/assigned by someone on her own team -- even a
-- task marked "Completed" and linked to a Daily Log -- while am_agent saw everything for her own
-- clients normally. Confirmed via code read:
--   - task_visible_level (originally defined in 20270201000000_test_identity_foundation.sql,
--     untouched since) gated the am_team_lead branch on
--     `exists (... u.team = p_team)` for the task's creator or any assignee.
--   - am_team_lead already has NO client-level restriction anywhere else in the app:
--     resolveClientsForSubject (src/lib/reportingEngine.ts) returns ALL clients for
--     am_team_lead (same as executive/head_of_technical), and daily_logs_select_rls
--     (20270211000000_daily_logs_rls_cached_identity.sql) already grants am_team_lead
--     unconditional visibility of any client-scoped daily_logs row with no team check at all.
--   - report_source_manifest_v2 (20270266000000_fix_report_source_manifest_v2_service_filter_regression.sql,
--     line 152) calls task_visible_v2_cached -> task_visible_level directly to decide which
--     tasks count as "evidenced" in a pulled client report, so this same team-scoping was also
--     silently excluding real, completed, evidenced tasks from AM Team Lead's client reports
--     whenever another department did the work.
--
-- Fix: give am_team_lead its own branch, scoped by CLIENT (not in-house, has a client_id) instead
-- of by team -- consistent with the access level it already has everywhere else in the app. The
-- other three team-lead roles (media_buying_team_lead, seo_team_lead, social_media_team_lead)
-- are left completely untouched here: this migration only changes am_team_lead, since that is the
-- specific, confirmed, user-reported case. Those three roles may share a similar mismatch and
-- deserve their own separate review later, not bundled into this fix.
--
-- Visibility change (not a pure performance migration, unlike the _cached ones): am_team_lead can
-- now see every non-in-house task that has a client_id, regardless of which team created it or is
-- assigned to it. This does not widen access beyond what am_team_lead already has: she already
-- sees every client (resolveClientsForSubject) and every client-scoped daily_logs row
-- unconditionally; this only brings tasks in line with that existing, intended access level.
--
-- Rollback: see the companion 20270272000000_am_team_lead_task_visibility_client_scope_rollback.sql,
-- which restores the exact previous team-scoped condition for am_team_lead.

begin;

create or replace function public.task_visible_level(
  p_task_id text,
  p_created_by text,
  p_client_id text,
  p_is_inhouse boolean,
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
  select
    p_role in ('executive', 'head_of_technical')
    or p_created_by = p_uid
    or exists (
      select 1 from public.task_assignees ta
      where ta.task_id = p_task_id and ta.user_id = p_uid
    )
    or (
      -- am_team_lead: scoped by CLIENT, not by team -- matches resolveClientsForSubject (she
      -- already sees every client) and daily_logs_select_rls (she already sees every
      -- client-scoped daily log unconditionally). A client's work is routinely split across
      -- several departments, so a team-based check here was hiding real, completed tasks from
      -- her reports whenever another department did the work.
      p_role = 'am_team_lead'
      and not p_is_inhouse
      and p_client_id is not null
    )
    or (
      p_role in ('media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead')
      and not p_is_inhouse
      and (
        exists (select 1 from public.users u where u.id = p_created_by and u.team = p_team)
        or exists (
          select 1 from public.task_assignees ta
          join public.users u on u.id = ta.user_id
          where ta.task_id = p_task_id and u.team = p_team
        )
        or (
          p_role = 'seo_team_lead'
          and (
            exists (select 1 from public.users u where u.id = p_created_by and u.team = 'Programming')
            or exists (
              select 1 from public.task_assignees ta
              join public.users u on u.id = ta.user_id
              where ta.task_id = p_task_id and u.team = 'Programming'
            )
          )
        )
      )
    )
    or (
      p_role = 'am_agent'
      and not p_is_inhouse
      and p_client_id is not null
      and public.client_am_agent_is_caller(p_client_id)
    )
    or (
      p_role = 'marketing_manager'
      and (
        p_is_inhouse
        or exists (select 1 from public.users u where u.id = p_created_by and u.role in ('graphic_designer', 'video_editor'))
        or exists (
          select 1 from public.task_assignees ta
          join public.users u on u.id = ta.user_id
          where ta.task_id = p_task_id and u.role in ('graphic_designer', 'video_editor')
        )
      )
    );
$$;

revoke all on function public.task_visible_level(text, text, text, boolean, text, text, text) from public, anon;
grant execute on function public.task_visible_level(text, text, text, boolean, text, text, text) to authenticated;

commit;
