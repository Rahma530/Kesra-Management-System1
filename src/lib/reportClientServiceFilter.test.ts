import { describe, expect, it } from 'vitest';
import { getReportClientServiceLock } from './reportAgentEligibility';
import type { UserRole } from '../types/database';

// Ported from scripts/checkReportClientServiceFilter.ts, as part of the project's
// testing-strategy plan. Guards the per-service CLIENT-scope report filter
// (20261125000000_report_client_service_filter.sql + reportAgentEligibility.ts's
// getReportClientServiceLock). The database itself cannot be unit tested here — this only proves
// the client-side lock/choice classification used for the Reports screen's picker matches the
// exact role split the product owner confirmed: a Choice picker for executive/head_of_technical/
// am leadership/department team leads, a lock to one service for the agent-level SEO/media
// buying/social media roles, and a lock to just the caller's own entries for everything else
// (creative/tech roles, any future/custom role, or an unresolved role).

const CHOICE_ROLES: UserRole[] = [
  'executive',
  'head_of_technical',
  'am_team_lead',
  'am_agent',
  'seo_team_lead',
  'media_buying_team_lead',
  'social_media_team_lead',
];

const LOCKED_TO_SERVICE: Array<[UserRole, string]> = [
  ['seo_agent', 'seo'],
  ['store_manager', 'seo'],
  ['seo_content_agent', 'seo'],
  ['seo_backlink_agent', 'seo'],
  ['media_buying_agent', 'media_buying'],
  ['social_media_agent', 'social_media'],
];

// No reliable service classification at all -> locked to just the caller's own entries.
const LOCKED_TO_OWN_ENTRIES: UserRole[] = ['graphic_designer', 'video_editor', 'sales', 'marketing_manager'];

// classifyWorkLogService DOES map these two (for PDF-section grouping), even though neither role
// has a report_scope_accessible branch today and so cannot actually reach client-scope reports
// yet. getReportClientServiceLock follows that classification regardless, so this documents
// today's real return value rather than asserting 'own_entries' for roles classifyWorkLogService
// maps.
const CLASSIFIED_BUT_NOT_CHOICE: Array<[UserRole, string]> = [
  ['ui_ux_designer', 'interface'],
  ['programming_agent', 'creation'],
];

describe('getReportClientServiceLock', () => {
  it.each(CHOICE_ROLES)('gives %s the full Choice picker', (role) => {
    expect(getReportClientServiceLock(role)).toBe('choice');
  });

  it.each(LOCKED_TO_SERVICE)('locks %s to %s', (role, service) => {
    expect(getReportClientServiceLock(role)).toBe(service);
  });

  it.each(LOCKED_TO_OWN_ENTRIES)('locks %s to own_entries (no classifiable service)', (role) => {
    expect(getReportClientServiceLock(role)).toBe('own_entries');
  });

  it.each(CLASSIFIED_BUT_NOT_CHOICE)('classifies %s to %s (PDF-grouping parity)', (role, service) => {
    expect(getReportClientServiceLock(role)).toBe(service);
  });

  it('never widens an unresolved role to Choice or a guessed service', () => {
    expect(getReportClientServiceLock(undefined)).toBe('own_entries');
  });
});
