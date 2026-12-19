import { describe, expect, it } from 'vitest';
import {
  buildTaskTypePointsMap,
  getTaskTypePoints,
  buildGenericOtherTaskType,
  GENERIC_OTHER_TASK_TYPE_ID,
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

describe('buildGenericOtherTaskType', () => {
  // 2026-12-19 bug fix, round 2: this is the fallback CrossTeamTaskBoard's Task Type dropdown uses
  // (in newTaskTypeOptions/editTaskTypeOptions) whenever Task Type is required for the task's team
  // but nothing real matches the task's own assignee(s)/team — see its own comment in
  // taskTypePoints.ts for the full story, including round 1's rejected approach (surfacing another
  // role's real types, which the owner reported as useless noise on an unrelated role's task).

  it('is flagged is_other, so the frontend renders its free-text box', () => {
    expect(buildGenericOtherTaskType().is_other).toBe(true);
  });

  it('carries the well-known sentinel id, never a real task_types row id', () => {
    expect(buildGenericOtherTaskType().id).toBe(GENERIC_OTHER_TASK_TYPE_ID);
  });

  it('resolves to 0 points via getTaskTypePoints, same as any other untracked/unknown id', () => {
    const map = buildTaskTypePointsMap([{ id: 'real-1', points: 5 }]);
    expect(getTaskTypePoints(GENERIC_OTHER_TASK_TYPE_ID, map)).toBe(0);
  });

  it('is active and labeled plainly as "Other", with no scope tying it to a specific role', () => {
    const fallback = buildGenericOtherTaskType();
    expect(fallback.is_active).toBe(true);
    expect(fallback.label).toBe('Other');
    expect(fallback.scope_value).toBe('');
  });
});
