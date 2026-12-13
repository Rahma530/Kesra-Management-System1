# Staging Environment Setup

A step-by-step guide to standing up a second, fully isolated Supabase project as a staging
environment — same schema as production (built from the exact same migrations in
`supabase/migrations/`), zero shared compute/CPU with production, safe to run tests and try
risky changes against.

This exists specifically so testing work (see the TDD/testing-strategy effort) never adds load
to the production project, and so a migration or RLS change can be verified for real before it
ever reaches production.

## What you need to do yourself (can't be done from this session)

1. **Create a new Supabase project.** In the Supabase dashboard, same organization as production,
   create a new project — name it something clearly distinct, e.g. `kms-staging`. Free tier is
   enough to start; nothing here needs production-grade compute.
2. From the new project's Settings → API page, note down:
   - **Project URL** (`https://<ref>.supabase.co`)
   - **anon public key**
   - **service_role key** (keep this one especially private — it bypasses every RLS policy)
3. From Settings → Database, note down the **database password** you set when creating the
   project (needed once, for `supabase link` below).

None of the above touches production in any way — it's a brand-new, empty project.

## Step 1 — Link this repo to the staging project and build its schema

Run these from your own machine (or anywhere with normal, unrestricted internet access — this
needs a direct Postgres connection, which this chat session's own sandbox cannot make):

```bash
npx supabase login
npx supabase link --project-ref <your-staging-project-ref>
# prompts for the database password noted above

# Applies every migration in supabase/migrations/ in order, building the exact same schema
# production has — 326 migrations as of writing, all idempotent/forward-only.
npx supabase db push
```

When this finishes, the staging project's schema (tables, RLS policies, functions, triggers)
matches production exactly, with zero rows in any table.

## Step 2 — Deploy the Edge Functions to staging

```bash
npx supabase functions deploy ai-router --project-ref <your-staging-project-ref>
npx supabase functions deploy client-portal-design-files --project-ref <your-staging-project-ref>
npx supabase functions deploy client-portal-login-remove --project-ref <your-staging-project-ref>
npx supabase functions deploy employee-impersonation --project-ref <your-staging-project-ref>
npx supabase functions deploy employee-invitation --project-ref <your-staging-project-ref>
npx supabase functions deploy employee-test-account --project-ref <your-staging-project-ref>
npx supabase functions deploy test-identity-service --project-ref <your-staging-project-ref>
```

Then set each function's required secrets (same names as `.env.example` documents — AI provider
keys, `AI_ROUTER_ALLOWED_ORIGIN`, etc.) via Settings → Edge Functions → staging project, or:

```bash
npx supabase secrets set --project-ref <your-staging-project-ref> GEMINI_API_KEY=... GROQ_API_KEY=...
```

Reusing the same AI provider keys as production is fine for low-volume staging testing — these
are rate-limited free tiers, not something that costs real money per call.

## Step 3 — Seed it with safe fixture data

```bash
export VITE_SUPABASE_URL="https://<your-staging-project-ref>.supabase.co"
export SUPABASE_SERVICE_ROLE_KEY="<staging service_role key>"
export STAGING_SEED_CONFIRM="yes-staging-only"

npx tsx scripts/seedStagingData.ts
npx tsx scripts/provisionAuthUsers.ts
```

The first command creates 4 fixture users (executive/am_agent/graphic_designer/seo_agent), one
client, one assignment, one task, and one brief. The second sweeps those 4 "pending" users and
prints a one-time password-recovery link for each — follow each link to set a password and log
in as that role on staging.

`seedStagingData.ts` refuses to run against a database that already has rows in `public.users`
(same guard `bootstrapFirstAdmin.ts` uses), so it can only ever seed a brand-new project — it
cannot accidentally run twice or against something already populated.

## Step 4 — GitHub Secrets (for CI to use staging safely)

In the repo's Settings → Secrets and variables → Actions, add a new set of secrets prefixed
`STAGING_` (kept entirely separate from the existing production secrets):

- `STAGING_SUPABASE_URL`
- `STAGING_SUPABASE_ANON_KEY`
- `STAGING_SUPABASE_SERVICE_ROLE_KEY`

Once these exist, a CI workflow step can run integration tests against staging on every PR,
without ever touching production credentials.

## Step 5 (optional) — A shareable staging frontend on Vercel

1. Create a new Vercel project from the same GitHub repo, but configured to deploy from a
   `staging` branch (or every branch except `main`) rather than `main`.
2. In that Vercel project's own Environment Variables, set `VITE_SUPABASE_URL` /
   `VITE_SUPABASE_ANON_KEY` to the **staging** project's values — not production's.
3. Vercel gives it its own URL (e.g. `kms-staging.vercel.app`), completely separate from
   `kms.kesraa.com` (which keeps deploying from `main` via the existing Hostinger/FTP pipeline,
   untouched).

This gives the whole team a real, clickable staging site backed entirely by the staging
database — safe to test anything on, with zero risk to production data or production CPU.

## What this does NOT do

Running fast on staging says nothing about whether production's CPU load has improved — staging
runs on different (and much smaller/idle) compute with no real concurrent traffic. To actually
verify a production performance fix, use `EXPLAIN ANALYZE` wrapped in `BEGIN ... ROLLBACK` (or a
`pg_stat_statements` query) against the real production database directly — see the chat history
around PR #468 for the exact technique already used successfully for this.
