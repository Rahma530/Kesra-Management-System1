-- Rollback for 20270253000000_fix_assignments_select_rls_regression.sql — restores
-- assignments_select_rls to its exact pre-fix form (20270106000000_head_of_sales_team_and_brief_visibility.sql),
-- i.e. removes the graphic_designer/graphic_design, ui_ux_designer/interface, and marketing_manager
-- branches re-added/added by that migration. Only use this if the fix itself needs to be reverted
-- — it reintroduces the "My Clients empty for graphic_designer/ui_ux_designer" and "Unassigned for
-- marketing_manager" symptoms the forward migration fixed.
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
);

commit;
