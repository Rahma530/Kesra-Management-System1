import { beforeEach, describe, expect, it } from 'vitest';
import {
  registerCustomRoleData,
  resetCustomRoleDataForTesting,
  getCombinedTeamValuesFromCache,
  getNextDepartmentSortOrder,
} from './customRoles';
import { getRoleInfo, isBuiltInRole } from './roles';
import { can, CapabilityKey } from '../lib/capabilities';
import { resolveClientsForSubject, serviceFilterForRole } from '../lib/reportingEngine';
import { isEmployeeAccessibleUnderRLS, getAllowedEmployeeRolesUnderRLS } from '../lib/supabase';
import { getCombinedDepartmentTeams, getEmployeesByDepartment, getOperationalTeams } from '../lib/departmentStaffing';
import {
  slugifyToId,
  generateUniqueId,
  slugifyPortalSlug,
  generateUniquePortalSlug,
  isValidGeneratedId,
  checkCanDeactivateDepartment,
  countActiveEmployeesHoldingRole,
  createDepartment,
  createCustomRole,
  normalizeAllowedModules,
  findReservedTeamValue,
} from '../lib/rolesAndDepartmentsAdmin';
import { AssignmentRecord, ClientRecord, DepartmentMemberTeamRecord, DepartmentRecord, UserRecord } from '../types/database';

// Ported from scripts/checkCustomRolesAndCapabilities.ts, the highest-priority conversion in the
// testing-strategy plan: this is the project's RLS/authorization-mirroring layer (custom roles,
// capability grants, employee visibility), the category with the highest data-leak risk if it
// silently regresses. It registers fabricated department/custom-role/permission rows via
// registerCustomRoleData() and asserts on the real return values of getRoleInfo(), can(),
// resolveClientsForSubject()/serviceFilterForRole(), isEmployeeAccessibleUnderRLS()/
// getAllowedEmployeeRolesUnderRLS(), the department/team helpers, and the roles/departments admin
// write paths (id/slug generation, sort_order, deactivation guards, rollback-on-failure).
//
// Unlike the original script (which called resetCustomRoleDataForTesting()/registerCustomRoleData()
// once per scenario group and ran several assertions against that shared state), every it() below
// re-registers exactly the fixtures it needs itself, so tests are independent and order-safe —
// matching the isolation style of the project's other ported tests.

const DEPT_SEO: DepartmentRecord = { id: 'seo', label: 'SEO', is_shared_resource: false, is_active: true, sort_order: 0 } as DepartmentRecord;
const DEPT_CREATIVE: DepartmentRecord = { id: 'creative_design', label: 'Creative & Design', is_shared_resource: true, is_active: true, sort_order: 1 } as DepartmentRecord;

const ACTIVE_CUSTOM_ROLE = {
  id: 'seo_outreach_specialist',
  english_title: 'SEO Outreach Specialist',
  portal_title_en: 'SEO Outreach Portal',
  portal_slug: 'seo-outreach',
  team: 'SEO',
  department_id: DEPT_SEO.id,
  default_module: 'my_work',
  is_active: true,
};

// A second active role in the same department as ACTIVE_CUSTOM_ROLE, with no permission override
// of its own — lets department-peers tests compare a role that has employees.view_department_peers
// (via an override) against one that doesn't (department default alone doesn't grant it either).
const SEO_PEER_ROLE = {
  id: 'seo_peer_specialist',
  english_title: 'SEO Peer Specialist',
  portal_title_en: 'SEO Peer Portal',
  portal_slug: 'seo-peer',
  department_id: DEPT_SEO.id,
  default_module: 'my_work',
  is_active: true,
};

// Active role in the shared-resource Creative & Design department — has no department-mapped
// ServiceType (unlike seo/media_buying/social_media), and is the shared-resource visibility case.
const CREATIVE_ROLE = {
  id: 'creative_coordinator',
  english_title: 'Creative Coordinator',
  portal_title_en: 'Creative Portal',
  portal_slug: 'creative-coordinator',
  department_id: DEPT_CREATIVE.id,
  default_module: 'my_work',
  is_active: true,
};

const INACTIVE_CUSTOM_ROLE = {
  id: 'retired_role',
  english_title: 'Retired Role',
  portal_title_en: 'Retired Portal',
  portal_slug: 'retired',
  department_id: DEPT_SEO.id,
  default_module: 'my_work',
  is_active: false,
};

function setUpFixtures(departmentMemberTeams: DepartmentMemberTeamRecord[] = []): void {
  registerCustomRoleData(
    [DEPT_SEO, DEPT_CREATIVE],
    [ACTIVE_CUSTOM_ROLE, SEO_PEER_ROLE, CREATIVE_ROLE, INACTIVE_CUSTOM_ROLE],
    [{ role_id: ACTIVE_CUSTOM_ROLE.id, module_id: 'my_work' }],
    // Per-role override: only ACTIVE_CUSTOM_ROLE (not SEO_PEER_ROLE) is granted
    // employees.view_department_peers — the department default below does not grant it, so
    // SEO_PEER_ROLE has no path to it at all.
    [{ role_id: ACTIVE_CUSTOM_ROLE.id, permission_key: 'employees.view_department_peers', granted: true }],
    [{ department_id: DEPT_SEO.id, permission_key: 'tasks.view_cross_team' }],
    departmentMemberTeams
  );
}

function employee(id: string, role: string): UserRecord {
  return { id, role } as unknown as UserRecord;
}

beforeEach(() => {
  resetCustomRoleDataForTesting();
});

describe('getRoleInfo()', () => {
  it('returns the built-in role info unaffected by any custom-role registration', () => {
    setUpFixtures();
    expect(isBuiltInRole('executive')).toBe(true);
    expect(getRoleInfo('executive').englishTitle).toBe('Executive Management (C-Level)');
  });

  it('returns an active custom role\'s own title and allowed modules', () => {
    setUpFixtures();
    const activeInfo = getRoleInfo(ACTIVE_CUSTOM_ROLE.id);
    expect(activeInfo.englishTitle).toBe(ACTIVE_CUSTOM_ROLE.english_title);
    expect(activeInfo.allowedModules).toContain('my_work');
  });

  it('falls back to "unconfigured" with no allowed modules for an inactive custom role', () => {
    setUpFixtures();
    const inactiveInfo = getRoleInfo(INACTIVE_CUSTOM_ROLE.id);
    expect(inactiveInfo.portalSlug).toBe('unconfigured');
    expect(inactiveInfo.allowedModules.length).toBe(0);
  });

  it('falls back to "unconfigured" with no allowed modules for an unknown role string', () => {
    setUpFixtures();
    const unknownInfo = getRoleInfo('this_role_does_not_exist');
    expect(unknownInfo.portalSlug).toBe('unconfigured');
    expect(unknownInfo.allowedModules.length).toBe(0);
  });
});

describe('can()', () => {
  it('is always true for executive and head_of_technical, for any capability', () => {
    setUpFixtures();
    expect(can({ role: 'executive' }, 'tasks.view_cross_team')).toBe(true);
    expect(can({ role: 'head_of_technical' }, 'employees.view_department_peers')).toBe(true);
  });

  it('is false for a built-in role with no entry in BUILT_IN_CAPABILITY_GRANTS (built-in roles get access elsewhere)', () => {
    setUpFixtures();
    expect(can({ role: 'sales' }, 'tasks.view_cross_team')).toBe(false);
  });

  it('is true for a custom role via its department\'s default grant', () => {
    setUpFixtures();
    expect(can({ role: ACTIVE_CUSTOM_ROLE.id }, 'tasks.view_cross_team')).toBe(true);
  });

  it('is true for a custom role via its own per-role permission override', () => {
    setUpFixtures();
    expect(can({ role: ACTIVE_CUSTOM_ROLE.id }, 'employees.view_department_peers')).toBe(true);
  });

  it('is false for a custom role with neither an override nor a department default for that capability', () => {
    setUpFixtures();
    expect(can({ role: SEO_PEER_ROLE.id }, 'employees.view_department_peers')).toBe(false);
  });

  it('is false for an inactive custom role even though its old department grants this to active roles', () => {
    setUpFixtures();
    expect(can({ role: INACTIVE_CUSTOM_ROLE.id }, 'tasks.view_cross_team')).toBe(false);
  });

  it('never grants an admin-only key to anyone, even via a cast that bypasses CapabilityKey\'s type exclusion', () => {
    setUpFixtures();
    const adminKeys = [
      'users.manage',
      'users.create',
      'users.manage_role_team_department',
      'admin.impersonation',
      'admin.roles_departments',
    ] as unknown as CapabilityKey[];
    for (const key of adminKeys) {
      expect(can({ role: 'executive' }, key)).toBe(false);
      expect(can({ role: ACTIVE_CUSTOM_ROLE.id }, key)).toBe(false);
    }
  });
});

describe('resolveClientsForSubject() / serviceFilterForRole()', () => {
  const seoClientAssigned = { id: 'client-seo-assigned', services: ['seo'] } as unknown as ClientRecord;
  const seoClientNotAssigned = { id: 'client-seo-not-assigned', services: ['seo'] } as unknown as ClientRecord;
  const creativeClient = { id: 'client-creative', services: ['creation'] } as unknown as ClientRecord;
  const clients = [seoClientAssigned, seoClientNotAssigned, creativeClient];
  const agentId = 'agent-1';
  const assignments = [
    { id: 'a1', client_id: seoClientAssigned.id, service_type: 'seo', team_lead_id: 'tl', agent_id: agentId, assigned_at: '2026-01-01' },
  ] as unknown as AssignmentRecord[];

  it('narrows a custom role in a department with a mapped ServiceType to clients assigned to that user, like a built-in agent', () => {
    setUpFixtures();
    const seoCustomSubject = { id: agentId, role: ACTIVE_CUSTOM_ROLE.id };
    expect(resolveClientsForSubject(seoCustomSubject, clients, assignments).map((c) => c.id)).toEqual([seoClientAssigned.id]);
    expect(serviceFilterForRole(ACTIVE_CUSTOM_ROLE.id)).toEqual(['seo']);
  });

  it('returns no report-able client pool for a custom role in a department with no mapped ServiceType', () => {
    setUpFixtures();
    const creativeCustomSubject = { id: agentId, role: CREATIVE_ROLE.id };
    expect(resolveClientsForSubject(creativeCustomSubject, clients, assignments)).toEqual([]);
    expect(serviceFilterForRole(CREATIVE_ROLE.id)).toEqual([]);
    expect(serviceFilterForRole(CREATIVE_ROLE.id)).not.toBeUndefined();
  });

  it('fails closed for an inactive custom role, exactly like an unknown role', () => {
    setUpFixtures();
    const inactiveSubject = { id: agentId, role: INACTIVE_CUSTOM_ROLE.id };
    expect(resolveClientsForSubject(inactiveSubject, clients, assignments)).toEqual([]);
    expect(serviceFilterForRole(INACTIVE_CUSTOM_ROLE.id)).toEqual([]);
  });

  it('regression: a built-in seo_agent\'s pre-existing agent-level filter is unchanged', () => {
    setUpFixtures();
    const builtInSubject = { id: agentId, role: 'seo_agent' as const };
    expect(resolveClientsForSubject(builtInSubject, clients, assignments).map((c) => c.id)).toEqual([seoClientAssigned.id]);
    expect(serviceFilterForRole('seo_agent')).toEqual(['seo']);
  });
});

describe('isEmployeeAccessibleUnderRLS() / getAllowedEmployeeRolesUnderRLS()', () => {
  it('always shows a custom-role viewer their own row', () => {
    setUpFixtures();
    const self = employee('same-id', ACTIVE_CUSTOM_ROLE.id);
    expect(isEmployeeAccessibleUnderRLS(self, self)).toBe(true);
  });

  it('shows a same-department peer when employees.view_department_peers is granted, hides it when not', () => {
    setUpFixtures();
    const peerViewerWithGrant = employee('v1', ACTIVE_CUSTOM_ROLE.id);
    const peerTargetNoGrant = employee('t1', SEO_PEER_ROLE.id);
    expect(isEmployeeAccessibleUnderRLS(peerViewerWithGrant, peerTargetNoGrant)).toBe(true);

    const peerViewerNoGrant = employee('v2', SEO_PEER_ROLE.id);
    const peerTargetWithGrant = employee('t2', ACTIVE_CUSTOM_ROLE.id);
    expect(isEmployeeAccessibleUnderRLS(peerViewerNoGrant, peerTargetWithGrant)).toBe(false);
  });

  it('shows a shared-resource custom role target to a non-sales viewer, hides it from sales', () => {
    setUpFixtures();
    const creativeTarget = employee('t3', CREATIVE_ROLE.id);
    expect(isEmployeeAccessibleUnderRLS(employee('v3', 'am_agent'), creativeTarget)).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(employee('v4', 'sales'), creativeTarget)).toBe(false);
  });

  it('hides an unrelated built-in-role target from a custom viewer with no path to it', () => {
    setUpFixtures();
    expect(isEmployeeAccessibleUnderRLS(employee('v5', ACTIVE_CUSTOM_ROLE.id), employee('t5', 'sales'))).toBe(false);
  });

  it('getAllowedEmployeeRolesUnderRLS includes a department peer only when the viewing role has the grant', () => {
    setUpFixtures();
    expect(getAllowedEmployeeRolesUnderRLS(ACTIVE_CUSTOM_ROLE.id).slice().sort()).toEqual(
      [ACTIVE_CUSTOM_ROLE.id, 'graphic_designer', 'video_editor', CREATIVE_ROLE.id, SEO_PEER_ROLE.id].sort()
    );
    expect(getAllowedEmployeeRolesUnderRLS(SEO_PEER_ROLE.id).slice().sort()).toEqual(
      [SEO_PEER_ROLE.id, 'graphic_designer', 'video_editor', CREATIVE_ROLE.id].sort()
    );
  });

  it('regression: 4 built-in-role pairs and their getAllowedEmployeeRolesUnderRLS results are unchanged', () => {
    setUpFixtures();
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'seo_team_lead'), employee('t', 'seo_agent'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'seo_team_lead'), employee('t', 'sales'))).toBe(false);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'sales'), employee('t', 'sales'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'sales'), employee('t', 'am_agent'))).toBe(false);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'am_agent'), employee('t', 'am_team_lead'))).toBe(true);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'am_agent'), employee('t', 'media_buying_agent'))).toBe(false);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'graphic_designer'), employee('t', 'seo_agent'))).toBe(false);
    expect(isEmployeeAccessibleUnderRLS(employee('v', 'graphic_designer'), employee('t', 'video_editor'))).toBe(true);

    expect(getAllowedEmployeeRolesUnderRLS('graphic_designer').slice().sort()).toEqual(['graphic_designer', 'video_editor'].sort());
    expect(getAllowedEmployeeRolesUnderRLS('seo_team_lead').slice().sort()).toEqual(
      ['seo_team_lead', 'seo_agent', 'store_manager', 'seo_content_agent', 'seo_backlink_agent', 'graphic_designer', 'video_editor'].sort()
    );
    expect(getAllowedEmployeeRolesUnderRLS('sales')).toEqual(['sales']);
    expect(getAllowedEmployeeRolesUnderRLS('am_agent').slice().sort()).toEqual(
      ['am_agent', 'am_team_lead', 'graphic_designer', 'video_editor'].sort()
    );
  });
});

// The exact hardcoded order departmentStaffing.ts's old module-level OPERATIONAL_TEAMS constant
// held, and what getOperationalTeams() must still return before the cache loads (or on fetch
// failure) — the one and only reason this literal exists in two places (the other is the
// FALLBACK_OPERATIONAL_TEAMS constant inside departmentStaffing.ts itself, kept private there).
const EXPECTED_OPERATIONAL_TEAMS = [
  'SEO',
  'Social Media',
  'Media Buying',
  'Creative & Design',
  'Video Production',
  'Programming',
  'Account Management',
  'AI Engineering',
];

// The 7 departments actually seeded by 20261101400000_custom_roles_departments_foundation.sql.
const SEEDED_DEPARTMENTS: DepartmentRecord[] = [
  { id: 'seo', label: 'Search Engine Optimization (SEO)', is_shared_resource: false, is_active: true, sort_order: 0 },
  { id: 'social_media', label: 'Social Media', is_shared_resource: false, is_active: true, sort_order: 1 },
  { id: 'media_buying', label: 'Media Buying', is_shared_resource: false, is_active: true, sort_order: 2 },
  { id: 'creative_design', label: 'Creative & Design', is_shared_resource: true, is_active: true, sort_order: 3 },
  { id: 'programming', label: 'Programming', is_shared_resource: false, is_active: true, sort_order: 4 },
  { id: 'account_management', label: 'Account Management (AM)', is_shared_resource: false, is_active: true, sort_order: 5 },
  { id: 'ai_engineering', label: 'AI Engineering', is_shared_resource: false, is_active: true, sort_order: 6 },
] as DepartmentRecord[];

// Mirrors the 20261101400000 migration's department_member_teams seed rows exactly.
const SEEDED_DEPARTMENT_MEMBER_TEAMS: DepartmentMemberTeamRecord[] = [
  { department_id: 'seo', team_value: 'SEO', sort_order: 0 },
  { department_id: 'social_media', team_value: 'Social Media', sort_order: 0 },
  { department_id: 'media_buying', team_value: 'Media Buying', sort_order: 0 },
  { department_id: 'creative_design', team_value: 'Creative & Design', sort_order: 0 },
  { department_id: 'creative_design', team_value: 'Video Production', sort_order: 1 },
  { department_id: 'programming', team_value: 'Programming', sort_order: 0 },
  { department_id: 'account_management', team_value: 'Account Management', sort_order: 0 },
  { department_id: 'ai_engineering', team_value: 'AI Engineering', sort_order: 0 },
] as DepartmentMemberTeamRecord[];

describe('getOperationalTeams() / getCombinedDepartmentTeams()', () => {
  it('equals the hardcoded fallback, in order, before any cache load', () => {
    expect(getOperationalTeams()).toEqual(EXPECTED_OPERATIONAL_TEAMS);
    expect(getCombinedDepartmentTeams()).toEqual({ 'Creative & Design': ['Creative & Design', 'Video Production'] });
  });

  it('regression: with exactly today\'s 7 seeded departments, reproduces the hardcoded order exactly', () => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    expect(getOperationalTeams()).toEqual(EXPECTED_OPERATIONAL_TEAMS);
    expect(getCombinedDepartmentTeams()).toEqual({ 'Creative & Design': ['Creative & Design', 'Video Production'] });
  });

  it('expands only the primary team (Creative & Design) to both; the non-primary team (Video Production) returns only itself', () => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    expect(getCombinedTeamValuesFromCache('Creative & Design').slice().sort()).toEqual(['Creative & Design', 'Video Production'].sort());
    expect(getCombinedTeamValuesFromCache('Video Production')).toEqual(['Video Production']);
  });

  it('getEmployeesByDepartment shows the same asymmetry at the frontend level', () => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    const graphicDesigner = {
      id: 'gd1', name: 'GD', role: 'graphic_designer', team: 'Creative & Design', auth_id: 'auth-gd1', deactivated_at: null,
    } as unknown as UserRecord;
    const videoEditor = {
      id: 've1', name: 'VE', role: 'video_editor', team: 'Video Production', auth_id: 'auth-ve1', deactivated_at: null,
    } as unknown as UserRecord;
    const creativeEmployees = [graphicDesigner, videoEditor];
    expect(getEmployeesByDepartment(creativeEmployees, 'Video Production').map((u) => u.id)).toEqual([videoEditor.id]);
    expect(getEmployeesByDepartment(creativeEmployees, 'Creative & Design').map((u) => u.id).sort()).toEqual(
      [graphicDesigner.id, videoEditor.id].sort()
    );
  });

  it('a fabricated 8th active department round-trips to the end; an inactive 9th is excluded entirely', () => {
    const eighthDept: DepartmentRecord = { id: 'customer_support', label: 'Customer Support', is_shared_resource: false, is_active: true, sort_order: 7 } as DepartmentRecord;
    const retiredDept: DepartmentRecord = { id: 'retired_dept', label: 'Retired Department', is_shared_resource: false, is_active: false, sort_order: 8 } as DepartmentRecord;
    registerCustomRoleData(
      [...SEEDED_DEPARTMENTS, eighthDept, retiredDept],
      [],
      [],
      [],
      [],
      [
        ...SEEDED_DEPARTMENT_MEMBER_TEAMS,
        { department_id: 'customer_support', team_value: 'Customer Support', sort_order: 0 },
        { department_id: 'retired_dept', team_value: 'Retired Team', sort_order: 0 },
      ] as DepartmentMemberTeamRecord[]
    );
    expect(getOperationalTeams()).toEqual([...EXPECTED_OPERATIONAL_TEAMS, 'Customer Support']);
  });

  it('falls back to the hardcoded list/map when department_member_teams loads successfully but empty (not the same as "not loaded")', () => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], []);
    expect(getOperationalTeams()).toEqual(EXPECTED_OPERATIONAL_TEAMS);
    expect(getCombinedDepartmentTeams()).toEqual({ 'Creative & Design': ['Creative & Design', 'Video Production'] });
  });

  it('tolerates every row missing sort_order entirely: no crash, no drop, no duplicate, Creative & Design grouping still correct', () => {
    const departmentsMissingSortOrder = SEEDED_DEPARTMENTS.map((d) => ({ ...d, sort_order: undefined as unknown as number }));
    const teamsMissingSortOrder = SEEDED_DEPARTMENT_MEMBER_TEAMS.map((t) => ({ ...t, sort_order: undefined as unknown as number }));
    registerCustomRoleData(departmentsMissingSortOrder, [], [], [], [], teamsMissingSortOrder);
    const resultWithMissingSortOrder = getOperationalTeams();
    expect(resultWithMissingSortOrder.length).toBe(EXPECTED_OPERATIONAL_TEAMS.length);
    expect(resultWithMissingSortOrder.slice().sort()).toEqual(EXPECTED_OPERATIONAL_TEAMS.slice().sort());
    expect((getCombinedDepartmentTeams()['Creative & Design'] || []).slice().sort()).toEqual(['Creative & Design', 'Video Production'].sort());
  });
});

describe('id/slug generators (roles/departments admin UI)', () => {
  it('slugifyToId: lowercases, collapses non-letters to underscores, guarantees a letter-first 3-41 char id', () => {
    expect(slugifyToId('UI Designer')).toBe('ui_designer');
    expect(slugifyToId('  Social Media (Backup)  ')).toBe('social_media_backup');
    expect(isValidGeneratedId(slugifyToId('UI Designer'))).toBe(true);
    expect(/^[a-z]/.test(slugifyToId('123 Numbers First'))).toBe(true);
    expect(isValidGeneratedId(slugifyToId('123 Numbers First'))).toBe(true);
    expect(slugifyToId('ab').length).toBeGreaterThanOrEqual(3);
    expect(isValidGeneratedId(slugifyToId('ab'))).toBe(true);
    const veryLongLabel = 'a'.repeat(80);
    expect(isValidGeneratedId(slugifyToId(veryLongLabel))).toBe(true);
  });

  it('generateUniqueId: appends _2, then _3, on collisions, and stays valid at the max-length boundary', () => {
    const existingIds = new Set(['ui_designer']);
    const generated = generateUniqueId('UI Designer', existingIds);
    expect(generated).toBe('ui_designer_2');
    expect(isValidGeneratedId(generated)).toBe(true);

    const existingIdsWithBothSuffixes = new Set(['ui_designer', 'ui_designer_2']);
    expect(generateUniqueId('UI Designer', existingIdsWithBothSuffixes)).toBe('ui_designer_3');

    const maxLengthBase = slugifyToId('a'.repeat(80));
    const collidedMaxLength = generateUniqueId('a'.repeat(80), new Set([maxLengthBase]));
    expect(isValidGeneratedId(collidedMaxLength)).toBe(true);
    expect(collidedMaxLength).not.toBe(maxLengthBase);
  });

  it('slugifyPortalSlug / generateUniquePortalSlug: hyphenated, collision handling via -2, -3', () => {
    expect(slugifyPortalSlug('UI Designer')).toBe('ui-designer');
    const existingSlugs = new Set(['ui-designer']);
    expect(generateUniquePortalSlug('UI Designer', existingSlugs)).toBe('ui-designer-2');
    const existingSlugsBoth = new Set(['ui-designer', 'ui-designer-2']);
    expect(generateUniquePortalSlug('UI Designer', existingSlugsBoth)).toBe('ui-designer-3');
  });
});

describe('getNextDepartmentSortOrder()', () => {
  it('is one past the highest sort_order among the 7 seeded departments', () => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    expect(getNextDepartmentSortOrder()).toBe(7);
  });

  it('ignores a department with a missing sort_order rather than corrupting the max (NaN)', () => {
    const withOneMissing = [...SEEDED_DEPARTMENTS, { id: 'bad_dept', label: 'Bad', is_shared_resource: false, is_active: true, sort_order: undefined as unknown as number }];
    registerCustomRoleData(withOneMissing, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    expect(getNextDepartmentSortOrder()).toBe(7);
  });

  it('counts an inactive department\'s sort_order toward the max too (deactivating never frees it up)', () => {
    const withInactiveHighest = [...SEEDED_DEPARTMENTS, { id: 'retired_dept', label: 'Retired', is_shared_resource: false, is_active: false, sort_order: 50 }];
    registerCustomRoleData(withInactiveHighest, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    expect(getNextDepartmentSortOrder()).toBe(51);
  });
});

describe('checkCanDeactivateDepartment() / countActiveEmployeesHoldingRole()', () => {
  it('never allows deactivating a seeded department, regardless of active roles/employees', () => {
    setUpFixtures();
    const seededGuard = checkCanDeactivateDepartment('seo', []);
    expect(seededGuard.allowed).toBe(false);
  });

  it('allows deactivating a non-seeded department with zero active roles/employees', () => {
    const emptyNonSeededDeptId = 'customer_support_dept';
    registerCustomRoleData(
      [...SEEDED_DEPARTMENTS, { id: emptyNonSeededDeptId, label: 'Customer Support', is_shared_resource: false, is_active: true, sort_order: 7 }],
      [],
      [],
      [],
      [],
      [...SEEDED_DEPARTMENT_MEMBER_TEAMS, { department_id: emptyNonSeededDeptId, team_value: 'Customer Support', sort_order: 0 }] as DepartmentMemberTeamRecord[]
    );
    const emptyGuard = checkCanDeactivateDepartment(emptyNonSeededDeptId, []);
    expect(emptyGuard.allowed).toBe(true);
  });

  it('blocks deactivation when the department has an active custom role, and reports a nonzero count', () => {
    setUpFixtures([{ department_id: DEPT_SEO.id, team_value: 'SEO', sort_order: 0 }] as DepartmentMemberTeamRecord[]);
    const deptWithActiveRoleGuard = checkCanDeactivateDepartment(DEPT_SEO.id, []);
    expect(deptWithActiveRoleGuard.allowed).toBe(false);
    expect(deptWithActiveRoleGuard.activeCustomRoleCount).toBeGreaterThan(0);
  });

  it('blocks deactivation when the department has an active employee, and reports a nonzero count', () => {
    setUpFixtures([{ department_id: DEPT_SEO.id, team_value: 'SEO', sort_order: 0 }] as DepartmentMemberTeamRecord[]);
    const employeeOnSeoTeam = { id: 'emp1', role: 'am_agent', team: 'SEO', auth_id: 'auth-emp1', deactivated_at: null } as unknown as UserRecord;
    const deptWithEmployeeGuard = checkCanDeactivateDepartment(DEPT_SEO.id, [employeeOnSeoTeam]);
    expect(deptWithEmployeeGuard.allowed).toBe(false);
    expect(deptWithEmployeeGuard.activeEmployeeCount).toBeGreaterThan(0);
  });

  it('counts only active employees actually holding a given role', () => {
    setUpFixtures();
    const roleHolder = { id: 'emp2', role: ACTIVE_CUSTOM_ROLE.id, auth_id: 'auth-emp2', deactivated_at: null } as unknown as UserRecord;
    const nonHolder = { id: 'emp3', role: 'sales', auth_id: 'auth-emp3', deactivated_at: null } as unknown as UserRecord;
    expect(countActiveEmployeesHoldingRole(ACTIVE_CUSTOM_ROLE.id, [roleHolder, nonHolder])).toBe(1);
  });
});

// A minimal fake standing in for the one chain shape lib/rolesAndDepartmentsAdmin.ts's write
// functions actually use: .from(table).insert(rows).select() / .update(patch).eq(col,val).select()
// / .delete().eq(col,val).select(). `failOn` names the exact "op:table" steps that should come
// back as a Supabase-shaped error (data: null, error: {message}) — every other step succeeds and
// echoes back what was written, so each test can target exactly one failure point. `zeroRowsOn`
// names "delete:table" steps that should come back as a SUCCESSFUL delete that nonetheless
// removed no rows (data: [], error: null) — the exact shape an RLS policy silently blocking a
// delete produces, distinct from an outright error.
function makeFakeDbClient(failOn: ReadonlySet<string>, zeroRowsOn: ReadonlySet<string> = new Set()) {
  const calls: { op: 'insert' | 'update' | 'delete'; table: string }[] = [];
  return {
    calls,
    from(table: string) {
      return {
        insert(rows: any[]) {
          calls.push({ op: 'insert', table });
          return {
            async select() {
              if (failOn.has(`insert:${table}`)) return { data: null, error: { message: `simulated insert failure on ${table}` } };
              return { data: rows, error: null };
            },
          };
        },
        update(patch: any) {
          calls.push({ op: 'update', table });
          return {
            eq(_col: string, _val: string) {
              return {
                async select() {
                  if (failOn.has(`update:${table}`)) return { data: null, error: { message: `simulated update failure on ${table}` } };
                  return { data: [{ ...patch }], error: null };
                },
              };
            },
          };
        },
        delete() {
          return {
            eq(_col: string, val: string) {
              calls.push({ op: 'delete', table });
              return {
                async select() {
                  if (failOn.has(`delete:${table}`)) return { data: null, error: { message: `simulated delete failure on ${table}` } };
                  if (zeroRowsOn.has(`delete:${table}`)) return { data: [], error: null };
                  return { data: [{ id: val }], error: null };
                },
              };
            },
          };
        },
      };
    },
  };
}

describe('rollback-on-failure (createDepartment / createCustomRole, via an injected fake DB client)', () => {
  beforeEach(() => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
  });

  it('createDepartment rolls back both tables when the team-values insert fails', async () => {
    const fake = makeFakeDbClient(new Set(['insert:department_member_teams']));
    const result = await createDepartment({ label: 'Rollback Dept', teamValues: ['Rollback Team'], isSharedResource: false }, fake);
    expect(result.success).toBe(false);
    expect(!!result.error).toBe(true);
    const deleteCalls = fake.calls.filter((c) => c.op === 'delete').map((c) => c.table);
    expect(deleteCalls.slice().sort()).toEqual(['department_member_teams', 'departments'].sort());
  });

  it('createDepartment rolls back both tables when the final activate step fails, not just insert steps', async () => {
    const fake = makeFakeDbClient(new Set(['update:departments']));
    const result = await createDepartment({ label: 'Rollback Dept 2', teamValues: ['Rollback Team 2'], isSharedResource: false }, fake);
    expect(result.success).toBe(false);
    const deleteCalls = fake.calls.filter((c) => c.op === 'delete').map((c) => c.table);
    expect(deleteCalls.slice().sort()).toEqual(['department_member_teams', 'departments'].sort());
  });

  it('createDepartment issues zero rollback deletes on a clean success', async () => {
    const fake = makeFakeDbClient(new Set());
    const result = await createDepartment({ label: 'Clean Dept', teamValues: ['Clean Team'], isSharedResource: false }, fake);
    expect(result.success).toBe(true);
    expect(fake.calls.filter((c) => c.op === 'delete').length).toBe(0);
  });

  it('createCustomRole rolls back all 3 tables when the permission-overrides insert fails', async () => {
    const fake = makeFakeDbClient(new Set(['insert:custom_role_permissions']));
    const result = await createCustomRole(
      {
        englishTitle: 'Rollback Role',
        departmentId: 'seo',
        defaultModule: 'my_work',
        allowedModules: ['my_work'],
        permissionOverrides: { 'employees.view_department_peers': 'grant' },
        isActive: true,
      },
      fake
    );
    expect(result.success).toBe(false);
    const deleteCalls = fake.calls.filter((c) => c.op === 'delete').map((c) => c.table);
    expect(deleteCalls.slice().sort()).toEqual(['custom_role_permissions', 'custom_role_modules', 'custom_roles'].sort());
  });

  it('createCustomRole rolls back all 3 tables (even ones with nothing to delete) when the activate step fails with no overrides', async () => {
    const fake = makeFakeDbClient(new Set(['update:custom_roles']));
    const result = await createCustomRole(
      {
        englishTitle: 'Rollback Role 2',
        departmentId: 'seo',
        defaultModule: 'my_work',
        allowedModules: ['my_work'],
        permissionOverrides: {},
        isActive: true,
      },
      fake
    );
    expect(result.success).toBe(false);
    const deleteCalls = fake.calls.filter((c) => c.op === 'delete').map((c) => c.table);
    expect(deleteCalls.slice().sort()).toEqual(['custom_role_permissions', 'custom_role_modules', 'custom_roles'].sort());
  });

  it('createDepartment names "departments" as left behind when its own rollback delete errors outright', async () => {
    const fake = makeFakeDbClient(new Set(['insert:department_member_teams', 'delete:departments']));
    const result = await createDepartment({ label: 'Rollback Dept 3', teamValues: ['Rollback Team 3'], isSharedResource: false }, fake);
    expect(result.success).toBe(false);
    expect(!!result.error && result.error!.includes('departments')).toBe(true);
  });

  it('createDepartment names "departments" as left behind when its rollback delete silently removes zero rows', async () => {
    const fake = makeFakeDbClient(new Set(['insert:department_member_teams']), new Set(['delete:departments']));
    const result = await createDepartment({ label: 'Rollback Dept 4', teamValues: ['Rollback Team 4'], isSharedResource: false }, fake);
    expect(result.success).toBe(false);
    expect(!!result.error && result.error!.includes('departments')).toBe(true);
  });

  it('createCustomRole names "custom_roles" as left behind when its own rollback delete errors outright', async () => {
    const fake = makeFakeDbClient(new Set(['update:custom_roles', 'delete:custom_roles']));
    const result = await createCustomRole(
      {
        englishTitle: 'Rollback Role 3',
        departmentId: 'seo',
        defaultModule: 'my_work',
        allowedModules: ['my_work'],
        permissionOverrides: {},
        isActive: true,
      },
      fake
    );
    expect(result.success).toBe(false);
    expect(!!result.error && result.error!.includes('custom_roles')).toBe(true);
  });

  it('createCustomRole names "custom_roles" as left behind when its rollback delete removes zero rows', async () => {
    const fake = makeFakeDbClient(new Set(['update:custom_roles']), new Set(['delete:custom_roles']));
    const result = await createCustomRole(
      {
        englishTitle: 'Rollback Role 4',
        departmentId: 'seo',
        defaultModule: 'my_work',
        allowedModules: ['my_work'],
        permissionOverrides: {},
        isActive: true,
      },
      fake
    );
    expect(result.success).toBe(false);
    expect(!!result.error && result.error!.includes('custom_roles')).toBe(true);
  });

  it('does not mention a failed rollback when the rollback itself actually succeeded', async () => {
    const fake = makeFakeDbClient(new Set(['insert:department_member_teams']));
    const result = await createDepartment({ label: 'Rollback Dept 5', teamValues: ['Rollback Team 5'], isSharedResource: false }, fake);
    expect(result.success).toBe(false);
    expect(!!result.error && !result.error!.includes('rollback could not remove')).toBe(true);
  });
});

describe('form validation (normalizeAllowedModules / findReservedTeamValue)', () => {
  it('normalizeAllowedModules always adds the default module when missing, never leaving an empty list', () => {
    expect(normalizeAllowedModules([], 'my_work')).toEqual(['my_work']);
    expect(normalizeAllowedModules(['dashboard'], 'my_work').slice().sort()).toEqual(['dashboard', 'my_work'].sort());
    expect(normalizeAllowedModules(['dashboard', 'my_work'], 'my_work').slice().sort()).toEqual(['dashboard', 'my_work'].sort());
  });

  it('findReservedTeamValue flags the 5 reserved values case-insensitively and trimmed, but not a real team value', () => {
    for (const reserved of ['Marketing', 'technical', '  Executive  ', 'SALES', 'Creative']) {
      expect(findReservedTeamValue(['Some Real Team', reserved])).toBe(reserved);
    }
    expect(findReservedTeamValue(['Customer Support', 'Billing'])).toBeNull();
  });

  it('createDepartment rejects a department with a reserved team value before making any DB call', async () => {
    registerCustomRoleData(SEEDED_DEPARTMENTS, [], [], [], [], SEEDED_DEPARTMENT_MEMBER_TEAMS);
    const fake = makeFakeDbClient(new Set());
    const result = await createDepartment({ label: 'New Dept', teamValues: ['Real Team', 'Marketing'], isSharedResource: false }, fake);
    expect(result.success).toBe(false);
    expect(!!result.error && /reserved/i.test(result.error!)).toBe(true);
    expect(fake.calls.length).toBe(0);
  });
});

describe('fail-closed before any registerCustomRoleData() call', () => {
  it('getRoleInfo and can() both fail closed with no data loaded', () => {
    expect(getRoleInfo(ACTIVE_CUSTOM_ROLE.id).portalSlug).toBe('unconfigured');
    expect(can({ role: ACTIVE_CUSTOM_ROLE.id }, 'tasks.view_cross_team')).toBe(false);
  });
});
