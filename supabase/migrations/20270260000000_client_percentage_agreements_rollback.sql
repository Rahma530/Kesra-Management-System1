-- Rollback for 20270260000000_client_percentage_agreements.sql

begin;

revoke all on function public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
) from authenticated;

drop function if exists public.record_client_percentage_agreement(
  text, numeric, date, date, smallint, text, numeric, numeric, text, text, text
);

drop policy if exists "client_percentage_agreements_objects_insert_rls" on storage.objects;
drop policy if exists "client_percentage_agreements_objects_select_rls" on storage.objects;

delete from storage.objects where bucket_id = 'client-percentage-agreements';
delete from storage.buckets where id = 'client-percentage-agreements';

drop policy if exists "client_percentage_agreements_select_rls" on public.client_percentage_agreements;

drop table if exists public.client_percentage_agreements;

commit;
