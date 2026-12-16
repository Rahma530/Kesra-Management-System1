import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerCustomRoleData, resetCustomRoleDataForTesting } from '../data/customRoles';
import { isEligibleReportSubject, isSelectableReportAgent } from './reportAgentEligibility';
import type { DepartmentRecord, CustomRoleRecord, UserRecord } from '../types/database';

// Ported from scripts/checkReportAgentEligibility.ts, as part of the project's testing-strategy
// plan. Covers who can be picked as a Reports-feature subject/agent: active vs. inactive custom
// roles, deactivated/pending employees, built-in report agents vs. leadership targets, the
// shared-Creative-department carve-out, and a team lead's narrower (direct-report-only, no
// cross-team, no peer-team-lead) selection scope versus a global viewer's wider one.

const department = {
  id: 'seo',
  label: 'SEO',
  is_shared_resource: false,
  is_active: true,
  sort_order: 0,
} as DepartmentRecord;

const creativeDepartment = {
  id: 'creative_design',
  label: 'Creative & Design',
  is_shared_resource: true,
  is_active: true,
  sort_order: 1,
} as DepartmentRecord;

const reportRole = {
  id: 'seo_report_specialist',
  english_title: 'SEO Report Specialist',
  portal_title_en: 'SEO Report Specialist',
  portal_slug: 'seo-report-specialist',
  team: 'SEO',
  department_id: department.id,
  default_module: 'reports',
  is_active: true,
} as CustomRoleRecord;

const nonReportRole = {
  ...reportRole,
  id: 'seo_no_reports',
  english_title: 'SEO Without Reports',
  portal_slug: 'seo-no-reports',
  default_module: 'my_work',
} as CustomRoleRecord;

const inactiveReportRole = {
  ...reportRole,
  id: 'seo_retired_reporter',
  portal_slug: 'seo-retired-reporter',
  is_active: false,
} as CustomRoleRecord;

const creativeCustomRole = {
  ...reportRole,
  id: 'ui_designer',
  english_title: 'UI Designer',
  portal_slug: 'ui-designer',
  department_id: creativeDepartment.id,
  default_module: 'my_work',
} as CustomRoleRecord;

const user = (overrides: Partial<UserRecord>): UserRecord =>
  ({
    id: 'target',
    auth_id: 'auth-target',
    name: 'Target',
    email: 'target@example.test',
    role: 'am_agent',
    team: 'Account Management',
    status: 'active',
    deactivated_at: null,
    ...overrides,
  }) as UserRecord;

beforeEach(() => {
  registerCustomRoleData(
    [department, creativeDepartment],
    [reportRole, nonReportRole, inactiveReportRole, creativeCustomRole],
    [
      { role_id: reportRole.id, module_id: 'reports' },
      { role_id: nonReportRole.id, module_id: 'my_work' },
      { role_id: inactiveReportRole.id, module_id: 'reports' },
      { role_id: creativeCustomRole.id, module_id: 'my_work' },
    ],
    [],
    [],
    []
  );
});

afterEach(() => {
  resetCustomRoleDataForTesting();
});

describe('isSelectableReportAgent — global viewer (executive)', () => {
  const executive = user({ id: 'viewer-exec', role: 'executive' });

  it('selects a target with an active custom Reports role', () => {
    expect(isSelectableReportAgent(executive, user({ role: reportRole.id }))).toBe(true);
  });

  it('rejects a custom role without the Reports module', () => {
    expect(isSelectableReportAgent(executive, user({ role: nonReportRole.id }))).toBe(false);
  });

  it('rejects an inactive custom role', () => {
    expect(isSelectableReportAgent(executive, user({ role: inactiveReportRole.id }))).toBe(false);
  });

  it('rejects a deactivated employee', () => {
    expect(
      isSelectableReportAgent(executive, user({ role: reportRole.id, deactivated_at: '2026-01-01T00:00:00Z' }))
    ).toBe(false);
  });

  it('rejects a pending employee (no auth_id yet)', () => {
    expect(isSelectableReportAgent(executive, user({ role: reportRole.id, auth_id: null }))).toBe(false);
  });

  it('selects a built-in report agent', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'am_agent' }))).toBe(true);
  });

  it('selects a graphic designer subject', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'graphic_designer' }))).toBe(true);
  });

  it('selects a video editor subject', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'video_editor' }))).toBe(true);
  });

  it('selects a shared-Creative-department custom-role subject', () => {
    expect(isSelectableReportAgent(executive, user({ role: creativeCustomRole.id }))).toBe(true);
  });

  it('rejects an Executive target', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'executive' }))).toBe(false);
  });

  it('rejects a leadership target', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'head_of_technical' }))).toBe(false);
  });

  it('can select a team-lead target (global viewer is widened)', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'am_team_lead' }))).toBe(true);
  });

  it('can select any team-lead target, not just one team', () => {
    expect(isSelectableReportAgent(executive, user({ role: 'seo_team_lead' }))).toBe(true);
  });
});

describe('isSelectableReportAgent — team lead viewer (narrower scope)', () => {
  const amLead = user({ id: 'viewer-am-lead', role: 'am_team_lead' });

  it('selects a direct report on the same team', () => {
    expect(isSelectableReportAgent(amLead, user({ role: 'am_agent' }))).toBe(true);
  });

  it('rejects a cross-team agent', () => {
    expect(isSelectableReportAgent(amLead, user({ role: 'seo_agent' }))).toBe(false);
  });

  it('is not widened to Creative the way a global viewer is', () => {
    expect(isSelectableReportAgent(amLead, user({ role: 'graphic_designer' }))).toBe(false);
  });

  it('does not infer a custom Reports role as a direct report', () => {
    expect(isSelectableReportAgent(amLead, user({ role: reportRole.id }))).toBe(false);
  });

  it('can self-select', () => {
    expect(isSelectableReportAgent(amLead, { ...amLead })).toBe(true);
  });

  it('cannot select a peer team lead — self-select only, no lateral access', () => {
    expect(isSelectableReportAgent(amLead, user({ id: 'viewer-seo-lead', role: 'seo_team_lead' }))).toBe(false);
  });
});

describe('isEligibleReportSubject', () => {
  it('an ordinary agent is an eligible subject', () => {
    expect(isEligibleReportSubject(user({ role: 'am_agent' }))).toBe(true);
  });

  it('a custom Reports-module role is an eligible subject', () => {
    expect(isEligibleReportSubject(user({ role: reportRole.id }))).toBe(true);
  });

  it('a custom Creative role is an eligible subject even without the Reports module', () => {
    expect(isEligibleReportSubject(user({ role: creativeCustomRole.id }))).toBe(true);
  });

  it('Executive is never an employee-report subject', () => {
    expect(isEligibleReportSubject(user({ role: 'executive' }))).toBe(false);
  });

  it('a built-in team lead is an eligible subject for a global viewer', () => {
    expect(isEligibleReportSubject(user({ role: 'am_team_lead' }))).toBe(true);
  });
});
