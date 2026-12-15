import { describe, expect, it } from 'vitest';
import { AGENCY_ROLES, isModuleAllowed, AppModuleId } from './roles';

// 2026-12-15 (owner-requested access-control extension of the earlier CPU-load role-gating work):
// App.tsx's loadData() gates a handful of tables (daily_logs, extra_notes, capacity_logs,
// task_types, platforms, client_portal_users, daily_log_attachments) behind combinations of
// isModuleAllowed() checks (via its own shouldLoadModule() wrapper), on the premise that "a role
// with none of these modules never renders a screen that reads this table, so don't fetch it for
// that role at all" — not just a performance optimization this time, but the owner's explicit
// access-control requirement: a role should only ever fetch what it's actually permitted to see.
//
// shouldLoadModule() itself isn't unit-testable in isolation (it's a closure inside the App
// component, reading authenticatedUser/customRolesLoaded from component state) — but every one of
// its gates reduces, for a built-in role, to isModuleAllowed(role, moduleId) over AGENCY_ROLES'
// static allowedModules table. That's the real fact a wrong gate would get wrong, and it's fully
// testable here without mounting the component. These tests assert the EXACT role-exclusion set
// a code-reading audit found for each gate (src/App.tsx, search 'shouldLoadDailyActivityModule' /
// 'shouldLoadCapacityLogsModule' / 'shouldLoadClientPortalUsersModule' /
// 'shouldLoadDailyLogAttachmentsModule' / 'shouldLoadTasksModule') — catching either direction of
// mistake: a role that should be excluded but isn't (wasted fetch, not a correctness bug) is far
// safer than a role that should be included but got excluded (silent data loss for a role that
// actually needs it) — the second case is what every "roles that need it" assertion below guards.
//
// 2026-12-15 follow-up: 'executive' is exempted from every one of these gates, 100%, directly
// inside shouldLoadModule() (not via AGENCY_ROLES.executive's allowedModules, which stays
// unchanged — this bypass is scoped to data loading only, not Executive's visible navigation). The
// one test below that would otherwise exclude executive (daily_log_attachments) is split into two:
// the raw isModuleAllowed() fact, and the real runtime behavior with the bypass applied.
const allBuiltInRoles = Object.keys(AGENCY_ROLES) as (keyof typeof AGENCY_ROLES)[];

function rolesWhereAnyModuleAllowed(modules: AppModuleId[]): string[] {
  return allBuiltInRoles.filter((role) => modules.some((m) => isModuleAllowed(role, m))).sort();
}

function rolesWhereNoneAllowed(modules: AppModuleId[]): string[] {
  return allBuiltInRoles.filter((role) => !modules.some((m) => isModuleAllowed(role, m))).sort();
}

// 2026-12-15 (owner-explicit follow-up decision): shouldLoadModule() itself special-cases
// 'executive' to bypass every one of these gates, 100%, regardless of what isModuleAllowed() says
// — deliberately NOT by adding modules to AGENCY_ROLES.executive (that would also change
// Executive's visible sidebar/navigation, which the owner did not ask for), but as a dedicated
// override inside shouldLoadModule() alone, scoped to background data loading only. This helper
// models that exact real behavior (isModuleAllowed() OR role === 'executive') so the test below
// asserts the true runtime exclusion set, not just the raw isModuleAllowed() fact.
function rolesWhereNoneAllowedExceptExecutiveBypass(modules: AppModuleId[]): string[] {
  return rolesWhereNoneAllowed(modules).filter((role) => role !== 'executive');
}

describe('loadData() role-gating facts (src/App.tsx shouldLoad*Module flags)', () => {
  it('shouldLoadDailyActivityModule (daily_logs): excludes only sales', () => {
    const modules: AppModuleId[] = [
      'my_work',
      'daily_operations',
      'capacity',
      'client_overview',
      'reports',
      'campaigns',
      'service_briefs',
    ];
    expect(rolesWhereNoneAllowed(modules)).toEqual(['sales']);
  });

  it('shouldLoadExtraNotesModule (extra_notes): isModuleAllowed() alone would exclude executive, sales, head_of_sales', () => {
    // 2026-12-15 correction: the owner asked why head_of_sales would see extra_notes. Direct grep
    // of every component extraNotes reaches found it's genuinely rendered in exactly two places —
    // MyWorkHub.tsx ('my_work') and DailyOperationsModule.tsx ('daily_operations') — everywhere
    // else (including ClientDashboard, reachable from 'client_overview') it's forwarded but never
    // read. So unlike daily_logs, head_of_sales (client_overview-only) is correctly excluded here.
    // 'executive' also lacks both modules per AGENCY_ROLES, same as for daily_log_attachments
    // above — the next test confirms the bypass still covers it at runtime.
    expect(rolesWhereNoneAllowed(['my_work', 'daily_operations'])).toEqual(['executive', 'head_of_sales', 'sales']);
  });

  it("shouldLoadModule()'s real runtime behavior for extra_notes: the executive bypass means only sales/head_of_sales are actually excluded", () => {
    expect(rolesWhereNoneAllowedExceptExecutiveBypass(['my_work', 'daily_operations'])).toEqual([
      'head_of_sales',
      'sales',
    ]);
  });

  it('shouldLoadCapacityLogsModule (capacity_logs): excludes exactly sales and head_of_sales', () => {
    const modules: AppModuleId[] = ['my_work', 'capacity'];
    expect(rolesWhereNoneAllowed(modules)).toEqual(['head_of_sales', 'sales']);
  });

  it("shouldLoadClientPortalUsersModule (client_portal_users): excludes only head_of_sales", () => {
    expect(rolesWhereNoneAllowed(['onboarding'])).toEqual(['head_of_sales']);
  });

  it('shouldLoadDailyLogAttachmentsModule (daily_log_attachments): isModuleAllowed() alone would exclude executive, sales, head_of_sales', () => {
    // Raw fact: 'executive' doesn't carry 'my_work' in AGENCY_ROLES, so isModuleAllowed() alone
    // would exclude it here too — this is exactly the gap the owner flagged and the executive
    // bypass below exists to close.
    expect(rolesWhereNoneAllowed(['my_work'])).toEqual(['executive', 'head_of_sales', 'sales']);
  });

  it("shouldLoadModule()'s real runtime behavior for daily_log_attachments: the executive bypass means only sales/head_of_sales are actually excluded", () => {
    expect(rolesWhereNoneAllowedExceptExecutiveBypass(['my_work'])).toEqual(['head_of_sales', 'sales']);
  });

  it("shouldLoadTasksModule (reused for task_types/platforms): excludes exactly sales and head_of_sales", () => {
    const modules: AppModuleId[] = ['tasks', 'inhouse'];
    expect(rolesWhereNoneAllowed(modules)).toEqual(['head_of_sales', 'sales']);
  });

  it('every built-in role needs at least one table from the always-unconditional group (onboarding ∪ client_overview covers everyone)', () => {
    // Sanity check for the audit's "not worth gating" conclusion for clients/users/reports/
    // campaigns/client_contracts/platform_connections/client_portal_users(already gated above
    // for its own narrower reason)/meetings/briefs/brief_field_schemas/assignments/
    // social_insights/seo_insights/client_comparisons: if this ever stopped being true (a role
    // added with neither module), those tables would be worth auditing for gating too.
    expect(rolesWhereAnyModuleAllowed(['onboarding', 'client_overview'])).toEqual(allBuiltInRoles.slice().sort());
  });
});
