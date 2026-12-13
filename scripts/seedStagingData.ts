/**
 * STAGING-ONLY FIXTURE SEED — never intended to run against the real production project.
 *
 * Populates a freshly-migrated, empty database (public.users has 0 rows) with a small but
 * coherent set of synthetic data covering the core workflow this app is built around: an
 * executive, an AM agent, a creative agent and an SEO agent; one client the AM agent owns; one
 * assignment; one task; one brief. Enough to exercise RLS (different roles seeing different
 * rows), the Task Board, Brief Form, and Client Dashboard without touching anything real.
 *
 * SAFETY
 * ------
 * Refuses to run unless:
 *   1. STAGING_SEED_CONFIRM=yes-staging-only is set (a plain "yes" is not accepted — this must
 *      be typed out deliberately, so it can never fire from a copy-pasted command run on the
 *      wrong shell).
 *   2. public.users is currently empty (same "won't touch a populated database" guard
 *      bootstrapFirstAdmin.ts uses) — this script is for seeding a BRAND NEW staging project
 *      once, not for topping up an existing one.
 *
 * Uses the service-role key (bypasses RLS entirely), same as bootstrapFirstAdmin.ts/
 * provisionAuthUsers.ts — never import or reference this from anything that ships to the
 * browser.
 *
 * Inserted users get auth_id: null (the same "pending" state the Add Employee flow leaves new
 * rows in) — no password, no real Supabase Auth account yet. Run
 * `npx tsx scripts/provisionAuthUsers.ts` immediately after this to sweep them and print a
 * one-time password-recovery link for each, exactly like it does for a real newly-added
 * employee.
 *
 * Run: npx tsx scripts/seedStagingData.ts
 *   (with SUPABASE_URL/VITE_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY + STAGING_SEED_CONFIRM set
 *   in the environment — see the chat message for the exact one-off export commands.)
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const CONFIRM = process.env.STAGING_SEED_CONFIRM;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL (or VITE_SUPABASE_URL) and/or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

if (CONFIRM !== 'yes-staging-only') {
  console.error(
    'Refusing to run: set STAGING_SEED_CONFIRM=yes-staging-only in the environment first.\n' +
      'This is a deliberate extra step so this script can never fire by accident against the ' +
      'wrong project — double-check SUPABASE_URL above points at your STAGING project, not ' +
      'production, before setting it.'
  );
  process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const shortId = (prefix: string) =>
  `${prefix}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;

async function main() {
  const { count, error: countErr } = await supabaseAdmin
    .from('users')
    .select('*', { count: 'exact', head: true });
  if (countErr) {
    console.error('Unable to check public.users:', countErr.message);
    process.exit(1);
  }
  if (count && count > 0) {
    console.error(
      `public.users already has ${count} row(s) — refusing to run. This script only seeds a ` +
        'brand-new, empty staging database. Add more fixtures by hand (or through the app once ' +
        'a seeded user can log in) instead of re-running this.'
    );
    process.exit(1);
  }

  const now = new Date().toISOString();

  const executive = { id: shortId('usr'), name: 'Staging Executive', email: 'exec@staging.kesraa.test', role: 'executive', team: 'Executive', auth_id: null, created_at: now };
  const amAgent = { id: shortId('usr'), name: 'Staging AM Agent', email: 'am.agent@staging.kesraa.test', role: 'am_agent', team: 'Account Managers', auth_id: null, created_at: now };
  const graphicDesigner = { id: shortId('usr'), name: 'Staging Graphic Designer', email: 'designer@staging.kesraa.test', role: 'graphic_designer', team: 'Creative & Design', auth_id: null, created_at: now };
  const seoAgent = { id: shortId('usr'), name: 'Staging SEO Agent', email: 'seo.agent@staging.kesraa.test', role: 'seo_agent', team: 'SEO', auth_id: null, created_at: now };

  const { error: usersErr } = await supabaseAdmin
    .from('users')
    .insert([executive, amAgent, graphicDesigner, seoAgent]);
  if (usersErr) {
    console.error('Failed inserting users:', usersErr.message);
    process.exit(1);
  }
  console.log(`✓ Users created: ${[executive, amAgent, graphicDesigner, seoAgent].map((u) => `${u.name} (${u.role})`).join(', ')}`);

  const client = {
    id: shortId('cl'),
    name: 'Staging Test Client',
    sector: 'E-Commerce',
    industry: 'Retail (staging fixture)',
    services: ['seo'],
    other_services: ['graphic_design'],
    status: 'onboarding',
    am_agent_id: amAgent.id,
    contract_value: 2500,
    start_date: now.slice(0, 10),
    created_at: now,
  };
  const { error: clientErr } = await supabaseAdmin.from('clients').insert([client]);
  if (clientErr) {
    console.error('Failed inserting client:', clientErr.message);
    process.exit(1);
  }
  console.log(`✓ Client created: ${client.name} (${client.id})`);

  const assignment = {
    id: shortId('asg'),
    client_id: client.id,
    service_type: 'seo',
    team_lead_id: executive.id,
    agent_id: seoAgent.id,
    assigned_at: now,
  };
  const { error: asgErr } = await supabaseAdmin.from('assignments').insert([assignment]);
  if (asgErr) {
    console.error('Failed inserting assignment:', asgErr.message);
    process.exit(1);
  }
  console.log('✓ Assignment created (SEO agent ↔ client)');

  const dueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const task = {
    id: shortId('tsk'),
    client_id: client.id,
    title: 'Staging fixture task — keyword research',
    description: 'Synthetic staging fixture task, safe to edit/delete freely.',
    status: 'todo',
    priority: 'medium',
    due_date: dueDate,
    team: 'SEO',
    created_by: amAgent.id,
    assigned_to: seoAgent.id,
    created_at: now,
  };
  const { error: taskErr } = await supabaseAdmin.from('tasks').insert([task]);
  if (taskErr) {
    console.error('Failed inserting task:', taskErr.message);
    process.exit(1);
  }
  const { error: taskAssigneeErr } = await supabaseAdmin
    .from('task_assignees')
    .insert([{ task_id: task.id, user_id: seoAgent.id }]);
  if (taskAssigneeErr) {
    console.error('Failed inserting task_assignees:', taskAssigneeErr.message);
    process.exit(1);
  }
  console.log(`✓ Task created: ${task.title} (${task.id})`);

  const brief = {
    id: shortId('brf'),
    client_id: client.id,
    service_type: 'seo',
    version: 1,
    fields: {},
    custom_field_defs: [],
    submitted_by: amAgent.id,
    created_at: now,
  };
  const { error: briefErr } = await supabaseAdmin.from('briefs').insert([brief]);
  if (briefErr) {
    console.error('Failed inserting brief:', briefErr.message);
    process.exit(1);
  }
  console.log(`✓ Brief created: v1 seo brief (${brief.id})`);

  console.log(
    '\nDone. Next step: run `npx tsx scripts/provisionAuthUsers.ts` (same env vars) to create ' +
      'real Supabase Auth logins + one-time password-recovery links for the 4 seeded users above.'
  );
}

main();
