import { afterEach, describe, expect, it } from 'vitest';
import { registerCustomRoleData, resetCustomRoleDataForTesting } from '../data/customRoles';
import { classifyWorkLogService } from './workLogServiceClassification';
import type { DepartmentRecord, CustomRoleRecord } from '../types/database';

// Ported from scripts/checkReportBucketCustomRoles.ts, as part of the project's testing-strategy
// plan. Regression check for the fix in 20261223000000_report_bucket_custom_roles.sql /
// workLogServiceClassification.ts: a custom role (public.custom_roles, data/customRoles.ts) must
// classify via its OWN department instead of always falling into "Other updates" — a mislabeled
// section and entries silently dropped by a narrowed bucket filter were the two symptoms this
// caused.

const dept = (id: string, isShared = false): DepartmentRecord =>
  ({ id, label: id, is_shared_resource: isShared, is_active: true, sort_order: 0 }) as DepartmentRecord;

const role = (id: string, departmentId: string): CustomRoleRecord =>
  ({
    id,
    english_title: id,
    portal_title_en: id,
    portal_slug: id.replace(/_/g, '-'),
    department_id: departmentId,
    default_module: 'my_work',
    is_active: true,
  }) as CustomRoleRecord;

afterEach(() => {
  resetCustomRoleDataForTesting();
});

describe('classifyWorkLogService — custom role department fallback', () => {
  const setup = () =>
    registerCustomRoleData(
      [dept('seo'), dept('media_buying'), dept('social_media'), dept('creative_design', true), dept('programming'), dept('account_management')],
      [
        role('seo_junior_specialist', 'seo'),
        role('media_buying_junior', 'media_buying'),
        role('social_media_junior', 'social_media'),
        role('creative_junior', 'creative_design'),
        role('programming_junior', 'programming'),
        role('am_junior', 'account_management'),
      ],
      [],
      [],
      [],
      []
    );

  it('classifies a custom SEO role as seo', () => {
    setup();
    expect(classifyWorkLogService('seo_junior_specialist')).toBe('seo');
  });

  it('classifies a custom Media Buying role as media_buying', () => {
    setup();
    expect(classifyWorkLogService('media_buying_junior')).toBe('media_buying');
  });

  it('classifies a custom Social Media role as social_media', () => {
    setup();
    expect(classifyWorkLogService('social_media_junior')).toBe('social_media');
  });

  it('classifies a custom Creative & Design role as creative', () => {
    setup();
    expect(classifyWorkLogService('creative_junior')).toBe('creative');
  });

  it('a custom Programming role has no service bucket (falls to Other updates)', () => {
    setup();
    expect(classifyWorkLogService('programming_junior')).toBeNull();
  });

  it('a custom Account Management role has no service bucket (falls to Other updates)', () => {
    setup();
    expect(classifyWorkLogService('am_junior')).toBeNull();
  });

  it('a role matching no built-in and no registered custom role stays null', () => {
    setup();
    expect(classifyWorkLogService('totally_unknown_role')).toBeNull();
  });

  it('a built-in role is unaffected by the custom-role fallback (seo_agent)', () => {
    setup();
    expect(classifyWorkLogService('seo_agent')).toBe('seo');
  });

  it('a built-in role is unaffected by the custom-role fallback (graphic_designer)', () => {
    setup();
    expect(classifyWorkLogService('graphic_designer')).toBe('creative');
  });

  it('a custom role resolves to null (fail-closed) before the cache has loaded', () => {
    setup();
    resetCustomRoleDataForTesting();
    expect(classifyWorkLogService('seo_junior_specialist')).toBeNull();
  });
});
