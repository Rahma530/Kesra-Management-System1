-- Rollback for 20270261000000_client_percentage_agreements_edit_delete.sql

begin;

drop policy if exists "client_percentage_agreements_objects_delete_rls" on storage.objects;

revoke all on function public.delete_client_percentage_agreement(text) from authenticated;
drop function if exists public.delete_client_percentage_agreement(text);

revoke all on function public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
) from authenticated;
drop function if exists public.update_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
);

commit;
