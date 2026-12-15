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
const allBuiltInRoles = Object.keys(AGENCY_ROLES) as (keyof typeof AGENCY_ROLES)[];

function rolesWhereAnyModuleAllowed(modules: AppModuleId[]): string[] {
  return allBuiltInRoles.filter((role) => modules.some((m) => isModuleAllowed(role, m))).sort();
}

function rolesWhereNoneAllowed(modules: AppModuleId[]): string[] {
  return allBuiltInRoles.filter((role) => !modules.some((m) => isModuleAllowed(role, m))).sort();
}

describe('loadData() role-gating facts (src/App.tsx shouldLoad*Module flags)', () => {
  it('shouldLoadDailyActivityModule (daily_logs/extra_notes): excludes only sales', () => {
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

  it('shouldLoadCapacityLogsModule (capacity_logs): excludes exactly sales and head_of_sales', () => {
    const modules: AppModuleId[] = ['my_work', 'capacity'];
    expect(rolesWhereNoneAllowed(modules)).toEqual(['head_of_sales', 'sales']);
  });

  it("shouldLoadClientPortalUsersModule (client_portal_users): excludes only head_of_sales", () => {
    expect(rolesWhereNoneAllowed(['onboarding'])).toEqual(['head_of_sales']);
  });

  it('shouldLoadDailyLogAttachmentsModule (daily_log_attachments): excludes exactly executive, sales, head_of_sales', () => {
    expect(rolesWhereNoneAllowed(['my_work'])).toEqual(['executive', 'head_of_sales', 'sales']);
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
