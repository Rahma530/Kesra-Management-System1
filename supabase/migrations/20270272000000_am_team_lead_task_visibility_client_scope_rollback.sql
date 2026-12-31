-- Rollback for 20270272000000_am_team_lead_task_visibility_client_scope.sql.
-- Restores task_visible_level's am_team_lead branch to its previous team-scoped condition
-- (creator or any assignee must share the caller's team), exactly as it was defined in
-- 20270201000000_test_identity_foundation.sql.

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
      p_role in ('am_team_lead', 'media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead')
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
