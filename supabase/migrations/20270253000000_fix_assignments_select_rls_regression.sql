-- Fixes a real production bug (owner report 2026-12-14): a graphic_designer formally assigned as
-- Responsible Agent for a client's graphic_design service saw ZERO clients at all (Active or
-- Closed) in My Clients.
--
-- Root cause: 20270106000000_head_of_sales_team_and_brief_visibility.sql's own
-- assignments_select_rls redefinition was copied from an EARLIER base than the one actually live
-- at the time (20261231000000_inhouse_marketing_manager_assignments.sql), silently dropping TWO
-- branches that migration had already added:
--   1. (app_user_role() = 'graphic_designer' and service_type = 'graphic_design' and agent_id = app_user_id())
--      — without it, a graphic_designer's own assignments row (created via the INSERT policy's
--      graphic_design branch, which was NOT touched/regressed) is invisible to the RLS SELECT,
--      so src/components/MyWorkHub.tsx's ASSIGNMENT_SERVICE_BY_DESIGN_ROLE lookup
--      (assignments.some(a => a.service_type === 'graphic_design' && a.agent_id === currentUser.id))
--      always returns empty for them — exactly the reported symptom.
--   2. (app_user_role() = 'marketing_manager' and exists (... c.is_inhouse)) — without it,
--      marketing_manager is back to the original "Unassigned" symptom
--      20261231000000 was written to fix in the first place for Kesraa/Fast Growth clients.
--
-- Separately, ui_ux_designer never had an assignments_select_rls branch for service_type =
-- 'interface' in ANY migration (confirmed via `git grep "service_type = 'interface'"` across every
-- migration) even though MyWorkHub's ASSIGNMENT_SERVICE_BY_DESIGN_ROLE has mapped
-- ui_ux_designer -> 'interface' since that mapping was introduced — same root cause, same
-- "My Clients is empty" symptom, just never previously reported. Added here alongside the
-- graphic_designer fix rather than filed separately, since it's the exact same missing-branch
-- pattern on the same policy.
--
-- INSERT/UPDATE policies on public.assignments were not touched by 20270106000000 at all (that
-- migration only redefined SELECT) and are unaffected — this migration only restores/adds SELECT
-- branches, nothing else.
begin;

drop policy if exists "assignments_select_rls" on public.assignments;
create policy "assignments_select_rls" on public.assignments for select to authenticated using (
  public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead', 'head_of_sales')
  or (public.app_user_role() = 'am_agent' and public.client_am_agent_is_caller(client_id))
  or (public.app_user_role() = 'seo_team_lead' and service_type = 'seo')
  or (public.app_user_role() = 'media_buying_team_lead' and service_type = 'media_buying')
  or (public.app_user_role() = 'social_media_team_lead' and service_type = 'social_media')
  or (public.app_user_role() = 'seo_agent' and service_type = 'seo' and agent_id = public.app_user_id())
  or (public.app_user_role() = 'media_buying_agent' and service_type = 'media_buying' and agent_id = public.app_user_id())
  or (public.app_user_role() = 'social_media_agent' and service_type = 'social_media' and agent_id = public.app_user_id())
  or (public.app_user_role() in ('graphic_designer', 'video_editor') and service_type = 'creative' and agent_id = public.app_user_id())
  or (public.app_user_role() = 'graphic_designer' and service_type = 'graphic_design' and agent_id = public.app_user_id())
  or (public.app_user_role() = 'ui_ux_designer' and service_type = 'interface' and agent_id = public.app_user_id())
  or (
    public.app_user_role() = 'marketing_manager'
    and exists (select 1 from public.clients c where c.id = client_id and c.is_inhouse)
  )
);

commit;
