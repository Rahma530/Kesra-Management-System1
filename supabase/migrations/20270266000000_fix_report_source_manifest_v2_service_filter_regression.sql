-- URGENT FIX (2026-12-24, owner-reported): "No AM can pull any report — every client shows the
-- same problem." Root cause: 20270264000000_sweep_remaining_task_visible_v2_cached.sql rewrote
-- report_source_manifest_v2() from a STALE copy of its body that predates
-- 20261127000000_report_service_bucket_filter.sql's multi-bucket "All Services" rework. That
-- migration's own header claimed "Every change below is a pure performance fix ... No
-- visibility/access semantics change anywhere in this file" — true for every policy it touched,
-- but FALSE for this one function. Three real regressions slipped in:
--
--   1. The service-filter predicate reverted from the correct
--        public.report_bucket_for_user(d.user_id) = any(string_to_array(v_effective_filter, ','))
--      (matches a work-log AUTHOR's bucket against the comma-separated list of buckets the caller
--      selected) back to
--        public.report_task_work_kind(d.summary_text) = v_effective_filter
--      — report_task_work_kind() classifies a TASK's content as design/video/mixed/unclassified;
--      it has nothing to do with service buckets (seo/media_buying/social_media/interface/
--      creation/other/creative) and can never equal a bucket string. Since ReportsHub.tsx's
--      default "All Services" selection always sends a NON-NULL filter (every bucket except
--      creative, comma-joined), this made v_effective_filter non-null on virtually every
--      client-scope pull, and the broken predicate then rejected every single daily_log row —
--      for every client, every AM, as soon as they opened the Reports tab and left the default
--      filter in place. This is the reported bug.
--   2. The 'own_entries' branch (a Locked role's own-entries-only filter) was dropped entirely —
--      same broken predicate applies to it too, since 'own_entries' is not a valid work_kind
--      either.
--   3. Unrelated to the above but still a real regression: the employee-scope
--      'employee_overall' branch lost its own `(d.client_id is null or
--      public.report_scope_accessible(d.client_id, null))` guard, matching ANY client_id
--      (including ones outside the caller's authorized scope) instead of just accessible ones or
--      null. Restored below too.
--
-- This migration restores the correct business logic from 20261127000000 while KEEPING
-- 20270264000000's legitimate, unrelated performance win intact: the caller's role/uid/team are
-- still looked up once into v_role/v_uid/v_team and passed into task_visible_v2_cached(...) for
-- the task branch, instead of task_visible_v2(t.id) recomputing context per row.
--
-- Idempotent: create or replace. No rollback file — reverting means re-applying
-- 20270264000000's version of this one function (which reintroduces the bug this fixes).

begin;

create or replace function public.report_source_manifest_v2(
  p_scope_type text,
  p_client_id text,
  p_subject_user_id text,
  p_employee_scope_mode text,
  p_employee_client_ids text[],
  p_period_start date,
  p_period_end_exclusive date,
  p_service_filter text default null
) returns jsonb
language plpgsql stable security definer set search_path=public, pg_temp
as $$
declare v_sources jsonb; v_ids text[] := coalesce(p_employee_client_ids,array[]::text[]); v_hash text;
  v_lock text; v_effective_filter text;
  v_role text; v_uid text; v_team text;
begin
  v_role := public.app_user_role();
  v_uid := public.app_user_id();
  v_team := public.app_user_team();

  if exists(select 1 from unnest(coalesce(p_employee_client_ids,array[]::text[])) value where nullif(trim(value),'') is null) then
    raise exception 'Client ids must be non-empty.' using errcode='22023';
  end if;
  select coalesce(array_agg(distinct value order by value),array[]::text[]) into v_ids
  from unnest(coalesce(p_employee_client_ids,array[]::text[])) value
  where nullif(trim(value),'') is not null;
  if not public.report_subject_creatable(p_scope_type,p_client_id,p_subject_user_id) then
    raise exception 'Not authorized to create this report.' using errcode='42501';
  end if;
  if p_period_start is null or p_period_end_exclusive is null or p_period_start >= p_period_end_exclusive
    or p_period_end_exclusive-p_period_start>366 then
    raise exception 'Invalid report period.' using errcode='22007';
  end if;
  if p_scope_type='client' then
    if p_client_id is null or p_employee_scope_mode is not null or cardinality(v_ids)>0 then
      raise exception 'Invalid client report scope.' using errcode='22023';
    end if;
  elsif p_scope_type='employee' then
    if p_subject_user_id is null or p_employee_scope_mode is null or p_employee_scope_mode not in ('all_clients','selected_clients','employee_overall') then
      raise exception 'An explicit employee and client scope are required.' using errcode='22023';
    end if;
    if p_employee_scope_mode='selected_clients' and cardinality(v_ids)=0 then
      raise exception 'Select at least one client.' using errcode='22023';
    end if;
    if p_employee_scope_mode<>'selected_clients' and cardinality(v_ids)>0 then
      raise exception 'Client ids are only valid for Selected Clients.' using errcode='22023';
    end if;
    if exists (select 1 from unnest(v_ids) id where not public.report_scope_accessible(id, null)) then
      raise exception 'A selected client is outside the authorized scope.' using errcode='42501';
    end if;
  else
    raise exception 'Invalid report scope.' using errcode='22023';
  end if;

  if p_service_filter is not null and not public.report_service_filter_valid(p_service_filter) then
    raise exception 'Invalid service filter.' using errcode='22023';
  end if;
  if p_service_filter is not null and p_scope_type <> 'client' then
    raise exception 'A service filter only applies to client-scope reports.' using errcode='22023';
  end if;

  v_lock := public.report_caller_client_service_lock();
  v_effective_filter := case
    when p_scope_type <> 'client' then null
    when v_lock is not null then v_lock
    else p_service_filter
  end;

  with eligible_logs as (
    select d.id,d.date,d.user_id,d.client_id,d.summary_text,d.linked_task_ids
    from public.daily_logs d
    where d.date>=p_period_start and d.date<p_period_end_exclusive and extract(dow from d.date)<>5
      and ((p_scope_type='client' and d.client_id=p_client_id
            and (
              v_effective_filter is null
              or (v_effective_filter='own_entries' and d.user_id=v_uid)
              or (v_effective_filter<>'own_entries'
                  and public.report_bucket_for_user(d.user_id) = any(string_to_array(v_effective_filter, ',')))
            ))
        or (p_scope_type='employee' and d.user_id=p_subject_user_id and (
          (p_employee_scope_mode='employee_overall' and (d.client_id is null or public.report_scope_accessible(d.client_id, null)))
          or (p_employee_scope_mode='all_clients' and d.client_id is not null and public.report_scope_accessible(d.client_id, null))
          or (p_employee_scope_mode='selected_clients' and d.client_id=any(v_ids) and public.report_scope_accessible(d.client_id, null))
        )))
  ), linked as (
    select l.id log_id,l.date evidence_date,x.task_id from eligible_logs l
    cross join lateral unnest(coalesce(l.linked_task_ids,array[]::text[])) x(task_id)
    where p_scope_type='employee'
  ), task_evidence as (
    select task_id,min(evidence_date) source_date,array_agg(distinct log_id order by log_id) log_ids,
      array_agg(distinct evidence_date order by evidence_date) dates from linked group by task_id
  ), items as (
    select 'daily_log'::text source_kind,d.id source_id,d.date source_date,d.user_id,d.client_id,
      jsonb_build_object('date',d.date,'user_id',d.user_id,'client_id',d.client_id,'summary_text',d.summary_text,'linked_task_ids',d.linked_task_ids) snapshot
    from eligible_logs d
    union all
    select 'extra_note',n.id,n.date,n.user_id,null,
      jsonb_build_object('date',n.date,'user_id',n.user_id,'note_text',n.note_text,'category',n.category)
    from public.extra_notes n where p_scope_type='employee' and p_employee_scope_mode='employee_overall'
      and n.user_id=p_subject_user_id and n.date>=p_period_start and n.date<p_period_end_exclusive and extract(dow from n.date)<>5
    union all
    select 'task',t.id,e.source_date,p_subject_user_id,t.client_id,
      jsonb_build_object('title',t.title,'task_type',t.task_type,'task_type_other',t.task_type_other,'team',t.team,
        'status',t.status,'completed_at',t.completed_at,
        'work_kind',public.report_task_work_kind(concat_ws(' ',t.task_type,t.task_type_other,t.team,t.title,t.description)),
        'classification_method','task_content_keywords','evidence_kind','employee_daily_log_link',
        'evidence_daily_log_ids',to_jsonb(e.log_ids),'evidence_dates',to_jsonb(e.dates),
        'completion_in_period',t.status in ('completed','closed') and t.completed_at is not null
          and (t.completed_at at time zone 'UTC')::date>=p_period_start
          and (t.completed_at at time zone 'UTC')::date<p_period_end_exclusive
          and extract(dow from (t.completed_at at time zone 'UTC')::date)<>5) snapshot
    from task_evidence e join public.tasks t on t.id=e.task_id where public.task_visible_v2_cached(t.id, v_role, v_uid, v_team) and (
      (p_employee_scope_mode='employee_overall' and (t.client_id is null or public.report_scope_accessible(t.client_id, null)))
      or (p_employee_scope_mode='all_clients' and t.client_id is not null and public.report_scope_accessible(t.client_id, null))
      or (p_employee_scope_mode='selected_clients' and t.client_id=any(v_ids) and public.report_scope_accessible(t.client_id, null))
    )
  )
  select coalesce(jsonb_agg(jsonb_build_object('source_kind',source_kind,'source_id',source_id,'source_date',source_date,
    'user_id',user_id,'client_id',client_id,'snapshot',snapshot) order by source_kind,source_id),'[]'::jsonb),
    md5(coalesce(string_agg(source_kind||':'||source_id||':'||snapshot::text,'|' order by source_kind,source_id),'')||':'||coalesce(v_effective_filter,'all'))
  into v_sources,v_hash from items;
  return jsonb_build_object('source_hash',v_hash,'sources',v_sources,'source_count',jsonb_array_length(v_sources),
    'effective_service_filter',v_effective_filter);
end;
$$;

commit;
