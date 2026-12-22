-- Supports the Kanban Task Board pagination work (2026-12-22): fetchTaskBoardColumnsPage
-- (src/lib/supabase.ts) runs one query per status column shaped exactly like:
--   select * from tasks where status = $1 and task_number < $2 order by task_number desc limit $3
-- `task_number` already has a unique index (20261222300000_task_number.sql's
-- tasks_task_number_unique), which is enough for fetchTasksFilteredPage's single, unfiltered-by-
-- status newest-first query — but it does nothing for the "and status = $1" half of the query
-- above, so without this, Postgres would have to scan/filter by task_number order and only THEN
-- discard rows of the wrong status, costing more the deeper a column's pages go, exactly the kind
-- of growing-with-the-table cost keyset pagination is meant to avoid (see fetchPaginatedRows's own
-- 2026-12-15 comment on the OFFSET-pagination problem this project already fixed once).
--
-- A composite (status, task_number) index lets Postgres satisfy both the equality filter and the
-- ORDER BY/keyset condition from a single index scan, so each column's page costs about the same
-- regardless of how many pages have already been paged through or how large the table grows.
-- `desc` on task_number matches the ordering fetchTaskBoardColumnsPage/fetchTasksFilteredPage
-- actually use (newest first) — a plain ascending index would still work for Postgres's query
-- planner here (it can scan either index direction), but matching the real access pattern makes
-- the intent of this index unambiguous to future readers.
begin;

create index if not exists idx_tasks_status_task_number on public.tasks (status, task_number desc);

commit;
