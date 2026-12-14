import { describe, expect, it } from 'vitest';
import { classifyWorkLogServiceWithAssignmentFallback } from './workLogServiceClassification';
import type { ServiceType } from '../types/database';

// Ported from scripts/checkWorkLogAssignmentFallback.ts, as part of the project's
// testing-strategy plan. Covers classifyWorkLogServiceWithAssignmentFallback
// (src/lib/workLogServiceClassification.ts), added 2026-11-05. Root cause:
// classifyWorkLogService only ever looks at the author's formal UserRole, which breaks down for
// an Inhouse client (PR #283) where ANY department's employee can be made the responsible agent
// for a service — e.g. a marketing_manager personally doing real SEO/Social Media/Graphic Design
// work for Kesraa itself. marketing_manager (like
// am_team_lead/am_agent/sales/executive/head_of_technical/ai_engineer) has no ROLE_TO_SERVICE
// entry on purpose, so every one of that employee's lines used to land in "Other/More Updates" no
// matter what the line actually described. This fallback uses the `assignments` table (the same
// per-client-per-service "who's responsible" mechanism the Inhouse Clients panel itself uses) as
// a second signal before giving up on a line.

const subscribed = new Set<ServiceType>(['seo', 'social_media', 'graphic_design']);

describe('classifyWorkLogServiceWithAssignmentFallback()', () => {
  it('lets a confidently-mapped role win outright — the fallback is never even consulted', () => {
    expect(classifyWorkLogServiceWithAssignmentFallback('seo_agent', new Set(['social_media']), subscribed)).toBe('seo');
  });

  it('recovers an unmapped role\'s real service from an assignment to exactly one subscribed service (the bug this fixes)', () => {
    expect(classifyWorkLogServiceWithAssignmentFallback('marketing_manager', new Set(['seo']), subscribed)).toBe('seo');
  });

  it('never uses an assignment to a service the client does not subscribe to', () => {
    expect(classifyWorkLogServiceWithAssignmentFallback('marketing_manager', new Set(['media_buying']), subscribed)).toBeNull();
  });

  it('stays null (Other) when assigned to two or more subscribed services — genuinely ambiguous, never guessed', () => {
    expect(classifyWorkLogServiceWithAssignmentFallback('marketing_manager', new Set(['seo', 'social_media']), subscribed)).toBeNull();
  });

  it('falls back to Other, unchanged, when there is no assignment at all', () => {
    expect(classifyWorkLogServiceWithAssignmentFallback('marketing_manager', undefined, subscribed)).toBeNull();
  });

  it('still uses a real per-client assignment to exactly one subscribed service even with no role at all', () => {
    expect(classifyWorkLogServiceWithAssignmentFallback(undefined, new Set(['seo']), subscribed)).toBe('seo');
  });
});
