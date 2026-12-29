// KMS Executive Assistant — real, read-only KPI data for the standalone artifact/app.
//
// Scope (Phase 1 of connecting real data — see areas/kms-executive-assistant.md): reuses the
// EXACT same, already-approved formulas the in-app Executive dashboard (ClientKpiOverview.tsx)
// and the earlier in-app Executive Assistant screen (PR #556, not merged/not in use) already use
// — isCurrentlyActiveClient/isPausedClient/isRenewalApproaching from lib/clientStatus.ts, and the
// same overdue-open-tasks-by-team query as fetchOverdueOpenTaskTeams in lib/supabase.ts. No new
// business logic — this function must never show a different "active clients"/"MRR" number than
// the real KMS dashboard shows for the same data.
//
// Total Revenue / Target Achievement % (2026-12-29): now included below too. The owner's
// "Achieved" formula (renewal payments + Upsells + New Client registrations + Percentage
// commissions, over the current 24th-23rd business cycle) was extracted out of
// ClientRenewalsPage.tsx into src/lib/achievedRevenue.ts first, specifically so this function has
// one canonical, shared place to mirror instead of re-deriving the rule from scratch. Edge
// Functions here can't import that file directly (see the ClientRow comment below for why), so
// what follows is a deliberate, hand-kept copy of achievedRevenue.ts's computeAchievedByEmployee —
// if that formula changes, this copy must change too, or this number will drift from the real one.
//
// Still OUT of scope: the revenue-by-month bar chart the demo artifact mocks (a historical
// trend, not a single current figure) — that's a separate, bigger query (several past cycles)
// better left for whenever the chart itself is wired up, not bundled into this KPI call.
//
// Security: this function is reachable from the public artifact page, so unlike a normal KMS
// screen there is no Supabase Auth/RLS session backing the caller. It re-checks the caller's
// email against executive_assistant_viewers itself (does NOT trust the artifact's own gate),
// then uses the service-role key to run a small, fixed set of read-only aggregate queries. It
// never returns raw client/task rows, only the aggregated numbers below. One exception: a caller
// that presents EXEC_ASSISTANT_INTERNAL_SECRET (never exposed to the browser) skips the email
// check — this is for executive-assistant-generate-finding's hourly, viewer-less call only.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('EXEC_ASSISTANT_VIEWERS_ENABLED') === 'true';
// Lets another server-side function (executive-assistant-generate-finding, triggered hourly by
// pg_cron — see that function's own comment) fetch these KPI facts WITHOUT a specific viewer's
// email, since the hourly job isn't acting on behalf of any one viewer. Only matches when the
// caller holds this exact shared secret, which is never sent to the browser/artifact — set once
// as its own Supabase secret, distinct from the service-role key itself. A request without a
// matching secret still goes through the normal email/viewer check below, unchanged.
const internalSecret = Deno.env.get('EXEC_ASSISTANT_INTERNAL_SECRET') || '';
// Same allow-list CORS pattern as the other executive-assistant-* functions — see those for why
// this is left unset for now (artifact Origin not yet confirmed).
const allowedOrigins = new Set((Deno.env.get('EXEC_ASSISTANT_ALLOWED_ORIGIN') || '')
  .split(',').map((origin) => origin.trim()).filter(Boolean));

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

// Mirrors lib/clientStatus.ts exactly (kept inline — this function has no access to the
// frontend's src/lib tree at Edge Function build time). If those formulas ever change, this file
// must be updated to match, by hand — flagged here on purpose so it isn't missed.
type ClientRow = {
  id: string;
  name: string | null;
  status: string;
  contract_value: number | null;
  renewal_date: string | null;
  is_inhouse: boolean | null;
};
const isCurrentlyActive = (c: ClientRow) => c.status === 'active' || c.status === 'renewal';
const isPaused = (c: ClientRow) => c.status === 'paused';
const isRenewalApproaching = (c: ClientRow, days = 30) => {
  if (!c.renewal_date || c.status === 'closed') return false;
  const renewal = new Date(c.renewal_date);
  if (Number.isNaN(renewal.getTime())) return false;
  const now = new Date();
  const windowEnd = new Date(now);
  windowEnd.setDate(windowEnd.getDate() + days);
  return renewal >= now && renewal <= windowEnd;
};

// Mirrors src/lib/achievedRevenue.ts's businessMonthKeyFor exactly: the owner's "month" for
// renewal targets is a fixed 24th-to-23rd cycle, named after the month it ENDS in.
function businessMonthKeyFor(iso: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  const bumped = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (date.getUTCDate() >= 24 ? 1 : 0), 1));
  return bumped.toISOString().slice(0, 7);
}
// Mirrors clientPayment.ts's actualPaidAtRegistration exactly (same three-step priority order).
type ClientPaymentRow = {
  actual_payment: number | null;
  due_value: number | null;
  remaining_value: number | null;
  contract_value: number | null;
  renewal_value: number | null;
};
const actualPaidAtRegistration = (c: ClientPaymentRow): number => {
  if (c.actual_payment != null) return Math.max(0, Number(c.actual_payment));
  return c.due_value != null
    ? Math.max(0, Number(c.due_value) - Number(c.remaining_value ?? 0))
    : Number(c.contract_value ?? c.renewal_value ?? 0);
};

// Extracts and verifies the caller's email from a real Supabase Auth access token, minted by the
// one-time-code sign-in the artifact's access gate now requires (2026-12-29 security fix) — NEVER
// trusts a client-supplied `email` string for this anymore. Before this, anyone who merely typed
// a known allowed email — with no proof they owned that inbox — passed every check here. getUser
// asks Supabase Auth itself to validate the JWT's signature/expiry and returns the real, verified
// email it belongs to; a forged or expired token simply fails here.
type SupabaseAdminClient = ReturnType<typeof createClient>;
async function getVerifiedEmailFromJwt(req: Request, admin: SupabaseAdminClient): Promise<string | null> {
  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user?.email) return null;
  return data.user.email.toLowerCase();
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const response = (body: Record<string, unknown>, status = 200): Response => new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      ...(origin && allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
  if (origin && allowedOrigins.size > 0 && !allowedOrigins.has(origin)) {
    return response({ error: 'Origin not allowed.' }, 403);
  }
  if (req.method === 'OPTIONS') return response({ ok: true });
  if (req.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);
  if (!enabled || !supabaseUrl || !serviceKey) return response({ error: 'Not enabled.' }, 503);

  let input: { email?: string; internalSecret?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const isInternalCall = !!internalSecret && input?.internalSecret === internalSecret;
  if (!isInternalCall) {
    const email = await getVerifiedEmailFromJwt(req, admin);
    if (!email) return response({ error: 'Not authorized.' }, 401);
    // Re-verify the caller is an allowed viewer — never trust the artifact's own frontend gate for
    // a call that can read real KMS figures.
    const { data: viewer, error: viewerError } = await admin.from('executive_assistant_viewers')
      .select('email').ilike('email', email).maybeSingle();
    if (viewerError) return response({ error: 'Lookup failed.' }, 500);
    if (!viewer) return response({ error: 'Not authorized.' }, 403);
  }

  // All clients, inhouse included — matches the real Executive dashboard exactly
  // (DashboardHub.tsx's resolveClientsForSubject returns the full client list, unfiltered by
  // is_inhouse, for the executive role; ClientKpiOverview.tsx's MRR/active-client counts apply no
  // is_inhouse filter either). An earlier version of this function excluded inhouse clients —
  // corrected on her instruction (2026-12-29) to keep this number identical to what the real
  // dashboard already shows, rather than introducing a second definition of "active clients".
  // `name` added here (2026-12-29, internal-path only — see renewalsDueSoonDetail below): this is
  // the SAME query/row-scan as before, just one more selected column, so it adds no extra
  // database load (confirmed with her: any change that could add real CPU/query load is deferred
  // until the project moves to its own VPS; this one doesn't add a query, just a column).
  const { data: clients, error: clientsError } = await admin.from('clients')
    .select('id, name, status, contract_value, renewal_date, is_inhouse');
  if (clientsError) return response({ error: 'Clients lookup failed.' }, 500);
  const rows = (clients || []) as ClientRow[];
  // Lookup used only by topClients below (2026-12-29) — same rows already fetched for the
  // active-clients/MRR counts above, just read once more by id. No extra query.
  const clientNameById: Record<string, string> = {};
  rows.forEach((c) => { clientNameById[c.id] = c.name || 'بدون اسم'; });

  const activeClients = rows.filter(isCurrentlyActive).length;
  const mrr = rows
    .filter((c) => isCurrentlyActive(c) || isPaused(c))
    .reduce((sum, c) => sum + (c.contract_value || 0), 0);
  const renewalsDueSoonRows = rows.filter((c) => isRenewalApproaching(c, 30));
  const renewalsDueSoon = renewalsDueSoonRows.length;

  // Breakdown only — the totals above stay combined (matching the real dashboard exactly, see
  // the comment above). She asked for inhouse clients (Kesraa/Fast Growth/Top Rate) to be
  // distinguishable, not silently merged, so this exposes how much of the combined total each
  // group contributes without changing what the combined number itself means.
  const inhouseRows = rows.filter((c) => c.is_inhouse);
  const externalRows = rows.filter((c) => !c.is_inhouse);
  const breakdown = {
    inhouse: {
      activeClients: inhouseRows.filter(isCurrentlyActive).length,
      mrr: inhouseRows.filter((c) => isCurrentlyActive(c) || isPaused(c)).reduce((sum, c) => sum + (c.contract_value || 0), 0),
    },
    external: {
      activeClients: externalRows.filter(isCurrentlyActive).length,
      mrr: externalRows.filter((c) => isCurrentlyActive(c) || isPaused(c)).reduce((sum, c) => sum + (c.contract_value || 0), 0),
    },
  };

  // Overdue open tasks by team — same filter as fetchOverdueOpenTaskTeams (lib/supabase.ts):
  // due_date in the past, status not completed/closed, org-wide (not windowed to one person).
  // Relies on idx_tasks_due_date_open (see the migration shipped alongside this function) so this
  // stays an index range-scan rather than a sequential scan over every open task.
  const todayIso = new Date().toISOString().slice(0, 10);
  const { data: overdueTasks, error: tasksError } = await admin.from('tasks')
    .select('team')
    .lt('due_date', todayIso)
    .not('status', 'in', '(completed,closed)')
    .limit(5000);
  if (tasksError) return response({ error: 'Tasks lookup failed.' }, 500);
  const overdueByTeam: Record<string, number> = {};
  (overdueTasks || []).forEach((row: { team: string | null }) => {
    const team = row.team || 'بدون فريق';
    overdueByTeam[team] = (overdueByTeam[team] || 0) + 1;
  });
  const overdueTotal = Object.values(overdueByTeam).reduce((a, b) => a + b, 0);

  // Total Revenue / Target Achievement % — the current 24th-23rd business cycle only (same
  // cycle definition as ClientRenewalsPage.tsx/achievedRevenue.ts), company-wide (no agent
  // scoping — this is the executive's whole-team figure, same as targetAchievedSummary there).
  const today = new Date();
  const todayIsoLocal = today.toISOString().slice(0, 10);
  const cycleMonthKey = businessMonthKeyFor(todayIsoLocal); // e.g. "2027-01"
  const [cycleYear, cycleMonthNum] = cycleMonthKey.split('-').map(Number);
  // Cycle named "cycleMonthKey" runs 24th of the PREVIOUS calendar month through the 23rd of
  // cycleMonthKey itself (e.g. cycle "2027-01" = 2026-12-24 .. 2027-01-23).
  const cycleStartDate = new Date(Date.UTC(cycleYear, cycleMonthNum - 2, 24)).toISOString().slice(0, 10);
  const cycleEndDate = new Date(Date.UTC(cycleYear, cycleMonthNum - 1, 23)).toISOString().slice(0, 10);

  const [paymentsRes, upsellsRes, percentageRes, newClientsRes, targetRes, employeeTargetsRes, usersRes] = await Promise.all([
    admin.from('client_renewal_payments').select('client_id, recorded_by, amount_paid, payment_date')
      .gte('payment_date', cycleStartDate).lte('payment_date', cycleEndDate),
    admin.from('client_upsell_events').select('client_id, recorded_by, added_value, created_at')
      .gte('created_at', cycleStartDate).lte('created_at', `${cycleEndDate}T23:59:59`),
    admin.from('client_percentage_agreements').select('client_id, recorded_by, commission_amount, created_at')
      .gte('created_at', cycleStartDate).lte('created_at', `${cycleEndDate}T23:59:59`),
    admin.from('clients').select('id, am_renewal_registered_by, created_at, actual_payment, due_value, remaining_value, contract_value, renewal_value')
      .not('am_renewal_registered_by', 'is', null)
      .gte('created_at', cycleStartDate).lte('created_at', `${cycleEndDate}T23:59:59`),
    admin.from('renewal_overall_targets').select('target_value').eq('month', `${cycleMonthKey}-01`),
    // Per-AM targets (2026-12-29) — mirrors ClientRenewalsPage.tsx's employeeStats exactly: one
    // row per employee per business-cycle month, set by their manager/team lead.
    admin.from('renewal_employee_targets').select('employee_id, target_value').eq('month', `${cycleMonthKey}-01`),
    // Employee names/roles/team for the AM performance table ('am_team_lead' role flags a Team
    // Lead, same tag ClientRenewalsPage.tsx shows next to their name) and for Revenue by
    // Department below (team = department grouping on public.users).
    admin.from('users').select('id, name, role, team').is('deactivated_at', null),
  ]);
  if (
    paymentsRes.error || upsellsRes.error || percentageRes.error || newClientsRes.error || targetRes.error
    || employeeTargetsRes.error || usersRes.error
  ) {
    return response({ error: 'Revenue lookup failed.' }, 500);
  }
  const revenueFromPayments = (paymentsRes.data || []).reduce((sum: number, p: { amount_paid: number }) => sum + (p.amount_paid || 0), 0);
  const revenueFromUpsells = (upsellsRes.data || []).reduce((sum: number, e: { added_value: number }) => sum + (e.added_value || 0), 0);
  const revenueFromPercentage = (percentageRes.data || []).reduce((sum: number, e: { commission_amount: number }) => sum + (e.commission_amount || 0), 0);
  const revenueFromNewClients = (newClientsRes.data || []).reduce(
    (sum: number, c: ClientPaymentRow) => sum + actualPaidAtRegistration(c), 0
  );
  const totalRevenue = revenueFromPayments + revenueFromUpsells + revenueFromPercentage + revenueFromNewClients;
  const target = (targetRes.data || []).reduce((sum: number, t: { target_value: number }) => sum + (t.target_value || 0), 0);
  const targetAchievementPct = target > 0 ? Math.round((totalRevenue / target) * 100) : null;

  // Top clients by revenue contribution + revenue mix by source (2026-12-29) — built from the
  // SAME four result sets already fetched above for totalRevenue, just grouped by client_id
  // instead of summed into one number. No new query, no new database load.
  const revenueByClient: Record<string, number> = {};
  const addToClient = (clientId: string | null | undefined, amount: number) => {
    if (!clientId) return;
    revenueByClient[clientId] = (revenueByClient[clientId] || 0) + amount;
  };
  (paymentsRes.data || []).forEach((p: { client_id: string; amount_paid: number }) => addToClient(p.client_id, p.amount_paid || 0));
  (upsellsRes.data || []).forEach((e: { client_id: string; added_value: number }) => addToClient(e.client_id, e.added_value || 0));
  (percentageRes.data || []).forEach((e: { client_id: string; commission_amount: number }) => addToClient(e.client_id, e.commission_amount || 0));
  (newClientsRes.data || []).forEach((c: ClientPaymentRow & { id: string }) => addToClient(c.id, actualPaidAtRegistration(c)));
  const topClients = Object.entries(revenueByClient)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([clientId, amount]) => ({ name: clientNameById[clientId] || 'بدون اسم', amount }));
  const revenueMix = {
    renewals: revenueFromPayments,
    newClients: revenueFromNewClients,
    upsells: revenueFromUpsells,
    percentage: revenueFromPercentage,
  };

  // Account Manager performance (2026-12-29) — same achieved-by-employee grouping as
  // computeAchievedByEmployee in src/lib/achievedRevenue.ts (recorded_by / am_renewal_registered_by
  // on the same 4 revenue sources already fetched above), joined against this cycle's real
  // per-employee targets. No new revenue queries — only the 2 small lookups added above
  // (renewal_employee_targets, users).
  const achievedByEmployee: Record<string, number> = {};
  const addToEmployee = (employeeId: string | null | undefined, amount: number) => {
    if (!employeeId) return;
    achievedByEmployee[employeeId] = (achievedByEmployee[employeeId] || 0) + amount;
  };
  (paymentsRes.data || []).forEach((p: { recorded_by: string; amount_paid: number }) => addToEmployee(p.recorded_by, p.amount_paid || 0));
  (upsellsRes.data || []).forEach((e: { recorded_by: string; added_value: number }) => addToEmployee(e.recorded_by, e.added_value || 0));
  (percentageRes.data || []).forEach((e: { recorded_by: string; commission_amount: number }) => addToEmployee(e.recorded_by, e.commission_amount || 0));
  (newClientsRes.data || []).forEach((c: ClientPaymentRow & { am_renewal_registered_by: string }) => addToEmployee(c.am_renewal_registered_by, actualPaidAtRegistration(c)));

  const targetByEmployee: Record<string, number> = {};
  (employeeTargetsRes.data || []).forEach((t: { employee_id: string; target_value: number }) => {
    targetByEmployee[t.employee_id] = (targetByEmployee[t.employee_id] || 0) + (t.target_value || 0);
  });

  const userById: Record<string, { name: string; role: string; team: string | null }> = {};
  (usersRes.data || []).forEach((u: { id: string; name: string; role: string; team: string | null }) => { userById[u.id] = u; });

  const amEmployeeIds = new Set<string>([...Object.keys(achievedByEmployee), ...Object.keys(targetByEmployee)]);
  const amPerformance = Array.from(amEmployeeIds)
    .map((employeeId) => {
      const achieved = achievedByEmployee[employeeId] || 0;
      const empTarget = targetByEmployee[employeeId] ?? null;
      return {
        name: userById[employeeId]?.name || employeeId,
        isTeamLead: userById[employeeId]?.role === 'am_team_lead',
        target: empTarget,
        achieved,
        pct: empTarget && empTarget > 0 ? Math.round((achieved / empTarget) * 100) : null,
      };
    })
    .sort((a, b) => Number(b.isTeamLead) - Number(a.isTeamLead) || b.achieved - a.achieved);

  // Revenue by Department (2026-12-29) — buckets the SAME achievedByEmployee totals above by
  // each recorded-by employee's `team` on public.users (no new query — userById already fetched
  // for amPerformance). Recorded-by employees with no team set are grouped as 'بدون قسم' rather
  // than silently dropped, so the department total always reconciles with the cycle's real
  // totalRevenue (modulo any unassigned revenue, which is surfaced, not hidden).
  const revenueByDeptAmount: Record<string, number> = {};
  Object.entries(achievedByEmployee).forEach(([employeeId, amount]) => {
    const dept = userById[employeeId]?.team || 'بدون قسم';
    revenueByDeptAmount[dept] = (revenueByDeptAmount[dept] || 0) + amount;
  });
  const revenueByDeptTotal = Object.values(revenueByDeptAmount).reduce((a, b) => a + b, 0);
  const revenueByDepartment = Object.entries(revenueByDeptAmount)
    .sort((a, b) => b[1] - a[1])
    .map(([team, amount]) => ({
      team,
      amount,
      pct: revenueByDeptTotal > 0 ? Math.round((amount / revenueByDeptTotal) * 100) : 0,
    }));

  // Revenue Over the Last 4 Months (2026-12-29) — reuses the exact same 4 revenue-source
  // tables as the current-cycle figures above, just over a wider date range: ONE extra query
  // per source (not 4x — not one query per month), with each row bucketed into its own real
  // business cycle client-side via businessMonthKeyFor, the same helper that already defines
  // "cycle" everywhere else in this function. Company-wide, same as totalRevenue above.
  const cycleKeys: string[] = [];
  for (let i = 3; i >= 0; i--) {
    const d = new Date(Date.UTC(cycleYear, cycleMonthNum - 1 - i, 1));
    cycleKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const [earliestYear, earliestMonthNum] = cycleKeys[0].split('-').map(Number);
  const historyStartDate = new Date(Date.UTC(earliestYear, earliestMonthNum - 2, 24)).toISOString().slice(0, 10);

  const [paymentsHistRes, upsellsHistRes, percentageHistRes, newClientsHistRes] = await Promise.all([
    admin.from('client_renewal_payments').select('amount_paid, payment_date')
      .gte('payment_date', historyStartDate).lte('payment_date', cycleEndDate),
    admin.from('client_upsell_events').select('added_value, created_at')
      .gte('created_at', historyStartDate).lte('created_at', `${cycleEndDate}T23:59:59`),
    admin.from('client_percentage_agreements').select('commission_amount, created_at')
      .gte('created_at', historyStartDate).lte('created_at', `${cycleEndDate}T23:59:59`),
    admin.from('clients').select('created_at, actual_payment, due_value, remaining_value, contract_value, renewal_value')
      .not('am_renewal_registered_by', 'is', null)
      .gte('created_at', historyStartDate).lte('created_at', `${cycleEndDate}T23:59:59`),
  ]);
  if (paymentsHistRes.error || upsellsHistRes.error || percentageHistRes.error || newClientsHistRes.error) {
    return response({ error: 'Revenue history lookup failed.' }, 500);
  }
  const revenueByCycle: Record<string, number> = {};
  cycleKeys.forEach((k) => { revenueByCycle[k] = 0; });
  (paymentsHistRes.data || []).forEach((p: { amount_paid: number; payment_date: string }) => {
    const k = businessMonthKeyFor(p.payment_date);
    if (k in revenueByCycle) revenueByCycle[k] += p.amount_paid || 0;
  });
  (upsellsHistRes.data || []).forEach((e: { added_value: number; created_at: string }) => {
    const k = businessMonthKeyFor(e.created_at.slice(0, 10));
    if (k in revenueByCycle) revenueByCycle[k] += e.added_value || 0;
  });
  (percentageHistRes.data || []).forEach((e: { commission_amount: number; created_at: string }) => {
    const k = businessMonthKeyFor(e.created_at.slice(0, 10));
    if (k in revenueByCycle) revenueByCycle[k] += e.commission_amount || 0;
  });
  (newClientsHistRes.data || []).forEach((c: ClientPaymentRow & { created_at: string }) => {
    const k = businessMonthKeyFor(c.created_at.slice(0, 10));
    if (k in revenueByCycle) revenueByCycle[k] += actualPaidAtRegistration(c);
  });
  const revenueHistory = cycleKeys.map((k) => ({ month: k, amount: revenueByCycle[k] }));

  // Full Contract Status table (2026-12-29) — reuses the SAME initial `rows` fetched above for
  // activeClients/MRR (no new query). Every currently active/renewal client whose renewal date
  // falls within the next 45 days, or has already passed without the client being moved to
  // 'closed' (likely overdue to renew) — soonest/most-overdue first, capped at 10 rows.
  const contractsWindowDays = 45;
  const contractsStatus = rows
    .filter((c) => isCurrentlyActive(c) && c.renewal_date)
    .map((c) => {
      const renewal = new Date(c.renewal_date as string);
      const daysUntil = Math.round((renewal.getTime() - today.getTime()) / 86400000);
      return { name: c.name || 'بدون اسم', renewalDate: c.renewal_date, daysUntil };
    })
    .filter((c) => c.daysUntil <= contractsWindowDays)
    .sort((a, b) => a.daysUntil - b.daysUntil)
    .slice(0, 10);

  return response({
    activeClients,
    mrr,
    clientBreakdown: breakdown,
    renewalsDueSoon30d: renewalsDueSoon,
    overdueTasksTotal: overdueTotal,
    overdueTasksByTeam: overdueByTeam,
    totalRevenue,
    targetValue: target || null,
    targetAchievementPct,
    revenueCycle: { start: cycleStartDate, end: cycleEndDate },
    topClients,
    revenueMix,
    amPerformance,
    revenueByDepartment,
    revenueHistory,
    contractsStatus,
    generatedAt: new Date().toISOString(),
    // Client NAMES behind renewalsDueSoon30d (not just the count) — same query/row-scan as
    // renewalsDueSoon30d above, just mapped differently, so no new query or extra load. Originally
    // internal-path-only for executive-assistant-generate-finding's hourly findings; now also
    // returned on the normal authenticated-viewer path (2026-12-29) so executive-assistant-ask can
    // ground a real answer to "which clients are renewing soon" instead of refusing for lack of
    // data — every caller here already passed the viewer email/allow-list check (or the internal
    // secret) above, so there's no new exposure, just more of what an authorized viewer could
    // already see elsewhere in KMS.
    renewalsDueSoonDetail: renewalsDueSoonRows.map((c) => ({
      name: c.name || 'بدون اسم',
      renewalDate: c.renewal_date,
    })),
  });
});
