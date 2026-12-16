import { describe, expect, it } from 'vitest';
import {
  assignableRolesFor,
  canAccessClientOnboarding,
  canAccessClientSensitiveInfo,
  canEditBriefFieldSchema,
  canEditClient,
  canEditServiceBrief,
  canHardDeleteClients,
  canHardDeleteTasks,
  canImpersonateEmployees,
  canManageClientsFromCapacity,
  canManageEmployee,
  canManageEmployeesFromCapacity,
  canManageEmployeesOrClients,
  canMergeClients,
  canRegisterClient,
  canSeeContractValue,
  canSetDailyTaskTarget,
  canUseEmployeeTestingMode,
  canViewBriefContent,
  isActiveEmployee,
  isDeactivatedEmployee,
  isPendingEmployee,
} from './permissions';
import type { UserRole } from '../types/database';

// New tests (Phase 2 of the coverage roadmap) for permissions.ts — the role-gate functions behind
// most of the app's admin/leadership-only UI, previously almost entirely untested. Each function
// mirrors a specific RLS policy or trigger rule documented in its own code comment; these tests
// lock in the exact role boundary each one draws.

describe('canRegisterClient', () => {
  it.each(['executive', 'head_of_technical', 'sales', 'am_team_lead', 'am_agent', 'head_of_sales'] as UserRole[])(
    'allows %s',
    (role) => expect(canRegisterClient(role)).toBe(true)
  );
  it.each(['seo_agent', 'media_buying_agent', 'social_media_team_lead', 'graphic_designer'] as UserRole[])(
    'denies %s',
    (role) => expect(canRegisterClient(role)).toBe(false)
  );
});

describe('canHardDeleteTasks / canMergeClients / canHardDeleteClients — identical executive/head_of_technical-only gate', () => {
  it.each([canHardDeleteTasks, canMergeClients, canHardDeleteClients])('allows only executive/head_of_technical, never a team lead', (fn) => {
    expect(fn('executive')).toBe(true);
    expect(fn('head_of_technical')).toBe(true);
    expect(fn('am_team_lead')).toBe(false);
    expect(fn('seo_team_lead')).toBe(false);
    expect(fn('ai_engineer')).toBe(false);
  });
});

describe('canSetDailyTaskTarget', () => {
  it.each(['executive', 'head_of_technical', 'am_team_lead', 'media_buying_team_lead', 'seo_team_lead', 'social_media_team_lead'] as UserRole[])(
    'allows %s',
    (role) => expect(canSetDailyTaskTarget(role)).toBe(true)
  );
  it('denies an ordinary agent', () => {
    expect(canSetDailyTaskTarget('seo_agent')).toBe(false);
  });
  it('denies ai_engineer (deliberately excluded, unlike canHardDeleteTasks)', () => {
    expect(canSetDailyTaskTarget('ai_engineer')).toBe(false);
  });
});

describe('canUseEmployeeTestingMode', () => {
  it('allows head_of_technical and ai_engineer only — deliberately excludes executive', () => {
    expect(canUseEmployeeTestingMode('head_of_technical')).toBe(true);
    expect(canUseEmployeeTestingMode('ai_engineer')).toBe(true);
    expect(canUseEmployeeTestingMode('executive')).toBe(false);
  });
});

describe('canImpersonateEmployees', () => {
  it('allows executive, head_of_technical, and ai_engineer', () => {
    expect(canImpersonateEmployees('executive')).toBe(true);
    expect(canImpersonateEmployees('head_of_technical')).toBe(true);
    expect(canImpersonateEmployees('ai_engineer')).toBe(true);
  });
  it('denies a team lead', () => {
    expect(canImpersonateEmployees('am_team_lead')).toBe(false);
  });
});

describe('canAccessClientSensitiveInfo / canSeeContractValue', () => {
  it.each(['executive', 'head_of_technical', 'am_team_lead', 'am_agent'] as UserRole[])(
    'canAccessClientSensitiveInfo allows %s',
    (role) => expect(canAccessClientSensitiveInfo(role)).toBe(true)
  );
  it('canAccessClientSensitiveInfo denies sales and department roles', () => {
    expect(canAccessClientSensitiveInfo('sales')).toBe(false);
    expect(canAccessClientSensitiveInfo('seo_team_lead')).toBe(false);
  });

  it('canSeeContractValue extends to sales, but only for their own client', () => {
    expect(canSeeContractValue('sales', true)).toBe(true);
    expect(canSeeContractValue('sales', false)).toBe(false);
  });

  it('canSeeContractValue grants head_of_sales unconditional access (not own-client scoped)', () => {
    expect(canSeeContractValue('head_of_sales', false)).toBe(true);
  });

  it('canSeeContractValue grants every CLIENT_SENSITIVE_INFO_ROLES role regardless of ownership', () => {
    expect(canSeeContractValue('am_agent', false)).toBe(true);
  });

  it('canSeeContractValue denies an unrelated department agent', () => {
    expect(canSeeContractValue('seo_agent', false)).toBe(false);
  });
});

describe('employee lifecycle predicates', () => {
  it('isPendingEmployee is true when auth_id is missing', () => {
    expect(isPendingEmployee({ auth_id: null })).toBe(true);
    expect(isPendingEmployee({ auth_id: 'auth-1' })).toBe(false);
  });

  it('isDeactivatedEmployee is true when deactivated_at is set', () => {
    expect(isDeactivatedEmployee({ deactivated_at: '2026-01-01T00:00:00Z' })).toBe(true);
    expect(isDeactivatedEmployee({ deactivated_at: null })).toBe(false);
  });

  it('isActiveEmployee requires neither pending nor deactivated', () => {
    expect(isActiveEmployee({ auth_id: 'auth-1', deactivated_at: null })).toBe(true);
    expect(isActiveEmployee({ auth_id: null, deactivated_at: null })).toBe(false);
    expect(isActiveEmployee({ auth_id: 'auth-1', deactivated_at: '2026-01-01T00:00:00Z' })).toBe(false);
  });
});

describe('canManageEmployeesOrClients', () => {
  it.each(['executive', 'head_of_technical', 'am_team_lead', 'seo_team_lead', 'media_buying_team_lead', 'social_media_team_lead'] as UserRole[])(
    'allows %s',
    (role) => expect(canManageEmployeesOrClients(role)).toBe(true)
  );
  it('denies an ordinary agent', () => {
    expect(canManageEmployeesOrClients('seo_agent')).toBe(false);
  });
});

describe('canManageEmployee', () => {
  it('executive/head_of_technical may manage anyone', () => {
    expect(canManageEmployee({ id: 'exec', role: 'executive' }, { id: 'target', role: 'social_media_agent' })).toBe(true);
  });

  it('anyone may manage their own row', () => {
    expect(canManageEmployee({ id: 'self', role: 'seo_agent' }, { id: 'self', role: 'seo_agent' })).toBe(true);
  });

  it('a team lead may manage an agent within their own department', () => {
    expect(canManageEmployee({ id: 'lead', role: 'seo_team_lead' }, { id: 'agent', role: 'seo_agent' })).toBe(true);
    expect(canManageEmployee({ id: 'lead', role: 'seo_team_lead' }, { id: 'agent', role: 'programming_agent' })).toBe(true);
  });

  it('a team lead may not manage a different department\'s agent', () => {
    expect(canManageEmployee({ id: 'lead', role: 'seo_team_lead' }, { id: 'agent', role: 'media_buying_agent' })).toBe(false);
  });

  it('a team lead may not manage another team lead, including a peer in another department', () => {
    expect(canManageEmployee({ id: 'lead1', role: 'seo_team_lead' }, { id: 'lead2', role: 'media_buying_team_lead' })).toBe(false);
  });

  it('an ordinary agent may not manage anyone but themselves', () => {
    expect(canManageEmployee({ id: 'agent1', role: 'seo_agent' }, { id: 'agent2', role: 'seo_agent' })).toBe(false);
  });
});

describe('assignableRolesFor', () => {
  const allRoles: UserRole[] = ['executive', 'head_of_technical', 'seo_agent', 'seo_team_lead', 'am_agent'];

  it('executive/head_of_technical may assign any role', () => {
    expect(assignableRolesFor('executive', 'seo_agent', allRoles)).toEqual(allRoles);
  });

  it('a team lead is restricted to their own department\'s assignable agent roles', () => {
    const result = assignableRolesFor('seo_team_lead', 'seo_agent', allRoles);
    expect(result).toContain('seo_agent');
    expect(result).not.toContain('am_agent');
  });

  it('includes the current role on the row even when outside the caller\'s own assignable set, as a no-op option', () => {
    const result = assignableRolesFor('seo_team_lead', 'am_agent', allRoles);
    expect(result).toContain('am_agent');
  });

  it('a role with no department-assignable set gets no options beyond the row\'s current role', () => {
    const result = assignableRolesFor('am_team_lead', 'am_agent', allRoles);
    expect(result).toEqual(['am_agent']);
  });
});

describe('canAccessClientOnboarding', () => {
  it.each(['executive', 'head_of_technical', 'sales', 'am_team_lead', 'am_agent'] as UserRole[])(
    'allows %s',
    (role) => expect(canAccessClientOnboarding(role)).toBe(true)
  );
  it('denies an unrelated role and undefined', () => {
    expect(canAccessClientOnboarding('seo_agent')).toBe(false);
    expect(canAccessClientOnboarding(undefined)).toBe(false);
  });
});

describe('canEditServiceBrief', () => {
  it('leadership and am_team_lead may edit any brief', () => {
    expect(canEditServiceBrief('executive', 'anyone', { am_agent_id: 'someone-else' })).toBe(true);
  });

  it('am_agent may edit only their own assigned client\'s brief', () => {
    expect(canEditServiceBrief('am_agent', 'agent-1', { am_agent_id: 'agent-1' })).toBe(true);
    expect(canEditServiceBrief('am_agent', 'agent-1', { am_agent_id: 'agent-2' })).toBe(false);
  });

  it('a department team lead/agent cannot edit brief content (view-only now)', () => {
    expect(canEditServiceBrief('seo_team_lead', 'lead-1', { am_agent_id: 'lead-1' })).toBe(false);
  });
});

describe('canEditClient', () => {
  const clientRow = { am_agent_id: 'am-1', sales_owner_id: 'sales-1' };

  it('leadership and am_team_lead may edit any client', () => {
    expect(canEditClient({ id: 'x', role: 'executive' }, clientRow)).toBe(true);
    expect(canEditClient({ id: 'x', role: 'am_team_lead' }, clientRow)).toBe(true);
  });

  it('am_agent may edit only their own assigned client', () => {
    expect(canEditClient({ id: 'am-1', role: 'am_agent' }, clientRow)).toBe(true);
    expect(canEditClient({ id: 'am-2', role: 'am_agent' }, clientRow)).toBe(false);
  });

  it('sales may edit only their own registered client', () => {
    expect(canEditClient({ id: 'sales-1', role: 'sales' }, clientRow)).toBe(true);
    expect(canEditClient({ id: 'sales-2', role: 'sales' }, clientRow)).toBe(false);
  });

  it('an unrelated role may never edit', () => {
    expect(canEditClient({ id: 'anyone', role: 'seo_agent' }, clientRow)).toBe(false);
  });
});

describe('canManageClientsFromCapacity / canManageEmployeesFromCapacity', () => {
  it('canManageClientsFromCapacity includes am_team_lead among team leads', () => {
    expect(canManageClientsFromCapacity('am_team_lead')).toBe(true);
    expect(canManageClientsFromCapacity('seo_team_lead')).toBe(false);
  });

  it('canManageEmployeesFromCapacity excludes every team lead entirely', () => {
    expect(canManageEmployeesFromCapacity('executive')).toBe(true);
    expect(canManageEmployeesFromCapacity('am_team_lead')).toBe(false);
  });
});

describe('canViewBriefContent', () => {
  it('always-visible roles see brief content whether or not it is submitted', () => {
    expect(canViewBriefContent('am_agent', undefined)).toBe(true);
    expect(canViewBriefContent('am_agent', { submitted_at: null })).toBe(true);
  });

  it('every other role must wait for submitted_at', () => {
    expect(canViewBriefContent('seo_agent', { submitted_at: null })).toBe(false);
    expect(canViewBriefContent('seo_agent', { submitted_at: '2026-01-01T00:00:00Z' })).toBe(true);
    expect(canViewBriefContent('seo_agent', undefined)).toBe(false);
  });
});

describe('canEditBriefFieldSchema', () => {
  it('leadership and AM roles may edit any service type\'s schema', () => {
    expect(canEditBriefFieldSchema('executive', 'media_buying')).toBe(true);
    expect(canEditBriefFieldSchema('am_agent', 'social_media')).toBe(true);
  });

  it('a department team lead may edit only their own service type\'s schema', () => {
    expect(canEditBriefFieldSchema('seo_team_lead', 'seo')).toBe(true);
    expect(canEditBriefFieldSchema('seo_team_lead', 'media_buying')).toBe(false);
    expect(canEditBriefFieldSchema('media_buying_team_lead', 'media_buying')).toBe(true);
    expect(canEditBriefFieldSchema('social_media_team_lead', 'social_media')).toBe(true);
  });

  it('an ordinary agent may never edit the schema', () => {
    expect(canEditBriefFieldSchema('seo_agent', 'seo')).toBe(false);
  });
});
