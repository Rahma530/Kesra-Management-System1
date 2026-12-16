import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkInhouseTaskVisibilityForNonInhouseRoles.ts. Static source-text
// regression check for the 2026-11-07 bug fix: an Inhouse task must never become invisible to its
// own creator/assignee just because their role has no access to the Inhouse tab at all. The fix:
// the Inhouse tab itself opens for anyone who is the creator or an assignee of at least one
// Inhouse task (hasOwnInhouseWork) — dynamic, not a role/team check.

const appSrc = fs.readFileSync('src/App.tsx', 'utf8').replace(/\r\n/g, '\n');

describe('externalTasks / activeTasksCount unconditionally exclude every Inhouse task', () => {
  it('externalTasks excludes every Inhouse task with no currentUserHasInhouseAccess gating', () => {
    const externalTasksStart = appSrc.indexOf('const externalTasks = useMemo(');
    expect(externalTasksStart).toBeGreaterThanOrEqual(0);
    const externalTasksEnd = appSrc.indexOf('\n  );', externalTasksStart);
    const externalTasksBody = appSrc.slice(externalTasksStart, externalTasksEnd);
    expect(externalTasksBody).toContain('tasks.filter((t) => !isInhouseTask(t, clients))');
    expect(externalTasksBody).not.toContain('currentUserHasInhouseAccess');
  });

  it('activeTasksCount matches the same unconditional Inhouse exclusion', () => {
    const activeTasksCountLine = appSrc.slice(appSrc.indexOf('const activeTasksCount ='), appSrc.indexOf('const onboardingClientsCount ='));
    expect(activeTasksCountLine).toContain('tasks.filter((t) => !isTaskDone(t.status) && !isInhouseTask(t, clients))');
  });
});

describe('hasOwnInhouseWork — dynamic creator-or-assignee check', () => {
  const hasOwnInhouseWorkStart = appSrc.indexOf('const hasOwnInhouseWork = useMemo(');
  const hasOwnInhouseWorkBody =
    hasOwnInhouseWorkStart >= 0 ? appSrc.slice(hasOwnInhouseWorkStart, appSrc.indexOf('\n  );', hasOwnInhouseWorkStart)) : '';

  it('exists and is derived from inhouseTasks, not the full unscoped tasks array', () => {
    expect(hasOwnInhouseWorkStart).toBeGreaterThanOrEqual(0);
    expect(hasOwnInhouseWorkBody).toContain('inhouseTasks.some(');
  });

  it('checks both creator (created_by) and assignee (resolveTaskAssigneeIds)', () => {
    expect(hasOwnInhouseWorkBody).toContain('t.created_by === currentUser.id');
    expect(hasOwnInhouseWorkBody).toContain('resolveTaskAssigneeIds(t.id, taskAssignees, t.assigned_to).includes(currentUser.id)');
  });

  it('also checks a standing public.assignments row for an is_inhouse client', () => {
    expect(hasOwnInhouseWorkBody).toContain('assignments.some(');
    expect(hasOwnInhouseWorkBody).toContain('a.agent_id === currentUser.id');
    expect(hasOwnInhouseWorkBody).toContain('isInhouseClient(c)');
  });
});

describe('nav tab gate and sub-view scoping', () => {
  it('the Inhouse nav tab renders for allowedModules OR hasOwnInhouseWork', () => {
    const navGateStart = appSrc.indexOf("{(userRoleInfo.allowedModules.includes('inhouse') || hasOwnInhouseWork) && (");
    expect(navGateStart).toBeGreaterThanOrEqual(0);
  });

  it('the Tasks/Clients sub-view switch stays admin-only', () => {
    const inhouseTabStart = appSrc.indexOf("{activeTab === 'inhouse' && (");
    expect(inhouseTabStart).toBeGreaterThanOrEqual(0);
    const inhouseTabBody = appSrc.slice(inhouseTabStart, appSrc.indexOf('\n            )}\n\n            {/* Tab 4', inhouseTabStart));
    expect(inhouseTabBody).toContain(
      "{userRoleInfo.allowedModules.includes('inhouse') && (\n                  <div className=\"flex items-center gap-2\">"
    );
    expect(inhouseTabBody).toContain("!userRoleInfo.allowedModules.includes('inhouse') || inhouseView === 'tasks' ? (");
  });
});

describe('canAccessModule wrapper used by every route/nav guard', () => {
  it('exists as a thin OR wrapper scoped to the inhouse module only', () => {
    expect(appSrc).toContain(
      "const canAccessModule = (role: UserRole, moduleId: AppModuleId): boolean =>\n    isModuleAllowed(role, moduleId) || (moduleId === 'inhouse' && hasOwnInhouseWork);"
    );
  });

  it('the hashchange route guard, handleTabChange, and the top-level render-gate all call canAccessModule', () => {
    expect(appSrc).toContain('if (!canAccessModule(authenticatedUser.role, requestedModule)) {');
    expect(appSrc).toContain('if (!canAccessModule(authenticatedUser.role, newTab)) {');
    expect(appSrc).toContain(') : !canAccessModule(currentUser.role, activeTab) ? (');
  });

  it('hasOwnInhouseWork is declared before the hashchange route guard that uses it', () => {
    expect(appSrc.indexOf('const hasOwnInhouseWork = useMemo(')).toBeLessThan(
      appSrc.indexOf('if (!canAccessModule(authenticatedUser.role, requestedModule)) {')
    );
  });

  it('the hashchange effect lists hasOwnInhouseWork in its dependency array', () => {
    expect(appSrc).toContain('}, [authenticatedUser?.id, hasOwnInhouseWork]);');
  });
});
