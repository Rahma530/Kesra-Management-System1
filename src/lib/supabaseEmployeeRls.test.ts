import { afterEach, describe, expect, it } from 'vitest';
import { getAllowedEmployeeRolesUnderRLS, isEmployeeAccessibleUnderRLS } from './supabase';
import { registerCustomRoleData, resetCustomRoleDataForTesting } from '../data/customRoles';
import type { CustomRoleRecord, DepartmentRecord, UserRecord, UserRole } from '../types/database';

// New tests: isEmployeeAccessibleUnderRLS and getAllowedEmployeeRolesUnderRLS (the JS mirrors of
// the real employee_visible() Postgres RLS policy) had ZERO tests despite sibling functions
// (isClientAccessibleUnderRLS, isCampaignAccessibleUnderRLS, isTaskAccessibleUnderRLS) already
// being fully covered in supabaseRlsAndStorage.test.ts/supabaseRlsInMemory.test.ts — this was the
// one RLS mirror missed. Pure logic, no Supabase/network dependency: registerCustomRoleData/
// resetCustomRoleDataForTesting (src/data/customRoles.ts) are the project's own existing
// test-only seams for the custom-roles cache these two functions read from.

function user(role: UserRole, overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'viewer-1', name: 'Viewer', role, auth_id: 'auth-1', ...overrides } as UserRecord;
}

function employee(role: UserRole, overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: 'target-1', name: 'Target', role, auth_id: 'auth-2', ...overrides } as UserRecord;
}

afterEach(() => {
  resetCustomRoleDataForTesting();
});

describe('isEmployeeAccessibleUnderRLS — built-in roles', () => {
  it('denies access when there is no viewer at all', () => {
    expect(isEmployeeAccessibleUnderRLS(null, employee('am_agent'))).toBe(false);
  });

  it('grants executive and head_of_technical full organization-wide visibility', () => {
    expect(isEmployeeAccessibleUnderRLS(user('executive'), employee('sales'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('head_of_technical'), employee('sales'))).toBe(true);
  });

  it('always lets a viewer see their own record, regardless of role', () => {
    const self = user('sales', { id: 'same-id' });
    expect(isEmployeeAccessibleUnderRLS(self, employee('sales', { id: 'same-id' }))).toBe(true);
  });

  it('shows graphic_designer/video_editor/ui_ux_designer to everyone except sales', () => {
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('graphic_designer'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('video_editor'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('ui_ux_designer'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('sales'), employee('graphic_designer'))).toBe(false);
  });

  it('scopes each team lead to only their own team\'s agents (+ themselves)', () => {
    expect(isEmployeeAccessibleUnderRLS(user('am_team_lead'), employee('am_agent'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('am_team_lead'), employee('media_buying_agent'))).toBe(false);

    expect(isEmployeeAccessibleUnderRLS(user('media_buying_team_lead'), employee('media_buying_agent'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('media_buying_team_lead'), employee('am_agent'))).toBe(false);

    expect(isEmployeeAccessibleUnderRLS(user('social_media_team_lead'), employee('social_media_agent'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('social_media_team_lead'), employee('am_agent'))).toBe(false);
  });

  it('seo_team_lead sees the whole widened SEO cluster (store_manager/content/backlink too)', () => {
    for (const role of ['seo_agent', 'store_manager', 'seo_content_agent', 'seo_backlink_agent', 'seo_team_lead'] as UserRole[]) {
      expect(isEmployeeAccessibleUnderRLS(user('seo_team_lead'), employee(role))).toBe(true);
    }
    expect(isEmployeeAccessibleUnderRLS(user('seo_team_lead'), employee('am_agent'))).toBe(false);
  });

  it('graphic_designer/video_editor/ui_ux_designer viewers do NOT gain access to all employees', () => {
    expect(isEmployeeAccessibleUnderRLS(user('graphic_designer'), employee('am_agent'))).toBe(false);
    expect(isEmployeeAccessibleUnderRLS(user('video_editor'), employee('seo_agent'))).toBe(false);
  });

  it('sales is strictly isolated to other sales employees only', () => {
    expect(isEmployeeAccessibleUnderRLS(user('sales'), employee('sales'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('sales'), employee('am_agent'))).toBe(false);
  });

  it('regular agents see their own role + their team lead', () => {
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('am_agent'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('am_team_lead'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('sales'))).toBe(false);

    expect(isEmployeeAccessibleUnderRLS(user('media_buying_agent'), employee('media_buying_team_lead'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('social_media_agent'), employee('social_media_team_lead'))).toBe(true);
  });

  it('seo-cluster agents (seo_agent/store_manager/content/backlink) see the whole cluster + its team lead', () => {
    for (const role of ['seo_agent', 'store_manager', 'seo_content_agent', 'seo_backlink_agent'] as UserRole[]) {
      const viewer = user(role);
      expect(isEmployeeAccessibleUnderRLS(viewer, employee('seo_team_lead'))).toBe(true);
      expect(isEmployeeAccessibleUnderRLS(viewer, employee('store_manager'))).toBe(true);
      expect(isEmployeeAccessibleUnderRLS(viewer, employee('am_agent'))).toBe(false);
    }
  });

  it('denies an unmatched built-in role combination with no department-peers permission', () => {
    // marketing_manager has no explicit branch and no custom-role department-peer grant by default.
    expect(isEmployeeAccessibleUnderRLS(user('marketing_manager'), employee('am_agent'))).toBe(false);
  });
});

describe('isEmployeeAccessibleUnderRLS — custom roles', () => {
  function dept(overrides: Partial<DepartmentRecord> = {}): DepartmentRecord {
    return { id: 'dept-1', label: 'Creative & Design', is_shared_resource: false, is_active: true, sort_order: 1, ...overrides };
  }
  function role(overrides: Partial<CustomRoleRecord> = {}): CustomRoleRecord {
    return {
      id: 'custom-role-1',
      english_title: 'UI Designer',
      portal_title_en: 'UI Designer Portal',
      portal_slug: 'ui-designer',
      department_id: 'dept-1',
      default_module: 'tasks',
      is_active: true,
      ...overrides,
    };
  }

  it('shows a shared-resource custom role (department.is_shared_resource) to everyone except sales', () => {
    registerCustomRoleData([dept({ is_shared_resource: true })], [role()], [], [], [], []);
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('custom-role-1' as UserRole))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(user('sales'), employee('custom-role-1' as UserRole))).toBe(false);
  });

  it('does not treat a custom role in a non-shared department as a shared resource', () => {
    registerCustomRoleData([dept({ is_shared_resource: false })], [role()], [], [], [], []);
    expect(isEmployeeAccessibleUnderRLS(user('am_agent'), employee('custom-role-1' as UserRole))).toBe(false);
  });

  it('grants department-peer visibility only when employees.view_department_peers is explicitly granted', () => {
    const viewerRole = role({ id: 'custom-viewer', department_id: 'dept-1' });
    const targetRole = role({ id: 'custom-target', department_id: 'dept-1' });
    registerCustomRoleData(
      [dept({ is_shared_resource: false })],
      [viewerRole, targetRole],
      [],
      [{ role_id: 'custom-viewer', permission_key: 'employees.view_department_peers', granted: true }],
      [],
      []
    );
    expect(isEmployeeAccessibleUnderRLS(user('custom-viewer' as UserRole), employee('custom-target' as UserRole))).toBe(true);
  });

  it('denies department-peer visibility across different departments even with the permission granted', () => {
    const viewerRole = role({ id: 'custom-viewer', department_id: 'dept-1' });
    const targetRole = role({ id: 'custom-target', department_id: 'dept-2' });
    registerCustomRoleData(
      [dept({ id: 'dept-1', is_shared_resource: false }), dept({ id: 'dept-2', is_shared_resource: false })],
      [viewerRole, targetRole],
      [],
      [{ role_id: 'custom-viewer', permission_key: 'employees.view_department_peers', granted: true }],
      [],
      []
    );
    expect(isEmployeeAccessibleUnderRLS(user('custom-viewer' as UserRole), employee('custom-target' as UserRole))).toBe(false);
  });

  it('denies department-peer visibility when the permission is not granted, even in the same department', () => {
    const viewerRole = role({ id: 'custom-viewer', department_id: 'dept-1' });
    const targetRole = role({ id: 'custom-target', department_id: 'dept-1' });
    registerCustomRoleData([dept()], [viewerRole, targetRole], [], [], [], []);
    expect(isEmployeeAccessibleUnderRLS(user('custom-viewer' as UserRole), employee('custom-target' as UserRole))).toBe(false);
  });
});

describe('getAllowedEmployeeRolesUnderRLS', () => {
  it('includes every active custom role id for executive/head_of_technical', () => {
    registerCustomRoleData(
      [{ id: 'dept-1', label: 'D', is_shared_resource: false, is_active: true, sort_order: 1 }],
      [{ id: 'ui_designer', english_title: 'UI Designer', portal_title_en: 'UI', portal_slug: 'ui', department_id: 'dept-1', default_module: 'tasks', is_active: true }],
      [], [], [], []
    );
    const allowed = getAllowedEmployeeRolesUnderRLS('executive');
    expect(allowed).toContain('ui_designer');
    expect(allowed).toContain('sales');
    expect(allowed).toContain('am_agent');

    const headTechAllowed = getAllowedEmployeeRolesUnderRLS('head_of_technical');
    expect(headTechAllowed).toContain('ui_designer');
  });

  it('returns the fixed built-in team-lead/agent/sales lists unchanged', () => {
    expect(getAllowedEmployeeRolesUnderRLS('am_team_lead')).toEqual(['am_team_lead', 'am_agent', 'graphic_designer', 'video_editor']);
    expect(getAllowedEmployeeRolesUnderRLS('sales')).toEqual(['sales']);
    expect(getAllowedEmployeeRolesUnderRLS('ui_ux_designer')).toEqual(['ui_ux_designer']);
    expect(getAllowedEmployeeRolesUnderRLS('graphic_designer')).toEqual(['graphic_designer', 'video_editor']);
    expect(getAllowedEmployeeRolesUnderRLS('am_agent')).toEqual(['am_agent', 'am_team_lead', 'graphic_designer', 'video_editor']);
    expect(getAllowedEmployeeRolesUnderRLS('seo_agent')).toEqual([
      'seo_agent', 'store_manager', 'seo_content_agent', 'seo_backlink_agent', 'seo_team_lead', 'graphic_designer', 'video_editor',
    ]);
  });

  it('for an unmatched custom role, includes self + shared-resource roles + granted department peers', () => {
    const sharedDept: DepartmentRecord = { id: 'shared-dept', label: 'Creative', is_shared_resource: true, is_active: true, sort_order: 1 };
    const ownDept: DepartmentRecord = { id: 'own-dept', label: 'Ops', is_shared_resource: false, is_active: true, sort_order: 2 };
    registerCustomRoleData(
      [sharedDept, ownDept],
      [
        { id: 'shared-role', english_title: 'Shared', portal_title_en: 'Shared', portal_slug: 'shared', department_id: 'shared-dept', default_module: 'tasks', is_active: true },
        { id: 'custom-viewer', english_title: 'Viewer', portal_title_en: 'Viewer', portal_slug: 'viewer', department_id: 'own-dept', default_module: 'tasks', is_active: true },
        { id: 'custom-peer', english_title: 'Peer', portal_title_en: 'Peer', portal_slug: 'peer', department_id: 'own-dept', default_module: 'tasks', is_active: true },
      ],
      [],
      [{ role_id: 'custom-viewer', permission_key: 'employees.view_department_peers', granted: true }],
      [],
      []
    );
    const allowed = getAllowedEmployeeRolesUnderRLS('custom-viewer' as UserRole);
    expect(allowed).toContain('custom-viewer');
    expect(allowed).toContain('graphic_designer');
    expect(allowed).toContain('video_editor');
    expect(allowed).toContain('shared-role');
    expect(allowed).toContain('custom-peer');
  });

  it('for an unmatched custom role with no department-peers grant, excludes peers but still includes self + shared resources', () => {
    const ownDept: DepartmentRecord = { id: 'own-dept', label: 'Ops', is_shared_resource: false, is_active: true, sort_order: 1 };
    registerCustomRoleData(
      [ownDept],
      [
        { id: 'custom-viewer', english_title: 'Viewer', portal_title_en: 'Viewer', portal_slug: 'viewer', department_id: 'own-dept', default_module: 'tasks', is_active: true },
        { id: 'custom-peer', english_title: 'Peer', portal_title_en: 'Peer', portal_slug: 'peer', department_id: 'own-dept', default_module: 'tasks', is_active: true },
      ],
      [], [], [], []
    );
    const allowed = getAllowedEmployeeRolesUnderRLS('custom-viewer' as UserRole);
    expect(allowed).toContain('custom-viewer');
    expect(allowed).not.toContain('custom-peer');
  });
});
