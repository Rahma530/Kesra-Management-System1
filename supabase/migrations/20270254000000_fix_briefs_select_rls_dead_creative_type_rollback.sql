-- Rollback for 20270254000000_fix_briefs_select_rls_dead_creative_type.sql — restores
-- briefs_select_rls to its exact pre-fix form (20270106000000_head_of_sales_team_and_brief_visibility.sql),
-- i.e. brings back the dead graphic_designer/video_editor 'creative' branch and removes the
-- graphic_designer/ui_ux_designer cross-service branch added by the forward migration. Only use
-- this if the fix itself needs to be reverted — it reintroduces the "briefs invisible to
-- graphic_designer/ui_ux_designer" symptom the forward migration fixed.
begin;

drop policy if exists "briefs_select_rls" on public.briefs;
create policy "briefs_select_rls" on public.briefs
for select to authenticated
using (
  public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
  or (public.app_user_role() = 'am_agent' and public.client_am_agent_is_caller(client_id))
  or (public.app_user_role() in ('seo_team_lead', 'media_buying_team_lead', 'social_media_team_lead') and submitted_at is not null)
  or (public.app_user_role() in ('seo_agent', 'media_buying_agent', 'social_media_agent') and public.agent_assigned_any_service(client_id) and submitted_at is not null)
  or (public.app_user_role() in ('graphic_designer', 'video_editor') and service_type = 'creative' and submitted_by = public.app_user_id())
  or (public.app_user_role() = 'head_of_sales' and submitted_at is not null)
);

commit;
