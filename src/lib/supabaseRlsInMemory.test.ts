import { afterEach, describe, expect, it } from 'vitest';
import {
  __resetInMemoryDataForTesting,
  __setInMemoryDataForTesting,
  isCampaignAccessibleUnderRLS,
  isClientAccessibleUnderRLS,
  isTaskAccessibleUnderRLS,
} from './supabase';
import type { AssignmentRecord, CampaignRecord, ClientRecord, TaskRecord, UserRecord } from '../types/database';

// New tests (Phase 2 of the coverage roadmap, continued): the remaining branches of
// isClientAccessibleUnderRLS/isCampaignAccessibleUnderRLS/isTaskAccessibleUnderRLS that read this
// module's internal inMemoryUsers/inMemoryClients/inMemoryTasks/inMemoryAssignments arrays — the
// pure, no-in-memory-dependency branches are already covered in supabaseRlsAndStorage.test.ts.
// __setInMemoryDataForTesting/__resetInMemoryDataForTesting (added to src/lib/supabase.ts
// alongside this test) are test-only fixture-injection helpers, the same convention already used
// by resetCustomRoleDataForTesting in src/data/customRoles.ts.

afterEach(() => {
  __resetInMemoryDataForTesting();
});

const user = (overrides: Partial<UserRecord>): UserRecord => ({ id: 'viewer', role: 'sales', team: null, ...overrides }) as UserRecord;
const client = (overrides: Partial<ClientRecord>): ClientRecord => ({ id: 'client', ...overrides }) as ClientRecord;
const campaign = (overrides: Partial<CampaignRecord>): CampaignRecord => ({ id: 'camp', client_id: 'client', ...overrides }) as CampaignRecord;
const task = (overrides: Partial<TaskRecord>): TaskRecord => ({ id: 'task', client_id: 'client', ...overrides }) as TaskRecord;
const assignment = (overrides: Partial<AssignmentRecord>): AssignmentRecord => ({ id: 'assign', ...overrides }) as AssignmentRecord;

describe('isClientAccessibleUnderRLS — in-memory-assignment-dependent branches', () => {
  it('media_buying_agent sees only a client formally assigned to them for media_buying', () => {
    __setInMemoryDataForTesting({
      assignments: [assignment({ client_id: 'client', service_type: 'media_buying', agent_id: 'mb-1' })],
    });
    expect(isClientAccessibleUnderRLS(user({ role: 'media_buying_agent', id: 'mb-1' }), client({ id: 'client' }))).toBe(true);
    expect(isClientAccessibleUnderRLS(user({ role: 'media_buying_agent', id: 'mb-2' }), client({ id: 'client' }))).toBe(false);
  });

  it('media_buying_agent gets no ownership/task fallback — a formal assignment is required', () => {
    __setInMemoryDataForTesting({
      tasks: [task({ id: 't1', client_id: 'client', assigned_to: 'mb-1' })],
      assignments: [],
    });
    expect(isClientAccessibleUnderRLS(user({ role: 'media_buying_agent', id: 'mb-1' }), client({ id: 'client' }))).toBe(false);
  });

  it('ui_ux_designer sees only a client formally assigned to them for interface', () => {
    __setInMemoryDataForTesting({
      assignments: [assignment({ client_id: 'client', service_type: 'interface', agent_id: 'ux-1' })],
    });
    expect(isClientAccessibleUnderRLS(user({ role: 'ui_ux_designer', id: 'ux-1' }), client({ id: 'client' }))).toBe(true);
    expect(isClientAccessibleUnderRLS(user({ role: 'ui_ux_designer', id: 'ux-2' }), client({ id: 'client' }))).toBe(false);
  });

  it('a generic agent role (seo_agent etc.) sees a client via a formal assignment, any service_type', () => {
    __setInMemoryDataForTesting({
      assignments: [assignment({ client_id: 'client', service_type: 'seo', agent_id: 'seo-1' })],
    });
    expect(isClientAccessibleUnderRLS(user({ role: 'seo_agent', id: 'seo-1' }), client({ id: 'client' }))).toBe(true);
  });

  it('a generic agent role falls back to a current task assignment when there is no formal assignment', () => {
    __setInMemoryDataForTesting({
      tasks: [task({ id: 't1', client_id: 'client', assigned_to: 'social-1' })],
      assignments: [],
    });
    expect(isClientAccessibleUnderRLS(user({ role: 'social_media_agent', id: 'social-1' }), client({ id: 'client' }))).toBe(true);
  });

  it('a generic agent role with neither an assignment nor a task is denied', () => {
    __setInMemoryDataForTesting({ tasks: [], assignments: [] });
    expect(isClientAccessibleUnderRLS(user({ role: 'store_manager', id: 'sm-1' }), client({ id: 'client' }))).toBe(false);
  });

  it('the default (unmatched role) branch falls back to a current task assignment', () => {
    __setInMemoryDataForTesting({
      tasks: [task({ id: 't1', client_id: 'client', assigned_to: 'someone' })],
    });
    expect(isClientAccessibleUnderRLS(user({ role: 'graphic_designer', id: 'someone' }), client({ id: 'client' }))).toBe(true);
    expect(isClientAccessibleUnderRLS(user({ role: 'graphic_designer', id: 'nobody' }), client({ id: 'client' }))).toBe(false);
  });
});

describe('isCampaignAccessibleUnderRLS — in-memory-dependent branches', () => {
  it('am_agent sees a campaign only when they manage the campaign\'s client', () => {
    __setInMemoryDataForTesting({ clients: [client({ id: 'client', am_agent_id: 'am-1' })] });
    expect(isCampaignAccessibleUnderRLS(user({ role: 'am_agent', id: 'am-1' }), campaign({ client_id: 'client' }))).toBe(true);
    expect(isCampaignAccessibleUnderRLS(user({ role: 'am_agent', id: 'am-2' }), campaign({ client_id: 'client' }))).toBe(false);
  });

  it('am_agent is denied when the campaign\'s client cannot be found at all', () => {
    __setInMemoryDataForTesting({ clients: [] });
    expect(isCampaignAccessibleUnderRLS(user({ role: 'am_agent', id: 'am-1' }), campaign({ client_id: 'does-not-exist' }))).toBe(false);
  });

  it('media_buying_agent sees a campaign only via a formal media_buying assignment to its client', () => {
    __setInMemoryDataForTesting({
      assignments: [assignment({ client_id: 'client', service_type: 'media_buying', agent_id: 'mb-1' })],
    });
    expect(isCampaignAccessibleUnderRLS(user({ role: 'media_buying_agent', id: 'mb-1' }), campaign({ client_id: 'client' }))).toBe(true);
    expect(isCampaignAccessibleUnderRLS(user({ role: 'media_buying_agent', id: 'mb-2' }), campaign({ client_id: 'client' }))).toBe(false);
  });
});

describe('isTaskAccessibleUnderRLS — in-memory-dependent branches', () => {
  it('a team lead sees a task whose creator is on their own team (via inMemoryUsers)', () => {
    __setInMemoryDataForTesting({ users: [user({ id: 'creator-1', role: 'seo_agent', team: 'SEO' })] });
    expect(
      isTaskAccessibleUnderRLS(user({ id: 'lead-1', role: 'seo_team_lead', team: 'SEO' }), task({ created_by: 'creator-1' }))
    ).toBe(true);
  });

  it('a team lead sees a task whose assignee is on their own team', () => {
    __setInMemoryDataForTesting({ users: [user({ id: 'assignee-1', role: 'social_media_agent', team: 'Social Media' })] });
    expect(
      isTaskAccessibleUnderRLS(
        user({ id: 'lead-1', role: 'social_media_team_lead', team: 'Social Media' }),
        task({ created_by: 'someone-else', assigned_to: 'assignee-1' })
      )
    ).toBe(true);
  });

  it('seo_team_lead gets the Programming carve-out when the creator is on the Programming team', () => {
    __setInMemoryDataForTesting({ users: [user({ id: 'creator-1', role: 'seo_agent', team: 'Programming' })] });
    expect(
      isTaskAccessibleUnderRLS(user({ id: 'lead-1', role: 'seo_team_lead', team: 'SEO' }), task({ created_by: 'creator-1' }))
    ).toBe(true);
  });

  it('a team lead with neither creator nor assignee on their team is denied', () => {
    __setInMemoryDataForTesting({ users: [user({ id: 'creator-1', role: 'seo_agent', team: 'SEO' })] });
    expect(
      isTaskAccessibleUnderRLS(
        user({ id: 'lead-1', role: 'media_buying_team_lead', team: 'Media Buying' }),
        task({ created_by: 'creator-1' })
      )
    ).toBe(false);
  });

  it('am_agent sees any task on a client they manage, independent of assignee/creator', () => {
    __setInMemoryDataForTesting({ clients: [client({ id: 'client', am_agent_id: 'am-1' })] });
    expect(
      isTaskAccessibleUnderRLS(
        user({ id: 'am-1', role: 'am_agent' }),
        task({ client_id: 'client', created_by: 'someone-else', assigned_to: 'another-person' })
      )
    ).toBe(true);
  });

  it('am_agent not managing the task\'s client is denied (and has no task-level fallback)', () => {
    __setInMemoryDataForTesting({ clients: [client({ id: 'client', am_agent_id: 'am-2' })] });
    expect(isTaskAccessibleUnderRLS(user({ id: 'am-1', role: 'am_agent' }), task({ client_id: 'client' }))).toBe(false);
  });

  it('marketing_manager sees a task whose creator or assignee is graphic_designer/video_editor, and no one else', () => {
    __setInMemoryDataForTesting({
      users: [
        user({ id: 'gd-1', role: 'graphic_designer' }),
        user({ id: 've-1', role: 'video_editor' }),
        user({ id: 'other-1', role: 'seo_agent' }),
      ],
    });
    expect(isTaskAccessibleUnderRLS(user({ id: 'mm-1', role: 'marketing_manager' }), task({ created_by: 'gd-1' }))).toBe(true);
    expect(
      isTaskAccessibleUnderRLS(user({ id: 'mm-1', role: 'marketing_manager' }), task({ created_by: 'other-1', assigned_to: 've-1' }))
    ).toBe(true);
    expect(isTaskAccessibleUnderRLS(user({ id: 'mm-1', role: 'marketing_manager' }), task({ created_by: 'other-1' }))).toBe(false);
  });

  it('a subtask inherits visibility from an ancestor task it couldn\'t see on its own merits', () => {
    __setInMemoryDataForTesting({
      tasks: [task({ id: 'parent', created_by: 'parent-creator' })],
    });
    const subtask = task({ id: 'child', parent_task_id: 'parent', created_by: 'someone-else' });
    expect(isTaskAccessibleUnderRLS(user({ id: 'parent-creator', role: 'graphic_designer' }), subtask)).toBe(true);
  });

  it('a subtask with an unresolvable parent_task_id (deleted/missing parent) is denied, not thrown', () => {
    __setInMemoryDataForTesting({ tasks: [] });
    const subtask = task({ id: 'child', parent_task_id: 'does-not-exist', created_by: 'someone-else' });
    expect(isTaskAccessibleUnderRLS(user({ id: 'bystander', role: 'graphic_designer' }), subtask)).toBe(false);
  });

  it('subtask recursion is bounded at 3 levels (never infinite-loops on a cyclical chain)', () => {
    __setInMemoryDataForTesting({
      tasks: [
        task({ id: 'a', parent_task_id: 'b', created_by: 'nobody' }),
        task({ id: 'b', parent_task_id: 'a', created_by: 'nobody' }), // deliberately cyclical
      ],
    });
    expect(() => isTaskAccessibleUnderRLS(user({ id: 'bystander', role: 'graphic_designer' }), { ...task({ id: 'a', parent_task_id: 'b', created_by: 'nobody' }) })).not.toThrow();
    expect(isTaskAccessibleUnderRLS(user({ id: 'bystander', role: 'graphic_designer' }), task({ id: 'a', parent_task_id: 'b', created_by: 'nobody' }))).toBe(false);
  });
});
