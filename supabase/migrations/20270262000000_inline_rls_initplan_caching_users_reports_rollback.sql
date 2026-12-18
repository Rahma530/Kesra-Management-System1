-- Rollback for 20270262000000_inline_rls_initplan_caching_users_reports.sql — restores the
-- previous (function-wrapped) policy definitions exactly, in case anything unexpected shows up
-- after the inline versions go live. Run this manually in the Supabase SQL Editor if needed.

begin;

drop policy if exists "users_select_rls" on public.users;
create policy "users_select_rls" on public.users for select to authenticated using (
  public.employee_visible(id, role)
);

drop policy if exists "reports_select_rls" on public.reports;
create policy reports_select_rls on public.reports for select to authenticated using (
  public.report_row_readable(id)
);

commit;
