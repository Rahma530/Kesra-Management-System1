-- Rollback for 20270252000000_briefs_graphic_design_service_type.sql: restores
-- briefs_service_type_check / brief_revisions_service_type_check / brief_field_schemas_service_check
-- to their pre-fix lists (no 'graphic_design'), exactly as defined in
-- 20261009100000_client_contact_website_creation_branding.sql. Note this re-introduces the bug
-- this migration fixed -- saving a graphic_design Brief will fail again.
begin;

alter table public.briefs drop constraint briefs_service_type_check;
alter table public.briefs add constraint briefs_service_type_check
  check (service_type in ('seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding'));

alter table public.brief_revisions drop constraint brief_revisions_service_type_check;
alter table public.brief_revisions add constraint brief_revisions_service_type_check
  check (service_type in ('seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding'));

alter table public.brief_field_schemas drop constraint brief_field_schemas_service_check;
alter table public.brief_field_schemas add constraint brief_field_schemas_service_check
  check (service_type in ('seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding'));

commit;
