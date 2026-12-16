import { describe, expect, it } from 'vitest';
import {
  canAssignGraphicDesignSpecialist,
  getEligibleServiceAssignees,
  getServiceAssignmentConfigForRole,
  SERVICE_ASSIGNMENT_CONFIG,
} from './serviceAssignment';
import { UserRecord, UserRole } from '../types/database';

function user(role: UserRole, overrides: Partial<UserRecord> = {}): UserRecord {
  return { id: `${role}-id`, name: role, role, auth_id: 'auth-1', deactivated_at: null, ...overrides } as UserRecord;
}

describe('getServiceAssignmentConfigForRole', () => {
  it('finds the config a team lead role belongs to', () => {
    expect(getServiceAssignmentConfigForRole('seo_team_lead')?.serviceType).toBe('seo');
    expect(getServiceAssignmentConfigForRole('media_buying_team_lead')?.serviceType).toBe('media_buying');
  });

  it('finds the config an agent role belongs to', () => {
    expect(getServiceAssignmentConfigForRole('ui_ux_designer')?.serviceType).toBe('interface');
    expect(getServiceAssignmentConfigForRole('graphic_designer')?.serviceType).toBe('graphic_design');
    expect(getServiceAssignmentConfigForRole('seo_backlink_agent')?.serviceType).toBe('seo');
  });

  it('returns null for a role with no service assignment at all (e.g. executive)', () => {
    expect(getServiceAssignmentConfigForRole('executive')).toBeNull();
  });
});

describe('getEligibleServiceAssignees', () => {
  it('returns active team leads and agents for a service that has a dedicated team lead', () => {
    const users = [
      user('seo_team_lead'),
      user('seo_agent'),
      user('media_buying_agent'), // wrong service — excluded
      user('executive'), // not part of this service at all
    ];
    const result = getEligibleServiceAssignees(users, 'seo').map((u) => u.role);
    expect(result).toEqual(expect.arrayContaining(['seo_team_lead', 'seo_agent']));
    expect(result).not.toContain('media_buying_agent');
    expect(result).not.toContain('executive');
  });

  it('never includes a team lead for a service with no dedicated team lead role (interface/graphic_design)', () => {
    const users = [user('ui_ux_designer'), user('graphic_designer')];
    expect(getEligibleServiceAssignees(users, 'interface').map((u) => u.role)).toEqual(['ui_ux_designer']);
    expect(getEligibleServiceAssignees(users, 'graphic_design').map((u) => u.role)).toEqual(['graphic_designer']);
  });

  it('excludes a deactivated or still-pending employee', () => {
    const users = [
      user('seo_agent', { deactivated_at: '2026-01-01T00:00:00Z' }),
      user('seo_agent', { auth_id: null }),
      user('seo_agent', { id: 'active-one' }),
    ];
    const result = getEligibleServiceAssignees(users, 'seo');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('active-one');
  });
});

describe('SERVICE_ASSIGNMENT_CONFIG completeness', () => {
  it('covers exactly the 5 assignable service types', () => {
    expect(Object.keys(SERVICE_ASSIGNMENT_CONFIG).sort()).toEqual(
      ['graphic_design', 'interface', 'media_buying', 'seo', 'social_media'].sort()
    );
  });
});

describe('canAssignGraphicDesignSpecialist', () => {
  it('allows am_team_lead, am_agent, executive, and head_of_technical', () => {
    expect(canAssignGraphicDesignSpecialist('am_team_lead')).toBe(true);
    expect(canAssignGraphicDesignSpecialist('am_agent')).toBe(true);
    expect(canAssignGraphicDesignSpecialist('executive')).toBe(true);
    expect(canAssignGraphicDesignSpecialist('head_of_technical')).toBe(true);
  });

  it('excludes other department team leads (this is AM-specific, not a general widening)', () => {
    expect(canAssignGraphicDesignSpecialist('social_media_team_lead')).toBe(false);
    expect(canAssignGraphicDesignSpecialist('seo_team_lead')).toBe(false);
    expect(canAssignGraphicDesignSpecialist('graphic_designer')).toBe(false);
  });
});
