-- KMS Executive Assistant — proactive hourly findings (item 5 of the agreed priority order).
--
-- Design (deliberately server-side, not tied to any personal account): a Supabase pg_cron job
-- fires every hour and calls the executive-assistant-generate-finding Edge Function, which reads
-- the real KPI facts (via executive-assistant-get-dashboard's internal path), asks Claude once to
-- flag anything notable, and inserts at most one row here when there is something worth surfacing.
-- The artifact's chat then reads from this table (executive-assistant-get-findings) instead of
-- using hardcoded demo findings — so EVERY manager viewing the artifact shares the same one
-- hourly AI call, instead of each manager triggering their own.
--
-- RLS is enabled with zero policies, same pattern as executive_assistant_viewers: only the
-- service-role key (used exclusively inside the two Edge Functions above) can read or write this
-- table. No anon/authenticated access at all.
create table if not exists public.executive_assistant_findings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  finding_text text not null,
  severity text not null default 'info' check (severity in ('info', 'warning', 'urgent'))
);

alter table public.executive_assistant_findings enable row level security;

create index if not exists idx_executive_assistant_findings_created_at
  on public.executive_assistant_findings (created_at desc);

-- pg_cron/pg_net: lets Postgres itself call the Edge Function on a schedule, with no dependency
-- on any Claude session, personal account, or external scheduler staying alive. Both extensions
-- ship with Supabase and are free on every plan; they sometimes need "Database → Extensions" in
-- the dashboard toggled on once before a migration can create them — if the two `create
-- extension` lines below fail, enable pg_cron and pg_net there first, then re-run just those two
-- lines by hand in the SQL Editor.
create extension if not exists pg_cron with schema cron;
create extension if not exists pg_net with schema extensions;

-- The anon key below is already public (it ships inside the artifact's own HTML), so embedding it
-- here is not a new exposure — the Edge Function itself still requires EXEC_ASSISTANT_INTERNAL_SECRET
-- (a separate, non-public secret) to actually return data for this path. Filled in with the real
-- production project (goxbgyjdgmvtjyaylgdu) values, taken from the artifact's own
-- EXEC_ASSISTANT_SUPABASE_URL/EXEC_ASSISTANT_ANON_KEY constants — nothing left to replace.
select cron.schedule(
  'executive-assistant-hourly-findings',
  '0 * * * *',
  $$
  select net.http_post(
    url := 'https://goxbgyjdgmvtjyaylgdu.supabase.co/functions/v1/executive-assistant-generate-finding',
    headers := '{"Content-Type": "application/json", "apikey": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdveGJneWpkZ212dGp5YXlsZ2R1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk0MDIyMjcsImV4cCI6MjEwNDk3ODIyN30.hAObT4ei7ocMy9B5GEnIYjC3QaFHM9Zf-PeuE8ik_hY"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
