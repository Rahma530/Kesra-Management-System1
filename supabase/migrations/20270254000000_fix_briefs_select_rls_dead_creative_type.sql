-- Fixes a real production bug (owner report 2026-12-14): a brief that used to show for a client
-- stopped showing later, and a designer with a real assignment to a client's service still
-- couldn't see that client's other submitted briefs (same "every employee with an assignment
-- should see all the other services' briefs too" gap reported alongside it).
--
-- Root cause: briefs_select_rls's graphic_designer/video_editor branch has always read
--   service_type = 'creative' and submitted_by = app_user_id()
-- but 'creative' is NOT, and has never been, a real value of briefs.service_type — DynamicBriefForm
-- (src/components/DynamicBriefForm.tsx) always writes the real ServiceType enum value
-- ('graphic_design', 'interface', ...). 'creative' only exists as a frontend REPORTS-bucketing
-- sentinel (src/lib/workLogServiceClassification.ts's classifyWorkLogService / reportServiceFilter.ts's
-- CREATIVE_TOKEN) for grouping graphic_designer/video_editor work-log entries in Reports — it was
-- never meant to be, and never has been, a value stored in the briefs table itself. So this branch
-- can never match a real row and has effectively always granted graphic_designer/video_editor
-- nothing, in any migration, since the day it was written.
--
-- The "brief showing then disappearing" report is most likely explained the same way as the recent
-- assignments_select_rls regression: whatever DID make a brief briefly visible to a designer (a
-- one-off manual row, a differently-cased value, direct SQL, etc.) stopped matching once that row
-- was next updated/resubmitted through the real app flow, which only ever writes the real
-- ServiceType value — never 'creative'.
--
-- canEditServiceBrief (src/lib/permissions.ts) confirms graphic_designer/ui_ux_designer were never
-- meant to be the ones SUBMITTING their own brief anyway (only executive/head_of_technical/
-- am_team_lead/am_agent may edit a brief) — an AM submits it on the client's behalf. So
-- "submitted_by = app_user_id()" was always the wrong condition for these roles even
-- conceptually, not just the dead service_type value.
--
-- Fix: drop the dead branch; fold graphic_designer and ui_ux_designer (never had any branch here
-- at all, same gap, now added) into the exact same assignment-based, cross-service pattern
-- seo_agent/media_buying_agent/social_media_agent already use — any real public.assignments row
-- for the client (any service_type) via agent_assigned_any_service(), once the brief itself is
-- submitted. This is what makes "assigned to one service -> see every other submitted service's
-- brief too" actually true for designers, matching what already works for the other three
-- individual-agent roles.
--
-- video_editor is deliberately left out of this branch: there is no video-specific ServiceType /
-- brief at all (no 'video' or equivalent in the ServiceType enum), and video_editor has no
-- public.assignments relationship either (confirmed in the earlier 2026-12-12 Inhouse
-- investigation — task-based only, by design) for agent_assigned_any_service() to key off. If
-- video briefs are meant to exist, that needs its own product decision first, not a guess here.
--
-- Scope: SELECT only, same as every prior briefs_select_rls migration. briefs_write_rls/
-- briefs_update_rls and canEditServiceBrief are untouched — who may submit/edit a brief does not
-- change here, only who may read one that's already submitted.
begin;

drop policy if exists "briefs_select_rls" on public.briefs;
create policy "briefs_select_rls" on public.briefs
for select to authenticated
using (
  public.app_user_role() in ('executive', 'head_of_technical', 'am_team_lead')
  or (public.app_user_role() = 'am_agent' and public.client_am_agent_is_caller(client_id))
  or (public.app_user_role() in ('seo_team_lead', 'media_buying_team_lead', 'social_media_team_lead') and submitted_at is not null)
  or (
    public.app_user_role() in ('seo_agent', 'media_buying_agent', 'social_media_agent', 'graphic_designer', 'ui_ux_designer')
    and public.agent_assigned_any_service(client_id)
    and submitted_at is not null
  )
  or (public.app_user_role() = 'head_of_sales' and submitted_at is not null)
);

commit;
