import { describe, expect, it } from 'vitest';
import {
  buildTaskTypePointsMap,
  getTaskTypePoints,
  getTeamStaffedRoleTaskTypes,
  isTaskTypeRequiredForTeam,
  taskTypeScopeMatchesRole,
} from './taskTypePoints';

// New tests (Phase 2 of the coverage roadmap, continued): taskTypePoints.ts was still at 0%
// coverage. Pure module, no network/in-memory-state dependency. Role/team fixtures use real
// built-in roles from src/data/roles.ts (graphic_designer and ui_ux_designer share the
// 'Creative & Design' team; video_editor is on the separate 'Video Production' team) rather than
// fabricated role names, since taskTypeScopeMatchesRole resolves roles through the real
// getRoleInfo().

describe('getTaskTypePoints', () => {
  const taskTypes = [
    { id: 'type-1', points: 5 },
    { id: 'type-2', points: 10 },
  ];

  it('returns 0 for a null/undefined task_type id (untagged task)', () => {
    expect(getTaskTypePoints(null, taskTypes)).toBe(0);
    expect(getTaskTypePoints(undefined, taskTypes)).toBe(0);
  });

  it('looks up points by id from a plain array', () => {
    expect(getTaskTypePoints('type-1', taskTypes)).toBe(5);
    expect(getTaskTypePoints('type-2', taskTypes)).toBe(10);
  });

  it('returns 0 for an id not present in the array (deleted/unknown type)', () => {
    expect(getTaskTypePoints('does-not-exist', taskTypes)).toBe(0);
  });

  it('looks up points by id from a prebuilt Map', () => {
    const map = new Map([['type-1', 5], ['type-2', 10]]);
    expect(getTaskTypePoints('type-1', map)).toBe(5);
    expect(getTaskTypePoints('missing', map)).toBe(0);
  });
});

describe('buildTaskTypePointsMap', () => {
  it('builds an id->points Map from the task types array', () => {
    const map = buildTaskTypePointsMap([
      { id: 'a', points: 1 },
      { id: 'b', points: 2 },
    ]);
    expect(map).toEqual(new Map([['a', 1], ['b', 2]]));
  });

  it('builds an empty Map from an empty array', () => {
    expect(buildTaskTypePointsMap([]).size).toBe(0);
  });
});

describe('taskTypeScopeMatchesRole', () => {
  it('matches when the scope value is the exact same role', () => {
    expect(taskTypeScopeMatchesRole('graphic_designer', 'graphic_designer')).toBe(true);
  });

  it('matches two different roles that share the same team (graphic_designer / ui_ux_designer)', () => {
    expect(taskTypeScopeMatchesRole('graphic_designer', 'ui_ux_designer')).toBe(true);
  });

  it('does not match roles on different teams (graphic_designer / video_editor)', () => {
    expect(taskTypeScopeMatchesRole('graphic_designer', 'video_editor')).toBe(false);
  });

  it('does not match when either role is unrecognized (fails closed, no team to compare)', () => {
    expect(taskTypeScopeMatchesRole('not_a_real_role', 'graphic_designer')).toBe(false);
    expect(taskTypeScopeMatchesRole('graphic_designer', 'not_a_real_role')).toBe(false);
  });
});

describe('isTaskTypeRequiredForTeam', () => {
  it('required when an active task_types row is scoped directly to the team', () => {
    const taskTypes = [{ is_active: true, scope_type: 'team' as const, scope_value: 'Creative & Design' }];
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, [])).toBe(true);
  });

  it('not required when the only team-scoped row is inactive', () => {
    const taskTypes = [{ is_active: false, scope_type: 'team' as const, scope_value: 'Creative & Design' }];
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, [])).toBe(false);
  });

  it('not required for a team with nobody currently staffed on it and no team-scoped row', () => {
    const taskTypes = [{ is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, [])).toBe(false);
  });

  it('required when a role-scoped active row matches a role currently staffed on the team', () => {
    const taskTypes = [{ is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Creative & Design', role: 'ui_ux_designer' }];
    // ui_ux_designer is staffed on the team; it shares graphic_designer's team, so it matches.
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, allUsers)).toBe(true);
  });

  it('not required when staffed roles are on the team but none match any role-scoped type (video_editor on a different team)', () => {
    const taskTypes = [{ is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Video Production', role: 'video_editor' }];
    expect(isTaskTypeRequiredForTeam('Video Production', taskTypes, allUsers)).toBe(false);
  });

  it('not required when the only matching role-scoped row is inactive', () => {
    const taskTypes = [{ is_active: false, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Creative & Design', role: 'graphic_designer' }];
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, allUsers)).toBe(false);
  });

  it('ignores users with no team set when collecting staffed roles', () => {
    const taskTypes = [{ is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: null, role: 'graphic_designer' }];
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, allUsers)).toBe(false);
  });
});

describe('getTeamStaffedRoleTaskTypes', () => {
  // 2026-12-19 bug fix: this is the helper that keeps CrossTeamTaskBoard's Task Type dropdown from
  // ever being "required" with zero pickable options — see its own comment in taskTypePoints.ts for
  // the full story. These tests mirror isTaskTypeRequiredForTeam's own fixtures above on purpose:
  // whenever that function says required=true because of a role-scoped type, this one must return
  // that exact type as a pickable option for the same team.

  it('returns the role-scoped type for every case isTaskTypeRequiredForTeam considers required', () => {
    const taskTypes = [{ id: 't1', is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Creative & Design', role: 'ui_ux_designer' }];

    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, allUsers)).toBe(true);
    const result = getTeamStaffedRoleTaskTypes('Creative & Design', taskTypes, allUsers);
    expect(result.map((t) => t.id)).toEqual(['t1']);
  });

  it('returns nothing for a team with nobody staffed on it', () => {
    const taskTypes = [{ id: 't1', is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    expect(getTeamStaffedRoleTaskTypes('Creative & Design', taskTypes, [])).toEqual([]);
  });

  it('excludes a role-scoped type for a role on a different team (video_editor vs graphic_designer)', () => {
    const taskTypes = [{ id: 't1', is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Video Production', role: 'video_editor' }];
    expect(getTeamStaffedRoleTaskTypes('Video Production', taskTypes, allUsers)).toEqual([]);
  });

  it('excludes an inactive type even if its role is staffed on the team', () => {
    const taskTypes = [{ id: 't1', is_active: false, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Creative & Design', role: 'graphic_designer' }];
    expect(getTeamStaffedRoleTaskTypes('Creative & Design', taskTypes, allUsers)).toEqual([]);
  });

  it('never includes a team-scoped type (only the role-scoped half — team-scoped types are already handled by the assignee-matched filter at the call site)', () => {
    const taskTypes = [{ id: 't1', is_active: true, scope_type: 'team' as const, scope_value: 'Creative & Design' }];
    const allUsers = [{ team: 'Creative & Design', role: 'graphic_designer' }];
    expect(getTeamStaffedRoleTaskTypes('Creative & Design', taskTypes, allUsers)).toEqual([]);
  });

  it('returns an empty array for a null/undefined team rather than matching everything', () => {
    const taskTypes = [{ id: 't1', is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [{ team: 'Creative & Design', role: 'graphic_designer' }];
    expect(getTeamStaffedRoleTaskTypes(null, taskTypes, allUsers)).toEqual([]);
    expect(getTeamStaffedRoleTaskTypes(undefined, taskTypes, allUsers)).toEqual([]);
  });

  it('reproduces the exact bug scenario: required=true for the team, but the specific assignee has no type of their own — the union still offers something pickable', () => {
    // Two roles on the same team: graphic_designer (has a configured type) and a hypothetical
    // second role on that team with none of its own. The task's selected assignee is the second
    // role — the old assignee-only filter found nothing, while isTaskTypeRequiredForTeam still said
    // required=true because graphic_designer is also staffed there. This is exactly what blocked
    // task creation in production (2026-12-19).
    const taskTypes = [{ id: 't1', is_active: true, scope_type: 'role' as const, scope_value: 'graphic_designer' }];
    const allUsers = [
      { team: 'Creative & Design', role: 'graphic_designer' },
      { team: 'Creative & Design', role: 'am_team_lead' },
    ];
    expect(isTaskTypeRequiredForTeam('Creative & Design', taskTypes, allUsers)).toBe(true);
    // The assignee-matched filter a caller runs for the specific assignee ('am_team_lead') would
    // find nothing on its own (am_team_lead doesn't share graphic_designer's team) — but the union
    // with this helper's result must never be empty when required is true.
    const assigneeMatched = taskTypes.filter((t) => taskTypeScopeMatchesRole(t.scope_value, 'am_team_lead'));
    expect(assigneeMatched).toEqual([]);
    const teamStaffed = getTeamStaffedRoleTaskTypes('Creative & Design', taskTypes, allUsers);
    expect(teamStaffed.length).toBeGreaterThan(0);
  });
});
