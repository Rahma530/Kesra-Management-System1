-- Rollback for 20270263000000_task_board_pagination_status_index.sql — drops the composite index.
-- Safe to run any time: fetchTaskBoardColumnsPage's queries stay correct without it, just slower at
-- scale (falls back to task_number's own existing unique index). Run manually in the Supabase SQL
-- Editor if needed.

begin;

drop index if exists public.idx_tasks_status_task_number;

commit;
