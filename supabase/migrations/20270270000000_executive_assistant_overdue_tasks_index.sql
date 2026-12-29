-- Supports the KMS Executive Assistant's overdue-open-tasks-by-team query
-- (due_date < :today AND status not in ('completed','closed')), run from the new
-- executive-assistant-get-dashboard Edge Function, without a sequential scan over every open
-- task. idx_tasks_status_open (status) already excludes closed tasks but still leaves every
-- non-closed row to be checked against due_date one by one; this partial index is scoped to
-- exactly the rows that query ever matches, ordered by due_date, so Postgres can range-scan it
-- directly instead.
--
-- CONCURRENTLY so this never blocks/locks writes on the live tasks table while building
-- (matches this repo's existing convention, e.g. idx_tasks_status_task_number).
create index concurrently if not exists idx_tasks_due_date_open
  on public.tasks (due_date)
  where status not in ('completed', 'closed');
