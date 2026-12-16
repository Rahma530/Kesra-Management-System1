import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkCreativeBriefInTasks.ts. Static source-text regression checks for the
// "Creative Brief auto-display in Tasks" feature — not exported as a hook-testable unit, so this
// checks the actual component source for the specific patterns the feature depends on.

const board = fs.readFileSync('src/components/CrossTeamTaskBoard.tsx', 'utf8').replace(/\r\n/g, '\n');

describe('CREATIVE_ROLE_TO_BRIEF_SERVICES map', () => {
  const mapStart = board.indexOf('const CREATIVE_ROLE_TO_BRIEF_SERVICES: Record<string, ServiceType[]> = {');
  const mapEnd = board.indexOf('};', mapStart);
  const mapBody = mapStart >= 0 ? board.slice(mapStart, mapEnd) : '';

  it('exists', () => {
    expect(mapStart).toBeGreaterThanOrEqual(0);
  });

  it("maps graphic_designer to a combined ['social_media', 'branding'] brief (no dedicated Graphic Design brief)", () => {
    expect(mapBody).toContain("graphic_designer: ['social_media', 'branding']");
  });

  it("maps both ui_ux_designer and ui_designer to ['interface']", () => {
    expect(mapBody).toContain("ui_ux_designer: ['interface']");
    expect(mapBody).toContain("ui_designer: ['interface']");
  });

  it('does not map video_editor (no brief category exists for video work)', () => {
    expect(mapBody).not.toContain('video_editor:');
  });
});

describe('resolveCreativeBriefsForAssignees', () => {
  it('exists, dedupes by service_type, and falls back to null for an unfiled brief', () => {
    expect(board).toContain('function resolveCreativeBriefsForAssignees(');
    const resolverStart = board.indexOf('function resolveCreativeBriefsForAssignees(');
    const resolverEnd = board.indexOf('\n}', board.indexOf('return results;', resolverStart));
    const resolverBody = board.slice(resolverStart, resolverEnd);
    expect(resolverBody).toContain('seen.has(serviceType)');
    expect(resolverBody).toContain('briefs.find((b) => b.client_id === clientId && b.service_type === serviceType) || null');
  });
});

describe('TaskCreativeBriefPreview render sites', () => {
  it('the component exists and is rendered at all 3 confirmed locations', () => {
    expect(board).toContain('const TaskCreativeBriefPreview: React.FC');
    const renderSites = board.split('<TaskCreativeBriefPreview').length - 1;
    expect(renderSites).toBeGreaterThanOrEqual(3);
  });
});

describe('CrossTeamTaskBoardProps', () => {
  it('declares briefs/briefFieldSchemas as required props', () => {
    expect(board).toContain('briefs: BriefRecord[];');
    expect(board).toContain('briefFieldSchemas: Record<ServiceType, BriefFieldDef[]>;');
  });
});
