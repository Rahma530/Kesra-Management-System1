-- KMS Executive Assistant — access allow-list for the standalone artifact/app.
-- Deliberately separate from every other KMS table: this does NOT gate anything inside KMS
-- itself (no RLS policy anywhere else references it). It exists only so the two new
-- executive-assistant-* Edge Functions can check "is this email allowed to see the real
-- Executive Assistant findings" and "is this email itself already allowed, so it may add
-- another one" — both functions read/write it using the service-role key, never the anon key,
-- so RLS below is a defense-in-depth deny-all, not the real access control.
--
-- Seeded with the first allowed viewer. Add more later by running, e.g.:
--   insert into public.executive_assistant_viewers (email) values ('someone@example.com')
--   on conflict (email) do nothing;
-- (once at least one person is seeded, they can add further people themselves from the
-- artifact's own "إضافة" control — see executive-assistant-add-viewer).

create table if not exists public.executive_assistant_viewers (
  email text primary key,
  added_at timestamptz not null default now()
);

alter table public.executive_assistant_viewers enable row level security;
-- No policies created on purpose: with RLS enabled and zero policies, every role except
-- service_role (which bypasses RLS entirely) is denied all access, including the anon/authenticated
-- roles that the rest of the KMS frontend uses.

insert into public.executive_assistant_viewers (email)
values ('Redaf3941@gmail.com')
on conflict (email) do nothing;
