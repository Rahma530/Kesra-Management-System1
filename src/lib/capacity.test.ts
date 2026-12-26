import { describe, expect, it } from 'vitest';
import { getUserCapacityData, resolveCapacityLimit, DEFAULT_CAPACITY_LIMIT } from './capacity';
import { buildTaskAssigneeIndex } from './taskLifecycle';
import { UserRecord, ClientRecord, TaskRecord, TaskAssigneeRecord, AssignmentRecord } from '../types/database';

// Ported from scripts/checkCapacityModel.ts, as part of the project's testing-strategy plan
// (migrating the manual scripts/check*.ts convention onto a real, CI-enforceable test runner —
// see src/lib/renewalTeamSizes.test.ts for the first module ported this way). This is the
// client-side mirror of get_capacity_snapshot v2
// (supabase/migrations/20261119000000_capacity_snapshot_v2.sql); it covers the five things most
// likely to silently drift between the two: the creative roles' own delivered-today measure
// (never 'over_capacity', 'target_reached' instead), completed/closed not counting as workload
// while 'edit' does, a client reachable via two different sources still counting once, a
// team-lead role always being informational only, and the non-creative/non-TL default limit
// being 12, not the old 8. Scenarios and their original comments are preserved as-is; only the
// manual assertEqual/failures-array mechanism is replaced with vitest's expect().

function makeUser(overrides: Partial<UserRecord>): UserRecord {
  return {
    id: 'u1',
    name: 'Test User',
    email: 'test@example.com',
    role: 'am_agent',
    team: 'Account Management',
    auth_id: 'auth-1',
    deactivated_at: null,
    capacity_limit: null,
    daily_task_target: null,
    ...overrides,
  } as UserRecord;
}

const client = (id: string, status: string, amAgentId: string | null = null): Pick<ClientRecord, 'id' | 'status' | 'am_agent_id'> => ({
  id,
  status: status as ClientRecord['status'],
  am_agent_id: amAgentId,
});

const task = (
  id: string,
  clientId: string,
  status: string,
  assignedTo: string | null = null,
  deliveredAt: string | null = null
): Pick<TaskRecord, 'id' | 'client_id' | 'status' | 'assigned_to' | 'delivered_at'> => ({
  id,
  client_id: clientId,
  status: status as TaskRecord['status'],
  assigned_to: assignedTo,
  delivered_at: deliveredAt,
});

const assignee = (taskId: string, userId: string): Pick<TaskAssigneeRecord, 'task_id' | 'user_id'> => ({ task_id: taskId, user_id: userId });

const assignment = (clientId: string, agentId: string): Pick<AssignmentRecord, 'client_id' | 'agent_id'> => ({ client_id: clientId, agent_id: agentId });

describe('getUserCapacityData', () => {
  it("measures creative roles by today's delivered count, not by any client/task membership, and never reaches over_capacity", () => {
    const designer = makeUser({ id: 'designer', role: 'graphic_designer', team: 'Creative & Design', capacity_limit: null });
    const todayIso = new Date().toISOString();
    const tasks = [task('t1', 'c1', 'completed', 'designer', todayIso)] as TaskRecord[];
    const taskAssignees = [assignee('t1', 'designer')] as TaskAssigneeRecord[];
    const data = getUserCapacityData(designer, [] as ClientRecord[], tasks, taskAssignees, [] as AssignmentRecord[]);
    expect(data.usedCapacity).toBe(1);
    expect(data.assignedClients.length).toBe(0);
    expect(data.status).not.toBe('over_capacity');
  });

  it('reads target_reached (not over_capacity) when a creative role hits exactly the MAX_TASKS_PER_DAY target', () => {
    const designer = makeUser({ id: 'designer', role: 'graphic_designer', team: 'Creative & Design', capacity_limit: null });
    const todayIso = new Date().toISOString();
    // 6 deliveries today against the MAX_TASKS_PER_DAY (6) default target — must read
    // 'target_reached', never 'over_capacity', even though used === limit.
    const busyTasks = Array.from({ length: 6 }, (_, i) => task(`bt${i}`, 'c1', 'completed', 'designer', todayIso)) as TaskRecord[];
    const busyAssignees = busyTasks.map((t) => assignee(t.id, 'designer')) as TaskAssigneeRecord[];
    const busyData = getUserCapacityData(designer, [] as ClientRecord[], busyTasks, busyAssignees, [] as AssignmentRecord[]);
    expect(busyData.usedCapacity).toBe(6);
    expect(busyData.status).toBe('target_reached');
  });

  it('does not count completed/closed tasks as workload, but counts in_progress and edit (a duplicated task counts as new, open work)', () => {
    const agent = makeUser({ id: 'agent', role: 'am_agent', capacity_limit: 5 });
    const clients = [client('c2', 'active')] as ClientRecord[];
    const taskAssignees = [assignee('t2', 'agent')] as TaskAssigneeRecord[];

    const completed = getUserCapacityData(agent, clients, [task('t2', 'c2', 'completed', 'agent')] as TaskRecord[], taskAssignees, [] as AssignmentRecord[]);
    expect(completed.usedCapacity).toBe(0);

    const inProgress = getUserCapacityData(agent, clients, [task('t2', 'c2', 'in_progress', 'agent')] as TaskRecord[], taskAssignees, [] as AssignmentRecord[]);
    expect(inProgress.usedCapacity).toBe(1);

    const editing = getUserCapacityData(agent, clients, [task('t2', 'c2', 'edit', 'agent')] as TaskRecord[], taskAssignees, [] as AssignmentRecord[]);
    expect(editing.usedCapacity).toBe(1);
  });

  it('counts the same client only once when reachable via both am_agent_id AND a workload-open task_assignees task', () => {
    const agent = makeUser({ id: 'agent2', role: 'am_agent', capacity_limit: 5 });
    const clients = [client('c3', 'active', 'agent2')] as ClientRecord[];
    const tasks = [task('t3', 'c3', 'todo', 'agent2')] as TaskRecord[];
    const taskAssignees = [assignee('t3', 'agent2')] as TaskAssigneeRecord[];
    const data = getUserCapacityData(agent, clients, tasks, taskAssignees, [] as AssignmentRecord[]);
    expect(data.usedCapacity).toBe(1);
  });

  it('counts a client reachable only via public.assignments, and still only once when also reachable via am_agent_id', () => {
    // Mirrors scenario 7a/7b of supabase/verification/20261119000000_capacity_snapshot_v2_tests.sql.
    const seoAgent = makeUser({ id: 'seo1', role: 'seo_agent', capacity_limit: 5 });
    const clients = [client('c4', 'active')] as ClientRecord[];
    const assignments = [assignment('c4', 'seo1')] as AssignmentRecord[];
    const viaAssignmentOnly = getUserCapacityData(seoAgent, clients, [] as TaskRecord[], [] as TaskAssigneeRecord[], assignments);
    expect(viaAssignmentOnly.usedCapacity).toBe(1);

    const clientsWithAmAgent = [client('c4', 'active', 'seo1')] as ClientRecord[];
    const viaBoth = getUserCapacityData(seoAgent, clientsWithAmAgent, [] as TaskRecord[], [] as TaskAssigneeRecord[], assignments);
    expect(viaBoth.usedCapacity).toBe(1);
  });

  it('treats a team-lead role as informational only: real client count reported, but always untracked/available regardless of capacity_limit', () => {
    const lead = makeUser({ id: 'lead1', role: 'am_team_lead', capacity_limit: 0 });
    const clients = Array.from({ length: 20 }, (_, i) => client(`c${i}`, 'active', 'lead1')) as ClientRecord[];
    const data = getUserCapacityData(lead, clients, [] as TaskRecord[], [] as TaskAssigneeRecord[], [] as AssignmentRecord[]);
    expect(data.usedCapacity).toBe(20);
    expect(data.isUntracked).toBe(true);
    expect(data.status).toBe('available');
    expect(data.capacityLimit).toBe(0);
  });

  it('ignores an explicitly admin-set, non-zero capacity_limit for a team lead too', () => {
    const clients = Array.from({ length: 20 }, (_, i) => client(`c${i}`, 'active', 'lead1')) as ClientRecord[];
    const leadWithLimit = makeUser({ id: 'lead2', role: 'seo_team_lead', capacity_limit: 5 });
    const dataWithLimit = getUserCapacityData(leadWithLimit, clients.map((c) => ({ ...c, am_agent_id: 'lead2' })), [] as TaskRecord[], [] as TaskAssigneeRecord[], [] as AssignmentRecord[]);
    expect(dataWithLimit.isUntracked).toBe(true);
    expect(dataWithLimit.status).toBe('available');
  });

  it('defaults a non-creative, non-TL role with no explicit capacity_limit to 12 (DEFAULT_CAPACITY_LIMIT), not the old 8', () => {
    expect(DEFAULT_CAPACITY_LIMIT).toBe(12);
    const agent = makeUser({ id: 'agent3', role: 'seo_agent', capacity_limit: null });
    expect(resolveCapacityLimit(agent)).toBe(12);
    const data = getUserCapacityData(agent, [] as ClientRecord[], [] as TaskRecord[], [] as TaskAssigneeRecord[], [] as AssignmentRecord[]);
    expect(data.capacityLimit).toBe(12);
  });

  it('lets an explicit admin-set capacity_limit win over the 12 default', () => {
    const agentWithLimit = makeUser({ id: 'agent4', role: 'seo_agent', capacity_limit: 20 });
    expect(resolveCapacityLimit(agentWithLimit)).toBe(20);
  });

  // 2026-12-26 CPU-load fix regression coverage: CapacityManagement.tsx now builds
  // buildTaskAssigneeIndex(taskAssignees) once and passes it to every getUserCapacityData call
  // instead of letting each call re-scan taskAssignees per task. This must be byte-identical to
  // the un-indexed path for every branch getUserCapacityData has (creative, team-lead, default),
  // including multi-assignee tasks, a legacy assigned_to-only task (no task_assignees row at all),
  // and a client reachable via two different sources at once — a real behavior drift here would
  // silently misreport capacity for an entire company-wide view, not just one user.
  it('passing a precomputed assigneeIndex produces identical results to the default (no-index) path', () => {
    const designer = makeUser({ id: 'designer', role: 'graphic_designer', team: 'Creative & Design', capacity_limit: null });
    const todayIso = new Date().toISOString();
    const creativeTasks = [
      task('t1', 'c1', 'completed', 'designer', todayIso),
      // Multi-assignee: designer is a co-assignee via task_assignees only, no legacy assigned_to.
      task('t2', 'c1', 'completed', null, todayIso),
    ] as TaskRecord[];
    const creativeAssignees = [assignee('t1', 'designer'), assignee('t2', 'designer'), assignee('t2', 'other-user')] as TaskAssigneeRecord[];
    const creativeIndex = buildTaskAssigneeIndex(creativeAssignees);
    const withoutIndex = getUserCapacityData(designer, [] as ClientRecord[], creativeTasks, creativeAssignees, [] as AssignmentRecord[]);
    const withIndex = getUserCapacityData(designer, [] as ClientRecord[], creativeTasks, creativeAssignees, [] as AssignmentRecord[], creativeIndex);
    expect(withIndex.usedCapacity).toBe(withoutIndex.usedCapacity);
    expect(withIndex.usedCapacity).toBe(2);
    expect(withIndex.status).toBe(withoutIndex.status);
    expect(withIndex.activeTasks.map((t) => t.id)).toEqual(withoutIndex.activeTasks.map((t) => t.id));

    const seoAgent = makeUser({ id: 'seo1', role: 'seo_agent', capacity_limit: null });
    const clients = [
      client('c2', 'active', null),
      client('c3', 'active', null),
    ] as ClientRecord[];
    const mixedTasks = [
      // Reached via task_assignees (multi-assignee).
      task('t3', 'c2', 'in_progress', null, null),
      // Reached via the legacy assigned_to fallback only (no task_assignees row for this task).
      task('t4', 'c3', 'todo', 'seo1', null),
      // Completed/closed — must never count as workload for either path.
      task('t5', 'c2', 'completed', 'seo1', todayIso),
    ] as TaskRecord[];
    const mixedAssignees = [assignee('t3', 'seo1'), assignee('t3', 'other-user')] as TaskAssigneeRecord[];
    const mixedIndex = buildTaskAssigneeIndex(mixedAssignees);
    const defaultData = getUserCapacityData(seoAgent, clients, mixedTasks, mixedAssignees, [] as AssignmentRecord[]);
    const indexedData = getUserCapacityData(seoAgent, clients, mixedTasks, mixedAssignees, [] as AssignmentRecord[], mixedIndex);
    expect(indexedData.usedCapacity).toBe(defaultData.usedCapacity);
    expect(indexedData.usedCapacity).toBe(2);
    expect(indexedData.assignedClients.map((c) => c.id).sort()).toEqual(defaultData.assignedClients.map((c) => c.id).sort());
    expect(indexedData.activeTasks.map((t) => t.id).sort()).toEqual(defaultData.activeTasks.map((t) => t.id).sort());
    expect(indexedData.status).toBe(defaultData.status);

    const lead = makeUser({ id: 'lead1', role: 'am_team_lead', capacity_limit: 0 });
    const leadClients = [client('c6', 'active', 'lead1')] as ClientRecord[];
    const leadDefault = getUserCapacityData(lead, leadClients, [] as TaskRecord[], [] as TaskAssigneeRecord[], [] as AssignmentRecord[]);
    const leadIndexed = getUserCapacityData(lead, leadClients, [] as TaskRecord[], [] as TaskAssigneeRecord[], [] as AssignmentRecord[], buildTaskAssigneeIndex([]));
    expect(leadIndexed.usedCapacity).toBe(leadDefault.usedCapacity);
    expect(leadIndexed.status).toBe(leadDefault.status);
  });
});
