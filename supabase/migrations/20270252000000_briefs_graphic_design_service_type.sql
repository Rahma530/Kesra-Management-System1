-- Fixes a real production bug: an AM Agent saving/submitting a Brief Form for a client's
-- 'graphic_design' service (e.g. client NOMAIR PURE, reported 2026-12-13) always fails with
-- `new row for relation "briefs" violates check constraint "briefs_service_type_check"`.
--
-- Root cause: 20261217300000_graphic_design_service.sql made 'graphic_design' a real,
-- subscribable ServiceType (clients.services/other_services) and widened
-- assignments_service_type_check for it, but never touched briefs/brief_revisions/
-- brief_field_schemas. Separately, 20270101000000_graphic_design_baseline_backfill.sql made
-- 'graphic_design' a baseline service every client has (via getClientServices() on the frontend),
-- so the Brief Form, "Manage Brief Questions", and every other Brief UI has offered
-- 'graphic_design' as a service ever since -- but every attempt to actually save one has always
-- hit this constraint, since these 3 tables were left on their original 20261009100000 list.
--
-- Pure additive widening of 3 existing CHECK constraints -- no data/RLS/behavior change beyond
-- allowing the one new value the rest of the app has already treated as valid for weeks.
--
-- Rollback: 20270252000000_briefs_graphic_design_service_type_rollback.sql (restores the
-- pre-fix lists -- note this re-breaks saving a graphic_design brief, same as today's live bug).
begin;

alter table public.briefs drop constraint briefs_service_type_check;
alter table public.briefs add constraint briefs_service_type_check
  check (service_type in ('seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding', 'graphic_design'));

alter table public.brief_revisions drop constraint brief_revisions_service_type_check;
alter table public.brief_revisions add constraint brief_revisions_service_type_check
  check (service_type in ('seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding', 'graphic_design'));

alter table public.brief_field_schemas drop constraint brief_field_schemas_service_check;
alter table public.brief_field_schemas add constraint brief_field_schemas_service_check
  check (service_type in ('seo', 'social_media', 'media_buying', 'interface', 'creation', 'branding', 'graphic_design'));

commit;
